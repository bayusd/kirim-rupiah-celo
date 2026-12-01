// KirimRupiah agent: settle one paid invoice end-to-end.
//   node src/settle-invoice.mjs --escrow 0x... --invoice 1 [--dry-run]
//
// Steps: read invoice -> withdraw USD₮ from escrow -> Textile preview ->
// firm quote (guarded) -> approve reactor -> broadcast tagged swap (gas in USD₮) ->
// submit hash to Textile -> poll settlement -> settleAndRelease IDRX to payee.
// On any failure after withdrawal, the agent re-deposits USD₮ so the payer can refund.
import { createPublicClient, createWalletClient, http, parseAbi, encodeFunctionData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { celo } from 'viem/chains';
import { withAttribution } from '@celo/attribution-tags';
import { RPC_URLS, TOKENS, USDT_FEE_ADAPTER, TEXTILE, LIMITS, attributionCode, loadPrivateKey } from './config.mjs';
import { previewQuote, firmQuote, submitTxHash, pollSettlement, assertRateWithinGuard } from './textile.mjs';

const escrowAbi = parseAbi([
  'function getInvoice(uint256 id) view returns ((address payee, address payer, uint256 usdtAmount, uint256 idrxMin, uint256 idrxPaid, uint64 createdAt, uint64 paidAt, uint64 refundAfter, bytes32 memoHash, bytes32 textileTxHash, uint8 status))',
  'function withdrawForConversion(uint256 id)',
  'function settleAndRelease(uint256 id, uint256 idrxAmount, bytes32 textileTxHash)',
  'function redepositForRefund(uint256 id)',
]);
const erc20Abi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);

const STATUS = ['Open', 'Paid', 'Settled', 'Refunded', 'Cancelled'];

function args() {
  const a = process.argv.slice(2);
  const get = (name) => {
    const i = a.indexOf(name);
    return i >= 0 ? a[i + 1] : undefined;
  };
  return {
    escrow: get('--escrow') ?? process.env.ESCROW_ADDRESS,
    invoice: BigInt(get('--invoice') ?? '1'),
    dryRun: a.includes('--dry-run'),
  };
}

async function main() {
  const { escrow, invoice, dryRun } = args();
  if (!escrow) throw new Error('--escrow <address> required');
  const code = attributionCode();
  const account = privateKeyToAccount(loadPrivateKey());

  const publicClient = createPublicClient({ chain: celo, transport: http(RPC_URLS[0]) });
  const wallet = createWalletClient({ account, chain: celo, transport: http(RPC_URLS[0]) }).extend(
    withAttribution(code)
  );

  const inv = await publicClient.readContract({
    address: escrow,
    abi: escrowAbi,
    functionName: 'getInvoice',
    args: [invoice],
  });
  console.log(`invoice ${invoice}: status=${STATUS[inv.status]} payee=${inv.payee} usdt=${inv.usdtAmount} idrxMin=${inv.idrxMin}`);
  if (inv.status !== 1) throw new Error(`invoice not in Paid state (status=${STATUS[inv.status]})`);
  if (inv.usdtAmount > LIMITS.maxUsdtPerInvoice) {
    throw new Error(`invoice exceeds per-conversion cap (${inv.usdtAmount} > ${LIMITS.maxUsdtPerInvoice})`);
  }

  const preview = await previewQuote({ sellAmount: inv.usdtAmount });
  console.log(`preview: ${JSON.stringify(preview).slice(0, 300)}`);
  const previewBuy = preview.buyAmount ?? preview.quote?.buyAmount;
  if (preview.status === 'no_quote' || !previewBuy) throw new Error('preview returned no_quote');
  if (BigInt(previewBuy) < inv.idrxMin) {
    throw new Error(`preview buy ${previewBuy} below invoice floor ${inv.idrxMin}; refusing to convert at a loss to the payee`);
  }
  if (dryRun) {
    console.log('dry-run: preview OK, stopping before any transaction.');
    return;
  }

  let withdrew = false;
  try {
    // 1. Withdraw escrowed USD₮ to the agent wallet for conversion.
    const wHash = await wallet.writeContract({
      address: escrow,
      abi: escrowAbi,
      functionName: 'withdrawForConversion',
      args: [invoice],
      feeCurrency: USDT_FEE_ADAPTER,
    });
    await publicClient.waitForTransactionReceipt({ hash: wHash });
    withdrew = true;
    console.log(`withdraw tx: ${wHash}`);

    // 2. Firm quote (fresh; ~60s life). Approve reactor BEFORE the window matters:
    //    approval is sent first, then the quote is requested.
    const reactor = TEXTILE.reactor;
    const allowance = await publicClient.readContract({
      address: TOKENS.USDT.address,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [account.address, reactor],
    });
    if (allowance < inv.usdtAmount) {
      if (allowance > 0n) {
        const resetHash = await wallet.writeContract({
          address: TOKENS.USDT.address,
          abi: erc20Abi,
          functionName: 'approve',
          args: [reactor, 0n],
          feeCurrency: USDT_FEE_ADAPTER,
        });
        await publicClient.waitForTransactionReceipt({ hash: resetHash });
      }
      const apHash = await wallet.writeContract({
        address: TOKENS.USDT.address,
        abi: erc20Abi,
        functionName: 'approve',
        args: [reactor, inv.usdtAmount],
        feeCurrency: USDT_FEE_ADAPTER,
      });
      await publicClient.waitForTransactionReceipt({ hash: apHash });
      console.log(`approve tx: ${apHash}`);
    }

    const quote = await firmQuote({ account, sellAmount: inv.usdtAmount });
    if (quote.noQuote) throw new Error('firm quote returned no_quote');
    const q = quote.quote ?? quote;
    const firmBuy = q.buyAmount ?? q.takerReceives;
    assertRateWithinGuard(previewBuy, firmBuy);
    if (BigInt(firmBuy) < inv.idrxMin) throw new Error(`firm buy ${firmBuy} below floor ${inv.idrxMin}`);
    const expiresAt = Number(q.expiresAt ?? 0);
    if (expiresAt && Date.now() > expiresAt - 5_000) throw new Error('firm quote expired before broadcast');

    // 3. Broadcast the swap. withAttribution appends the ERC-8021 tag to calldata.
    //    Read the IDRX balance first so the settled amount is measured as a delta.
    const idrxBefore = await publicClient.readContract({
      address: TOKENS.IDRX.address,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [account.address],
    });
    const swap = quote.transactions.swap;
    const swapHash = await wallet.sendTransaction({
      to: swap.to,
      data: swap.data,
      value: BigInt(swap.value ?? 0),
      feeCurrency: USDT_FEE_ADAPTER,
    });
    console.log(`textile swap tx: ${swapHash}`);
    const receipt = await publicClient.waitForTransactionReceipt({ hash: swapHash });
    if (receipt.status !== 'success') throw new Error('textile swap reverted');

    // 4. Report + poll settlement; read actual IDRX received from balance delta.
    await submitTxHash({ rfqId: quote.rfqId, claimToken: quote.claimToken, txHash: swapHash });
    const settled = await pollSettlement({ rfqId: quote.rfqId, claimToken: quote.claimToken });
    console.log(`settled: ${JSON.stringify(settled).slice(0, 300)}`);
    const idrxAfter = await publicClient.readContract({
      address: TOKENS.IDRX.address,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [account.address],
    });
    const received = idrxAfter - idrxBefore;
    if (received < inv.idrxMin) throw new Error(`settled IDRX ${received} below floor ${inv.idrxMin}`);

    // 5. Approve escrow to pull IDRX, then settle + release to the payee.
    const idrxAllowance = await publicClient.readContract({
      address: TOKENS.IDRX.address,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [account.address, escrow],
    });
    if (idrxAllowance < received) {
      const h = await wallet.writeContract({
        address: TOKENS.IDRX.address,
        abi: erc20Abi,
        functionName: 'approve',
        args: [escrow, received],
        feeCurrency: USDT_FEE_ADAPTER,
      });
      await publicClient.waitForTransactionReceipt({ hash: h });
    }
    const settleHash = await wallet.writeContract({
      address: escrow,
      abi: escrowAbi,
      functionName: 'settleAndRelease',
      args: [invoice, received, swapHash],
      feeCurrency: USDT_FEE_ADAPTER,
    });
    await publicClient.waitForTransactionReceipt({ hash: settleHash });
    console.log(`settle tx: ${settleHash}`);
    console.log(`DONE invoice=${invoice} idrxPaid=${received} payee=${inv.payee} textileTx=${swapHash}`);
  } catch (err) {
    console.error(`settlement failed: ${err.message}`);
    if (withdrew) {
      console.log('re-depositing USD₮ so the payer can refund…');
      try {
        const usdtBal = await publicClient.readContract({
          address: TOKENS.USDT.address,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [account.address],
        });
        if (usdtBal >= inv.usdtAmount) {
          const h = await wallet.writeContract({
            address: escrow,
            abi: escrowAbi,
            functionName: 'redepositForRefund',
            args: [invoice],
            feeCurrency: USDT_FEE_ADAPTER,
          });
          await publicClient.waitForTransactionReceipt({ hash: h });
          console.log(`redeposit tx: ${h}`);
        } else {
          console.error(`agent USD₮ balance ${usdtBal} < invoice ${inv.usdtAmount}; manual recovery needed`);
        }
      } catch (e2) {
        console.error(`redeposit failed: ${e2.message}`);
      }
    }
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
