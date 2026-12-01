// KirimRupiah UI — zero-dependency: manual ABI encoding + JSON-RPC + window.ethereum.
// No CDN imports, so the page works in any wallet browser.
const cfg = window.KR_CONFIG;
const $ = (id) => document.getElementById(id);

const SEL = {
  createInvoice: '0xba1fe5c5', // createInvoice(address,uint256,uint256,bytes32,uint64)
  payInvoice: '0xac60a6cd', // payInvoice(uint256)
  getInvoice: '0x3a23cc0a', // getInvoice(uint256)
  approve: '0x095ea7b3', // approve(address,uint256)
  allowance: '0xdd62ed3e', // allowance(address,address)
};
const STATUS = ['Open — awaiting payment', 'Paid — converting', 'Settled — IDRX released', 'Refunded', 'Cancelled'];
const RPCS = [cfg.rpcUrl, 'https://celo.drpc.org', 'https://rpc.ankr.com/celo', 'https://1rpc.io/celo'];

let liveRateIdrxPerUsdt = null;

const pad32 = (hex) => hex.replace(/^0x/, '').padStart(64, '0');
const encUint = (v) => pad32(BigInt(v).toString(16));
const encAddr = (a) => pad32(a.toLowerCase());
const encBytes32 = (h) => pad32(h);

function fmtUnits(base, decimals) {
  const v = BigInt(base);
  const d = 10n ** BigInt(decimals);
  const whole = v / d;
  const frac = (v % d).toString().padStart(decimals, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}
const fmtIdrx = (b) => `${Number(fmtUnits(b, 2)).toLocaleString('en-US', { maximumFractionDigits: 2 })} IDRX`;
const fmtUsdt = (b) => `${fmtUnits(b, 6)} USD₮`;
const txLink = (h) => `<a href="https://celoscan.io/tx/${h}" target="_blank" rel="noopener">${h.slice(0, 10)}…${h.slice(-6)}</a>`;

async function rpc(method, params) {
  let lastErr;
  for (const url of RPCS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      const json = await res.json();
      if (json.error) throw new Error(json.error.message ?? 'rpc error');
      return json.result;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr ?? new Error('all RPC endpoints failed');
}

const ethCall = (to, data) => rpc('eth_call', [{ to, data }, 'latest']);

function wordAt(hex, i) {
  const h = hex.replace(/^0x/, '');
  return h.slice(i * 64, i * 64 + 64);
}
const wordUint = (hex, i) => BigInt('0x' + wordAt(hex, i));
const wordAddr = (hex, i) => '0x' + wordAt(hex, i).slice(24);

async function getInvoice(id) {
  const data = SEL.getInvoice + encUint(id);
  const out = await ethCall(cfg.escrow, data);
  return {
    payee: wordAddr(out, 0),
    payer: wordAddr(out, 1),
    usdtAmount: wordUint(out, 2),
    idrxMin: wordUint(out, 3),
    idrxPaid: wordUint(out, 4),
    textileTxHash: '0x' + wordAt(out, 9),
    status: Number(wordUint(out, 10)),
  };
}

async function loadRate() {
  const sources = [];
  if (cfg.rateProxy) sources.push(async () => {
    const res = await fetch(`${cfg.rateProxy}/rate?sellAmount=1000000`);
    const j = await res.json();
    return j.buyAmount;
  });
  sources.push(async () => {
    const res = await fetch('rate.json', { cache: 'no-store' });
    const j = await res.json();
    return j.buyAmount;
  });
  for (const src of sources) {
    try {
      const buy = await src();
      if (!buy) continue;
      liveRateIdrxPerUsdt = Number(fmtUnits(BigInt(buy), 2));
      $('rate').textContent = `1 USD₮ ≈ ${liveRateIdrxPerUsdt.toLocaleString('en-US', { maximumFractionDigits: 2 })} IDRX`;
      $('ratePill').textContent = 'live preview';
      $('ratePill').classList.remove('warn');
      updateFloor();
      return;
    } catch { /* try next source */ }
  }
  $('rate').textContent = 'rate unavailable right now';
  $('ratePill').textContent = 'offline';
  $('ratePill').classList.add('warn');
}

function updateFloor() {
  const amt = Number($('amount').value || 0);
  if (!liveRateIdrxPerUsdt || !(amt > 0)) {
    $('floorOut').textContent = '—';
    return;
  }
  const floor = amt * liveRateIdrxPerUsdt * 0.995;
  $('floorOut').textContent = `${floor.toLocaleString('en-US', { maximumFractionDigits: 2 })} IDRX (live rate − 0.5%)`;
}

function setStatus(id, msg, ok = true) {
  const el = $(id);
  el.textContent = msg;
  el.className = `status ${ok ? 'ok' : 'err'}`;
}

async function connectWallet() {
  if (!window.ethereum) throw new Error('No wallet found. Open this page in a wallet browser (MiniPay, MetaMask).');
  const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
  try {
    await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0xa4ec' }] });
  } catch { /* chain switch is best-effort; sends will surface errors */ }
  return accounts[0];
}

async function sendTx(from, to, data) {
  const hash = await window.ethereum.request({
    method: 'eth_sendTransaction',
    params: [{ from, to, data }],
  });
  for (let i = 0; i < 60; i++) {
    const receipt = await rpc('eth_getTransactionReceipt', [hash]).catch(() => null);
    if (receipt) {
      if (receipt.status !== '0x1') throw new Error('transaction reverted');
      return hash;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error('transaction not confirmed in time');
}

async function sha256Bytes32(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return '0x' + [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function createInvoice() {
  try {
    if (!cfg.escrow) throw new Error('Escrow contract is being deployed — try again shortly.');
    const payee = $('payee').value.trim();
    const amt = $('amount').value;
    const memo = $('memo').value.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(payee)) throw new Error('Enter a valid freelancer wallet address.');
    const usdtAmount = BigInt(Math.round(Number(amt) * 1e6));
    if (usdtAmount < 1_000_000n) throw new Error('Minimum invoice is 1 USD₮ (Textile corridor minimum).');
    if (!liveRateIdrxPerUsdt) throw new Error('Live rate not loaded yet.');
    const floorIdrx = BigInt(Math.floor(Number(amt) * liveRateIdrxPerUsdt * 0.995 * 100));
    const from = await connectWallet();
    setStatus('createStatus', 'Creating invoice…');
    const data =
      SEL.createInvoice +
      encAddr(payee) +
      encUint(usdtAmount) +
      encUint(floorIdrx) +
      encBytes32(await sha256Bytes32(memo || 'KirimRupiah invoice')) +
      encUint(86400n);
    const hash = await sendTx(from, cfg.escrow, data);
    setStatus('createStatus', `Invoice created (tx ${hash.slice(0, 10)}…). Share the invoice ID with your client.`);
  } catch (e) {
    setStatus('createStatus', e.message, false);
  }
}

async function payInvoice() {
  try {
    if (!cfg.escrow) throw new Error('Escrow contract is being deployed — try again shortly.');
    const id = BigInt($('invoiceId').value);
    const inv = await getInvoice(id);
    if (inv.status !== 0) throw new Error(`Invoice is not open (status: ${STATUS[inv.status]}).`);
    const from = await connectWallet();
    const allowance = BigInt(await ethCall(cfg.usdt, SEL.allowance + encAddr(from) + encAddr(cfg.escrow)));
    if (allowance < inv.usdtAmount) {
      setStatus('payStatus', 'Approving USD₮…');
      await sendTx(from, cfg.usdt, SEL.approve + encAddr(cfg.escrow) + encUint(inv.usdtAmount));
    }
    setStatus('payStatus', 'Paying invoice…');
    await sendTx(from, cfg.escrow, SEL.payInvoice + encUint(id));
    setStatus('payStatus', 'Paid. The agent is converting on Textile FX — load the receipt to watch it settle.');
    await loadReceipt();
  } catch (e) {
    setStatus('payStatus', e.message, false);
  }
}

async function loadReceipt() {
  try {
    if (!cfg.escrow) throw new Error('Escrow contract is being deployed — receipts appear after the mainnet run.');
    const id = BigInt($('invoiceId').value);
    const inv = await getInvoice(id);
    const zero32 = '0x' + '0'.repeat(64);
    const zeroAddr = '0x' + '0'.repeat(40);
    $('receipt').innerHTML = `
      <dt>Status</dt><dd>${STATUS[inv.status]}</dd>
      <dt>Freelancer</dt><dd class="mono">${inv.payee}</dd>
      <dt>Client</dt><dd class="mono">${inv.payer === zeroAddr ? '—' : inv.payer}</dd>
      <dt>Invoice</dt><dd>${fmtUsdt(inv.usdtAmount)} · floor ${fmtIdrx(inv.idrxMin)}</dd>
      <dt>IDRX paid</dt><dd>${inv.idrxPaid > 0n ? fmtIdrx(inv.idrxPaid) : '—'}</dd>
      <dt>Textile tx</dt><dd class="mono">${inv.textileTxHash !== zero32 ? txLink(inv.textileTxHash) : '—'}</dd>`;
    setStatus('payStatus', 'Receipt loaded from chain.');
  } catch (e) {
    setStatus('payStatus', e.message, false);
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
