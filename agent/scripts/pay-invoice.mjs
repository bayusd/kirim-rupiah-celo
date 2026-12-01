// Pay an invoice into escrow from the agent wallet (client leg of the demo flow,
// faucet-funded). Approves USD₮ first if needed. All sends tagged, gas in USD₮.
//   node scripts/pay-invoice.mjs --escrow 0x... --invoice 1
import { createPublicClient, createWalletClient, http, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { celo } from 'viem/chains';
import { withAttribution } from '@celo/attribution-tags';
import { RPC_URLS, TOKENS, USDT_FEE_ADAPTER, attributionCode, loadPrivateKey } from '../src/config.mjs';

const escrowAbi = parseAbi([
  'function payInvoice(uint256 id)',
  'function getInvoice(uint256 id) view returns ((address payee, address payer, uint256 usdtAmount, uint256 idrxMin, uint256 idrxPaid, uint64 createdAt, uint64 paidAt, uint64 refundAfter, bytes32 memoHash, bytes32 textileTxHash, uint8 status))',
]);
const erc20Abi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const escrow = arg('--escrow') ?? process.env.ESCROW_ADDRESS;
  const invoice = BigInt(arg('--invoice') ?? '1');
  if (!escrow) throw new Error('--escrow required');

  const account = privateKeyToAccount(loadPrivateKey());
  const publicClient = createPublicClient({ chain: celo, transport: http(RPC_URLS[0]) });
  const wallet = createWalletClient({ account, chain: celo, transport: http(RPC_URLS[0]) }).extend(
    withAttribution(attributionCode())
  );

  const inv = await publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: 'getInvoice', args: [invoice] });
  if (inv.status !== 0) throw new Error(`invoice not Open (status=${inv.status})`);
  const bal = await publicClient.readContract({
    address: TOKENS.USDT.address, abi: erc20Abi, functionName: 'balanceOf', args: [account.address],
  });
  console.log(`agent USD₮ balance: ${bal}, invoice needs: ${inv.usdtAmount}`);
  if (bal < inv.usdtAmount) throw new Error('insufficient USD₮ — claim the USD₮ faucet first');

  const allowance = await publicClient.readContract({
    address: TOKENS.USDT.address, abi: erc20Abi, functionName: 'allowance', args: [account.address, escrow],
  });
  if (allowance < inv.usdtAmount) {
    const h = await wallet.writeContract({
      address: TOKENS.USDT.address, abi: erc20Abi, functionName: 'approve',
      args: [escrow, inv.usdtAmount], feeCurrency: USDT_FEE_ADAPTER,
    });
    await publicClient.waitForTransactionReceipt({ hash: h });
    console.log(`approve tx: ${h}`);
  }
  const hash = await wallet.writeContract({
    address: escrow, abi: escrowAbi, functionName: 'payInvoice', args: [invoice], feeCurrency: USDT_FEE_ADAPTER,
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`invoice ${invoice} paid, tx: ${hash}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
