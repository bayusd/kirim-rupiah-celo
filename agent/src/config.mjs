// KirimRupiah agent configuration.
// All mainnet sends require ATTRIBUTION_CODE (issued at Loops House enrollment).
// The agent refuses to broadcast counted transactions without it.
import { readFileSync } from 'node:fs';

export const CHAIN_ID = 42220; // Celo mainnet

export const RPC_URLS = [
  process.env.CELO_RPC_URL,
  'https://forno.celo.org',
  'https://celo.drpc.org',
  'https://rpc.ankr.com/celo',
  'https://1rpc.io/celo',
].filter(Boolean);

export const TOKENS = {
  USDT: { address: '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e', decimals: 6, symbol: 'USD₮' },
  IDRX: { address: '0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22', decimals: 2, symbol: 'IDRX' },
};

// CIP-64 fee currency adapter for USD₮ on Celo mainnet (docs.celo.org fee-currencies).
export const USDT_FEE_ADAPTER = '0x0E2A3e05bc9A16F5292A6170456A710cb89C6f72';

export const TEXTILE = {
  api: 'https://api.textilecredit.com/v2',
  reactor: '0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3',
};

export const ERC8004 = {
  identityRegistry: '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432',
  reputationRegistry: '0x8004BAa17C55a88189AE136b182e5fdA19dE9b63',
};

export const AGENT_ADDRESS = '0xbcFe81358b53f7d9Bf2A5eF6c0D03B7f447651A1';

export function attributionCode() {
  const code = process.env.ATTRIBUTION_CODE?.trim();
  if (!code) {
    throw new Error(
      'ATTRIBUTION_CODE is not set. Register on Loops House first; counted transactions must carry the tag from the first send.'
    );
  }
  return code;
}

/// Load the agent private key without ever printing it.
/// AGENT_PRIVATE_KEY env wins; otherwise AGENT_KEY_FILE points at a JSON key file
/// (field "privateKey" or "key" or a bare hex string).
export function loadPrivateKey() {
  if (process.env.AGENT_PRIVATE_KEY) return process.env.AGENT_PRIVATE_KEY;
  const file = process.env.AGENT_KEY_FILE;
  if (!file) throw new Error('Set AGENT_PRIVATE_KEY or AGENT_KEY_FILE.');
  const raw = readFileSync(file, 'utf8').trim();
  try {
    const parsed = JSON.parse(raw);
    const key = parsed.privateKey ?? parsed.key ?? parsed.private_key;
    if (typeof key === 'string') return key.startsWith('0x') ? key : `0x${key}`;
  } catch {
    if (/^(0x)?[0-9a-fA-F]{64}$/.test(raw)) return raw.startsWith('0x') ? raw : `0x${raw}`;
  }
  throw new Error(`No private key field found in ${file}`);
}

// Guardrails (enforced in code, independent of any operator instruction)
export const LIMITS = {
  maxUsdtPerInvoice: 5_000_000n, // 5 USD₮ hard cap per conversion during the hackathon run
  maxRateDeviationBps: 150, // firm quote may deviate at most 1.5% from preview
  quoteMaxAgeMs: 55_000, // never broadcast a quote older than this
};
