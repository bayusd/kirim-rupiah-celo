import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  parseAbi,
  formatUnits,
  parseUnits,
  keccak256,
  toBytes,
} from 'https://esm.sh/viem@2.38.0';
import { celo } from 'https://esm.sh/viem@2.38.0/chains';

const cfg = window.KR_CONFIG;
const $ = (id) => document.getElementById(id);

const escrowAbi = parseAbi([
  'function createInvoice(address payee, uint256 usdtAmount, uint256 idrxMin, bytes32 memoHash, uint64 refundWindow) returns (uint256)',
  'function payInvoice(uint256 id)',
  'function getInvoice(uint256 id) view returns ((address payee, address payer, uint256 usdtAmount, uint256 idrxMin, uint256 idrxPaid, uint64 createdAt, uint64 paidAt, uint64 refundAfter, bytes32 memoHash, bytes32 textileTxHash, uint8 status))',
  'event InvoiceCreated(uint256 indexed id, address indexed payee, uint256 usdtAmount, uint256 idrxMin, bytes32 memoHash)',
]);
const erc20Abi = parseAbi([
  'function approve(address spender, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
]);

const publicClient = createPublicClient({ chain: celo, transport: http(cfg.rpcUrl) });
const STATUS = ['Open — awaiting payment', 'Paid — converting', 'Settled — IDRX released', 'Refunded', 'Cancelled'];

let liveRateIdrxPerUsdt = null; // number, IDRX per 1 USD₮

function fmtIdrx(baseUnits) {
  return `${Number(formatUnits(baseUnits, 2)).toLocaleString('en-US', { maximumFractionDigits: 2 })} IDRX`;
}
function fmtUsdt(baseUnits) {
  return `${formatUnits(baseUnits, 6)} USD₮`;
}
function txLink(hash) {
  return `<a href="https://celoscan.io/tx/${hash}" target="_blank" rel="noopener">${hash.slice(0, 10)}…${hash.slice(-6)}</a>`;
}

async function loadRate() {
  try {
    const res = await fetch('https://api.textilecredit.com/v2/rfq/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chainId: cfg.chainId,
        sellToken: cfg.usdt,
        buyToken: cfg.idrx,
        sellAmount: '1000000',
      }),
    });
    const json = await res.json();
    const data = json.data ?? json;
    const buy = data.buyAmount ?? data.quote?.buyAmount;
    if (!buy) throw new Error('no_quote');
    liveRateIdrxPerUsdt = Number(formatUnits(BigInt(buy), 2));
    $('rate').textContent = `1 USD₮ ≈ ${liveRateIdrxPerUsdt.toLocaleString('en-US', { maximumFractionDigits: 2 })} IDRX`;
    $('ratePill').textContent = 'live preview';
    $('ratePill').classList.remove('warn');
  } catch {
    // Fallback: price ladder (no-auth GET).
    try {
      const res = await fetch(`https://api.textilecredit.com/v2/rfq/levels?chainId=${cfg.chainId}`);
      const json = await res.json();
      const pair = json.data.pairs.find(
        (p) => p.sellToken.toLowerCase() === cfg.usdt.toLowerCase() && p.buyToken.toLowerCase() === cfg.idrx.toLowerCase()
      );
      const lvl = pair.levels[0];
      liveRateIdrxPerUsdt = Number(formatUnits(BigInt(lvl.buyAmount), 2)) / Number(formatUnits(BigInt(lvl.sellAmount), 6));
      $('rate').textContent = `1 USD₮ ≈ ${liveRateIdrxPerUsdt.toLocaleString('en-US', { maximumFractionDigits: 2 })} IDRX`;
      $('ratePill').textContent = 'ladder';
    } catch {
      $('rate').textContent = 'rate unavailable right now';
      $('ratePill').textContent = 'offline';
      $('ratePill').classList.add('warn');
    }
  }
  updateFloor();
}

function updateFloor() {
  const amt = Number($('amount').value || 0);
  if (!liveRateIdrxPerUsdt || !(amt > 0)) {
    $('floorOut').textContent = '—';
    return;
  }
  const floor = amt * liveRateIdrxPerUsdt * 0.995; // 0.5% buffer under preview
  $('floorOut').textContent = `${floor.toLocaleString('en-US', { maximumFractionDigits: 2 })} IDRX (live rate − 0.5%)`;
}

async function walletClient() {
  if (!window.ethereum) throw new Error('No wallet found. Open this page in a wallet browser (MiniPay, MetaMask).');
  const client = createWalletClient({ chain: celo, transport: custom(window.ethereum) });
  const [account] = await client.requestAddresses();
  return { client, account };
}

function setStatus(id, msg, ok = true) {
  const el = $(id);
  el.textContent = msg;
  el.className = `status ${ok ? 'ok' : 'err'}`;
}

async function createInvoice() {
  try {
    if (!cfg.escrow) throw new Error('Escrow contract is being deployed — try again shortly.');
    const payee = $('payee').value.trim();
    const amt = $('amount').value;
    const memo = $('memo').value.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(payee)) throw new Error('Enter a valid freelancer wallet address.');
    const usdtAmount = parseUnits(amt, 6);
    if (usdtAmount < 1_000_000n) throw new Error('Minimum invoice is 1 USD₮ (Textile corridor minimum).');
    if (!liveRateIdrxPerUsdt) throw new Error('Live rate not loaded yet.');
    const floorIdrx = Math.floor(Number(amt) * liveRateIdrxPerUsdt * 0.995 * 100);
    const { client, account } = await walletClient();
    setStatus('createStatus', 'Creating invoice…');
    const hash = await client.writeContract({
      account,
      address: cfg.escrow,
      abi: escrowAbi,
      functionName: 'createInvoice',
      args: [payee, usdtAmount, BigInt(floorIdrx), keccak256(toBytes(memo || 'KirimRupiah invoice')), 86400n],
    });
    setStatus('createStatus', `Invoice submitted: ${hash.slice(0, 10)}… waiting for confirmation`);
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    setStatus('createStatus', `Invoice created (tx ${hash.slice(0, 10)}…). Share the invoice ID with your client.`);
    return receipt;
  } catch (e) {
    setStatus('createStatus', e.shortMessage ?? e.message, false);
  }
}

async function payInvoice() {
  try {
    if (!cfg.escrow) throw new Error('Escrow contract is being deployed — try again shortly.');
    const id = BigInt($('invoiceId').value);
    const inv = await publicClient.readContract({
      address: cfg.escrow,
      abi: escrowAbi,
      functionName: 'getInvoice',
      args: [id],
    });
    if (inv.status !== 0) throw new Error(`Invoice is not open (status: ${STATUS[inv.status]}).`);
    const { client, account } = await walletClient();
    const allowance = await publicClient.readContract({
      address: cfg.usdt,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [account, cfg.escrow],
    });
    if (allowance < inv.usdtAmount) {
      setStatus('payStatus', 'Approving USD₮…');
      const ah = await client.writeContract({
        account,
        address: cfg.usdt,
        abi: erc20Abi,
        functionName: 'approve',
        args: [cfg.escrow, inv.usdtAmount],
      });
      await publicClient.waitForTransactionReceipt({ hash: ah });
    }
    setStatus('payStatus', 'Paying invoice…');
    const hash = await client.writeContract({
      account,
      address: cfg.escrow,
      abi: escrowAbi,
      functionName: 'payInvoice',
      args: [id],
    });
    await publicClient.waitForTransactionReceipt({ hash });
    setStatus('payStatus', 'Paid. The agent is converting on Textile FX — load the receipt to watch it settle.');
    await loadReceipt();
  } catch (e) {
    setStatus('payStatus', e.shortMessage ?? e.message, false);
  }
}

async function loadReceipt() {
  try {
    if (!cfg.escrow) throw new Error('Escrow contract is being deployed — receipts appear after the mainnet run.');
    const id = BigInt($('invoiceId').value);
    const inv = await publicClient.readContract({
      address: cfg.escrow,
      abi: escrowAbi,
      functionName: 'getInvoice',
      args: [id],
    });
    const zero = '0x0000000000000000000000000000000000000000000000000000000000000000';
    $('receipt').innerHTML = `
      <dt>Status</dt><dd>${STATUS[inv.status]}</dd>
      <dt>Freelancer</dt><dd class="mono">${inv.payee}</dd>
      <dt>Client</dt><dd class="mono">${inv.payer === '0x0000000000000000000000000000000000000000' ? '—' : inv.payer}</dd>
      <dt>Invoice</dt><dd>${fmtUsdt(inv.usdtAmount)} · floor ${fmtIdrx(inv.idrxMin)}</dd>
      <dt>IDRX paid</dt><dd>${inv.idrxPaid > 0n ? fmtIdrx(inv.idrxPaid) : '—'}</dd>
      <dt>Textile tx</dt><dd class="mono">${inv.textileTxHash !== zero ? txLink(inv.textileTxHash) : '—'}</dd>`;
    setStatus('payStatus', 'Receipt loaded from chain.');
  } catch (e) {
    setStatus('payStatus', e.shortMessage ?? e.message, false);
  }
}

$('escrowOut').textContent = cfg.escrow || 'deploying on Celo mainnet…';
$('agentOut').textContent = cfg.agent;
$('agentIdOut').textContent = cfg.agentId ? `#${cfg.agentId}` : 'registering…';
$('amount').addEventListener('input', updateFloor);
$('createBtn').addEventListener('click', createInvoice);
$('payBtn').addEventListener('click', payInvoice);
$('lookupBtn').addEventListener('click', loadReceipt);
loadRate();
setInterval(loadRate, 60_000);
