# KirimRupiah — Get paid in dollars, settle in rupiah

**An invoicing agent for Indonesian freelancers and UMKM sellers, built for Celo's _Agents Open for Business_ hackathon, Track 1 — Stablecoin Corridors (Textile FX).**

Indonesian freelancers earn in USD₮ but live in rupiah. KirimRupiah removes the manual conversion: a freelancer creates a USD₮ invoice with a **rate-locked IDRX floor** (from the live Textile FX preview), the client pays USD₮ into an escrow contract, the agent takes a **firm Textile FX quote** and settles USD₮ → IDRX onchain, and the IDRX is released straight to the freelancer's wallet — with every step a public transaction and a receipt anyone can verify.

**Live demo:** https://bayusd.github.io/kirim-rupiah-celo/
**Hackathon:** https://www.loops.house/agents-open-for-business (Track 1, $2,000 · deadline 7 Dec 2026, 09:00 GMT)

## How it works

1. **Create invoice** — freelancer enters payee wallet, USD₮ amount, memo. The UI reads the live Textile preview and locks an IDRX floor (preview − 0.5%). `KirimRupiahEscrow.createInvoice` stores it onchain.
2. **Client pays USD₮** — `payInvoice` pulls USD₮ into escrow. If conversion ever fails, the payer can refund after the window; there are no silent success states.
3. **Agent converts** — the agent withdraws the escrowed USD₮, requests a firm Textile RFQ quote (wallet-signature auth, no API key), checks the firm rate against the preview (1.5% guard) and the invoice floor, approves the Textile reactor, and broadcasts the swap with the ERC-8021 attribution tag appended, gas paid in USD₮ via Celo fee abstraction.
4. **IDRX payout + receipt** — after Textile settlement, the agent calls `settleAndRelease`: the contract verifies the IDRX meets the locked floor, transfers it to the freelancer, and emits a receipt event carrying the Textile settlement tx hash.

## Track requirements, mapped

| Requirement | Where it happens |
| --- | --- |
| ≥1 tagged Textile FX conversion on Celo mainnet, in the product flow | `agent/src/settle-invoice.mjs` step 3 — USD₮ → IDRX via RFQ v2, `withAttribution` tag on the swap |
| Local-stablecoin payment reaches a recipient outside the team | Escrow releases IDRX to the freelancer's own wallet (`settleAndRelease`) |
| ERC-8004 identity | `agent/src/register-8004.mjs` registers on the Celo Identity Registry; registration file at `docs/agent.json` |
| Attribution tag on counted transactions | One wallet-client factory extended with `withAttribution(code)`; every agent send is tagged |
| Public GitHub repo | This repo |

Judging criteria (25% each): execution quality (tested escrow + guarded agent + honest failure paths), value proposition (rate-locked rupiah settlement for freelancers), tagged onchain traction (registration → deploy → invoice → conversion → payout, all tagged), and a named user with a real job done (documented in `docs/RECEIPTS.md` after the mainnet run).

## Repository layout

```
contracts/   KirimRupiahEscrow.sol + Foundry tests (8/8) + deploy script
agent/       Node agent: Textile RFQ client, settle-invoice, ERC-8004 registration
docs/        Hosted UI (GitHub Pages): create/pay invoices, live rate, receipts
RULES.md     Verified hackathon rules (live-checked 2 Dec 2026)
CONCEPT.md   Concept and judging rationale
```

## Run it

```bash
# Contracts
cd contracts && forge test

# Local end-to-end rehearsal (anvil + mock tokens; Textile leg simulated)
anvil --port 8545 &
cd ../agent && npm install && node scripts/rehearsal.mjs

# Live Textile preview (read-only, no key)
node -e "import('./src/textile.mjs').then(t => t.previewQuote({sellAmount: 2000000n}).then(console.log))"

# Mainnet (requires ATTRIBUTION_CODE from Loops House enrollment)
export ATTRIBUTION_CODE=celo_xxxxxxxxxxxx
export AGENT_KEY_FILE=/path/to/key.json   # never committed
node src/register-8004.mjs --dry-run
node src/settle-invoice.mjs --escrow 0x... --invoice 1 --dry-run
```

## Guardrails (enforced in code)

- Per-conversion cap (5 USD₮ during the hackathon run), firm-vs-preview deviation cap (1.5%), quote-age cap, invoice-floor check before broadcast **and** after settlement.
- Simulate before signing; on any failure after withdrawal the agent re-deposits USD₮ so the payer can refund.
- The agent refuses to broadcast counted transactions without the attribution code.
- Mainnet activity for the hackathon run is funded only by the official hackathon faucets (CELO + USD₮). No user funds are touched.

## Addresses (Celo mainnet, chain 42220)

- Agent wallet: `0xbcFe81358b53f7d9Bf2A5eF6c0D03B7f447651A1`
- USD₮: `0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e` · IDRX: `0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22` (2 decimals)
- Textile LimitOrderReactor: `0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3`
- ERC-8004 Identity Registry: `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`
- Escrow: deployed during the mainnet run; address lands in `docs/config.js` and `docs/RECEIPTS.md`.

## Status

- [x] Escrow contract + 8/8 Foundry tests
- [x] Agent: Textile preview/firm/settle client, guarded settle flow, ERC-8004 registration script
- [x] Local end-to-end rehearsal passed (anvil, mock Textile leg)
- [x] Hosted UI with live Textile rate (Cloudflare Worker proxy + rate.json fallback)
- [x] Demo video (69s, TTS + captions, real UI footage) — GitHub release demo-video-v1
- [ ] Loops House enrollment (attribution code) → ERC-8004 registration → escrow deploy → first invoice → tagged conversion → freelancer payout (mainnet run, faucet-funded)
