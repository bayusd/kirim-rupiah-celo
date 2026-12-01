// Create invoice #N on the escrow with a rate-locked IDRX floor from the live
// Textile preview (preview - 0.5%).
//   node scripts/create-invoice.mjs --escrow 0x... --payee 0x... --usdt 2 --memo "..."
import { createPublicClient, createWalletClient, http, parseAbi, keccak256, toBytes, parseUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { celo } from 'viem/chains';
import { withAttribution } from '@celo/attribution-tags';
import { RPC_URLS, USDT_FEE_ADAPTER, attributionCode, loadPrivateKey } from '../src/config.mjs';
import { previewQuote } from '../src/textile.mjs';

const escrowAbi = parseAbi([
  'function createInvoice(address payee, uint256 usdtAmount, uint256 idrxMin, bytes32 memoHash, uint64 refundWindow) returns (uint256)',
  'function nextInvoiceId() view returns (uint256)',
]);

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const escrow = arg('--escrow') ?? process.env.ESCROW_ADDRESS;
  const payee = arg('--payee');
  const usdt = arg('--usdt') ?? '2';
  const memo = arg('--memo') ?? 'KirimRupiah invoice';
  if (!escrow || !payee) throw new Error('--escrow and --payee required');

  const usdtAmount = parseUnits(usdt, 6);
  const preview = await previewQuote({ sellAmount: usdtAmount });
  const buy = preview.buyAmount ?? preview.quote?.buyAmount;
  if (!buy) throw new Error('preview returned no_quote');
  const idrxMin = (BigInt(buy) * 995n) / 1000n; // preview - 0.5%
  console.log(`preview: ${usdt} USD₮ -> ${buy} IDRX base units; floor=${idrxMin}`);

  const account = privateKeyToAccount(loadPrivateKey());
  const publicClient = createPublicClient({ chain: celo, transport: http(RPC_URLS[0]) });
  const wallet = createWalletClient({ account, chain: celo, transport: http(RPC_URLS[0]) }).extend(
    withAttribution(attributionCode())
  );
  const nextId = await publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: 'nextInvoiceId' });
  const hash = await wallet.writeContract({
    address: escrow,
    abi: escrowAbi,
    functionName: 'createInvoice',
    args: [payee, usdtAmount, idrxMin, keccak256(toBytes(memo)), 86400n],
    feeCurrency: USDT_FEE_ADAPTER,
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`invoice ${nextId} created, tx: ${hash}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
