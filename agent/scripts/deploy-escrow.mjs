// Deploy KirimRupiahEscrow on Celo mainnet with the ERC-8021 attribution tag
// appended to the deployment calldata (verified with verifyTx after mining).
//   node scripts/deploy-escrow.mjs [--dry-run]
import { createPublicClient, createWalletClient, http, encodeDeployData, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { celo } from 'viem/chains';
import { toDataSuffix, verifyTx } from '@celo/attribution-tags';
import { readFileSync } from 'node:fs';
import { RPC_URLS, TOKENS, AGENT_ADDRESS, USDT_FEE_ADAPTER, attributionCode, loadPrivateKey } from '../src/config.mjs';

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const code = attributionCode();
  const account = privateKeyToAccount(loadPrivateKey());
  if (account.address.toLowerCase() !== AGENT_ADDRESS.toLowerCase()) {
    throw new Error(`key wallet ${account.address} != expected agent ${AGENT_ADDRESS}`);
  }
  const artifact = JSON.parse(
    readFileSync(new URL('../../contracts/out/KirimRupiahEscrow.sol/KirimRupiahEscrow.json', import.meta.url), 'utf8')
  );
  const data = encodeDeployData({
    abi: artifact.abi,
    bytecode: artifact.bytecode.object,
    args: [TOKENS.USDT.address, TOKENS.IDRX.address, AGENT_ADDRESS],
  });
  const taggedData = data + toDataSuffix(code).slice(2);

  const publicClient = createPublicClient({ chain: celo, transport: http(RPC_URLS[0]) });
  const gas = await publicClient.estimateGas({ account, data: taggedData, feeCurrency: USDT_FEE_ADAPTER });
  console.log(`estimated gas: ${gas}`);
  if (dryRun) {
    console.log('dry-run: stopping before broadcast.');
    return;
  }
  const wallet = createWalletClient({ account, chain: celo, transport: http(RPC_URLS[0]) });
  const hash = await wallet.sendTransaction({ data: taggedData, feeCurrency: USDT_FEE_ADAPTER });
  console.log(`deploy tx: ${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error('deploy reverted');
  console.log(`escrow: ${receipt.contractAddress}`);
  const decoded = await verifyTx({ hash, client: publicClient }).catch(() => null);
  console.log(`attribution verify: ${JSON.stringify(decoded)}`);
  console.log('Next: set escrow in docs/config.js and push.');
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
