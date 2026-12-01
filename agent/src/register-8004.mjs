// Register the KirimRupiah agent on ERC-8004 (Celo mainnet Identity Registry).
//   AGENT_URI=https://bayusd.github.io/kirim-rupiah-celo/agent.json node src/register-8004.mjs [--dry-run]
// The agentId is read from the Registered event on the receipt (the register()
// return value is only the simulated _lastId and can be wrong under contention).
import { createPublicClient, createWalletClient, http, parseAbi, parseEventLogs } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { celo } from 'viem/chains';
import { withAttribution } from '@celo/attribution-tags';
import { RPC_URLS, ERC8004, USDT_FEE_ADAPTER, attributionCode, loadPrivateKey } from './config.mjs';

const identityAbi = parseAbi([
  'function register(string agentURI) returns (uint256)',
  'function setAgentURI(uint256 agentId, string newURI)',
  'function balanceOf(address owner) view returns (uint256)',
  'event Registered(uint256 indexed agentId, string agentURI, address indexed owner)',
]);

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const agentURI = process.env.AGENT_URI ?? 'https://bayusd.github.io/kirim-rupiah-celo/agent.json';
  const account = privateKeyToAccount(loadPrivateKey());
  const publicClient = createPublicClient({ chain: celo, transport: http(RPC_URLS[0]) });

  const owned = await publicClient.readContract({
    address: ERC8004.identityRegistry,
    abi: identityAbi,
    functionName: 'balanceOf',
    args: [account.address],
  });
  console.log(`agent wallet ${account.address} currently owns ${owned} ERC-8004 identity NFT(s)`);

  const { request } = await publicClient.simulateContract({
    address: ERC8004.identityRegistry,
    abi: identityAbi,
    functionName: 'register',
    args: [agentURI],
    account,
  });
  console.log(`simulation OK for register("${agentURI}")`);
  if (dryRun) {
    console.log('dry-run: stopping before broadcast.');
    return;
  }

  const code = attributionCode();
  const wallet = createWalletClient({ account, chain: celo, transport: http(RPC_URLS[0]) }).extend(
    withAttribution(code)
  );
  const hash = await wallet.writeContract({ ...request, feeCurrency: USDT_FEE_ADAPTER });
  console.log(`register tx: ${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error('registration reverted');
  const logs = parseEventLogs({ abi: identityAbi, eventName: 'Registered', logs: receipt.logs });
  const agentId = logs[0]?.args?.agentId;
  console.log(`ERC-8004 agentId: ${agentId}`);
  console.log(`8004scan: https://8004scan.io/agents/celo/${agentId}`);
  console.log('Next: add this agentId to docs/agent.json registrations and push.');
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
