// Textile FX RFQ v2 client (keyless, wallet-signature auth).
// Flow: preview (no auth) -> firm request (takerProof) -> approve reactor ->
// broadcast swap with attribution tag appended -> submit hash -> poll settlement.
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { toHex } from 'viem';
import { TEXTILE, CHAIN_ID, TOKENS, LIMITS } from './config.mjs';

const API = TEXTILE.api;

// Transport: curl subprocess. Node fetch hangs against this host through the
// VM egress proxy (verified 2 Dec 2026: preview timeouts), while curl with a
// browser UA completes. Same lesson as the Delphi/Elgora clients on this VM.
function curlJson(method, url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const args = ['-sS', '-m', '70', '-A', 'Mozilla/5.0', '-X', method, url, '-w', '\n%{http_code}'];
    for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`);
    if (body !== undefined) {
      args.push('-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(body));
    }
    execFile('curl', args, { maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) return reject(new Error(`curl ${method} ${url} failed: ${err.message}`));
      const cut = stdout.lastIndexOf('\n');
      const status = Number(stdout.slice(cut + 1));
      const text = stdout.slice(0, cut);
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        return reject(new Error(`Textile ${url}: non-JSON response (HTTP ${status}): ${text.slice(0, 200)}`));
      }
      resolve({ status, json });
    });
  });
}

async function postJson(path, body, headers = {}) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await curlJson('POST', `${API}${path}`, body, headers);
    } catch (err) {
      lastErr = err;
      if (attempt === 2) throw err;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw lastErr;
}

/// Indicative price, no auth. Returns { status, buyAmount?, rate? }.
export async function previewQuote({ sellAmount }) {
  const { status, json } = await postJson('/rfq/preview', {
    chainId: CHAIN_ID,
    sellToken: TOKENS.USDT.address,
    buyToken: TOKENS.IDRX.address,
    sellAmount: sellAmount.toString(),
  });
  if (status !== 200) throw new Error(`preview failed: HTTP ${status} ${JSON.stringify(json).slice(0, 300)}`);
  return json.data ?? json;
}

async function signTakerControl(account) {
  const nonce = toHex(crypto.randomBytes(32));
  const issuedAt = Date.now();
  const signature = await account.signTypedData({
    domain: { name: 'Textile Taker Control', version: '1', chainId: CHAIN_ID },
    types: {
      TakerControl: [
        { name: 'taker', type: 'address' },
        { name: 'chainId', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
        { name: 'issuedAt', type: 'uint256' },
      ],
    },
    primaryType: 'TakerControl',
    message: { taker: account.address, chainId: BigInt(CHAIN_ID), nonce, issuedAt: BigInt(issuedAt) },
  });
  return { nonce, issuedAt, signature };
}

/// Firm quote bound to the taker wallet. Sends unsigned first; signs on 401
/// proof_of_control_required (a live ~12h grant skips the signature).
export async function firmQuote({ account, sellAmount }) {
  const body = {
    chainId: CHAIN_ID,
    sellToken: TOKENS.USDT.address,
    buyToken: TOKENS.IDRX.address,
    sellAmount: sellAmount.toString(),
    taker: account.address,
  };
  let { status, json } = await postJson('/rfq/request', body);
  if (status === 401 && json?.error?.details?.reason === 'proof_of_control_required') {
    ({ status, json } = await postJson('/rfq/request', { ...body, takerProof: await signTakerControl(account) }));
  }
  if (status !== 200) {
    throw new Error(`firm quote failed: HTTP ${status} ${JSON.stringify(json).slice(0, 400)}`);
  }
  const data = json.data ?? json;
  if (data.status === 'no_quote') return { noQuote: true, raw: data };
  return data;
}

export async function submitTxHash({ rfqId, claimToken, txHash }) {
  const { status, json } = await postJson(
    `/rfq/${rfqId}/submit`,
    { txHash },
    { 'X-Rfq-Claim': claimToken }
  );
  if (status !== 200) throw new Error(`submit hash failed: HTTP ${status} ${JSON.stringify(json).slice(0, 300)}`);
  return json.data ?? json;
}

export async function pollSettlement({ rfqId, claimToken, timeoutMs = 120_000 }) {
  const started = Date.now();
  for (;;) {
    const { json } = await curlJson('GET', `${API}/rfq/${rfqId}`, undefined, { 'X-Rfq-Claim': claimToken });
    const data = json.data ?? json;
    const st = (data.status ?? '').toLowerCase();
    if (['settled', 'filled', 'completed', 'executed'].includes(st)) return data;
    if (['failed', 'expired', 'cancelled', 'reverted'].includes(st)) {
      throw new Error(`Textile settlement ${st}: ${JSON.stringify(data).slice(0, 300)}`);
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error(`Textile settlement poll timed out (last status: ${st || 'unknown'})`);
    }
    await new Promise((r) => setTimeout(r, 3_000));
  }
}

/// Deviation guard: firm buyAmount must be within LIMITS.maxRateDeviationBps of preview.
export function assertRateWithinGuard(previewBuy, firmBuy) {
  const p = BigInt(previewBuy);
  const f = BigInt(firmBuy);
  if (p === 0n) return;
  const diff = f > p ? f - p : p - f;
  const bps = Number((diff * 10_000n) / p);
  if (bps > LIMITS.maxRateDeviationBps) {
    throw new Error(`firm quote deviates ${bps} bps from preview (cap ${LIMITS.maxRateDeviationBps})`);
  }
}
