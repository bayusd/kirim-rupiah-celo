// Local rehearsal: full KirimRupiah loop on anvil with mock tokens.
// The Textile FX leg is simulated by a mock settlement transfer (Textile firm
// quotes require real mainnet funds, so the live conversion only runs on the
// mainnet run). Everything else — escrow, agent order of operations, floor
// checks, release — executes the production code paths.
//   anvil --port 8545 &  node scripts/rehearsal.mjs
import { createPublicClient, createWalletClient, http, parseAbi, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { foundry } from 'viem/chains';
import { readFileSync } from 'node:fs';

const RPC = 'http://127.0.0.1:8545';
const publicClient = createPublicClient({ chain: foundry, transport: http(RPC) });

// anvil default accounts
const deployer = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80');
const agent = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const payer = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a');
const payee = '0x90F79bf6EB2c4f870365E785982E1f101E93b906'; // freelancer (anvil #3)

const w = (account) => createWalletClient({ account, chain: foundry, transport: http(RPC) });

const mockAbi = parseAbi([
  'function mint(address to, uint256 amount)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function balanceOf(address) view returns (uint256)',
]);
const escrowAbi = parseAbi([
  'function createInvoice(address payee, uint256 usdtAmount, uint256 idrxMin, bytes32 memoHash, uint64 refundWindow) returns (uint256)',
  'function payInvoice(uint256 id)',
  'function withdrawForConversion(uint256 id)',
  'function settleAndRelease(uint256 id, uint256 idrxAmount, bytes32 textileTxHash)',
  'function getInvoice(uint256 id) view returns ((address payee, address payer, uint256 usdtAmount, uint256 idrxMin, uint256 idrxPaid, uint64 createdAt, uint64 paidAt, uint64 refundAfter, bytes32 memoHash, bytes32 textileTxHash, uint8 status))',
]);

async function deploy(account, artifactPath, args = []) {
  const artifact = JSON.parse(readFileSync(artifactPath, 'utf8'));
  const hash = await w(account).deployContract({ abi: artifact.abi, bytecode: artifact.bytecode.object, args });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return receipt.contractAddress;
}

async function send(account, params) {
  const hash = await w(account).writeContract(params);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`tx reverted: ${hash}`);
  return hash;
}

const base = new URL('../../contracts/out/', import.meta.url).pathname;
const usdt = await deploy(deployer, `${base}KirimRupiahEscrow.t.sol/MockERC20.json`);
const idrx = await deploy(deployer, `${base}KirimRupiahEscrow.t.sol/MockERC20.json`);
const escrow = await deploy(deployer, `${base}KirimRupiahEscrow.sol/KirimRupiahEscrow.json`, [usdt, idrx, agent.address]);
console.log(`mocks: USDT=${usdt} IDRX=${idrx} escrow=${escrow}`);

// Fund payer with 10 USDt; fund "Textile maker" (deployer) with IDRX liquidity.
await send(deployer, { address: usdt, abi: mockAbi, functionName: 'mint', args: [payer.address, 10_000_000n] });
await send(deployer, { address: idrx, abi: mockAbi, functionName: 'mint', args: [deployer.address, 10_000_000_00n] });

// 1. Create invoice: 2 USDt, floor 36,000.00 IDRX (2 decimals -> 3,600,000 base units)
const usdtAmount = 2_000_000n;
const idrxMin = 3_600_000n;
await send(deployer, {
  address: escrow, abi: escrowAbi, functionName: 'createInvoice',
  args: [payee, usdtAmount, idrxMin, keccak256(toBytes('Demo feedback + Bahasa copy review')), 86400n],
});
console.log('invoice 1 created');

// 2. Payer approves + pays
await send(payer, { address: usdt, abi: mockAbi, functionName: 'approve', args: [escrow, usdtAmount] });
await send(payer, { address: escrow, abi: escrowAbi, functionName: 'payInvoice', args: [1n] });
console.log('invoice 1 paid into escrow');

// 3. Agent withdraws for conversion
await send(agent, { address: escrow, abi: escrowAbi, functionName: 'withdrawForConversion', args: [1n] });
console.log('agent withdrew USDt for conversion');

// 4. Simulated Textile settlement at live preview rate 18,367.89 IDRX/USD₮:
//    maker receives USDt, agent receives IDRX (mock of the RFQ swap leg).
const settledIdrx = 3_673_578n; // 2 * 18,367.89 = 36,735.78 IDRX
await send(agent, { address: usdt, abi: mockAbi, functionName: 'transfer', args: [deployer.address, usdtAmount] });
await send(deployer, { address: idrx, abi: mockAbi, functionName: 'transfer', args: [agent.address, settledIdrx] });
console.log(`mock Textile settlement: ${settledIdrx} IDRX base units to agent`);

// 5. Agent approves escrow + settles/releases to freelancer
await send(agent, { address: idrx, abi: mockAbi, functionName: 'approve', args: [escrow, settledIdrx] });
const fakeTextileHash = keccak256(toBytes('rehearsal-textile-settlement'));
await send(agent, {
  address: escrow, abi: escrowAbi, functionName: 'settleAndRelease',
  args: [1n, settledIdrx, fakeTextileHash],
});

const inv = await publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: 'getInvoice', args: [1n] });
const payeeBal = await publicClient.readContract({ address: idrx, abi: mockAbi, functionName: 'balanceOf', args: [payee] });
console.log(`invoice status=${inv.status} (2=Settled) idrxPaid=${inv.idrxPaid} payeeBalance=${payeeBal}`);
if (inv.status !== 2 || payeeBal !== settledIdrx) throw new Error('REHEARSAL FAILED');
console.log('REHEARSAL PASSED: create -> pay -> withdraw -> convert(mock) -> settle -> freelancer paid');
