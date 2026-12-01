# Concept — KirimRupiah (judging-first)

## One-liner
**KirimRupiah: get paid in dollars, settle in rupiah.** An invoicing agent for Indonesian freelancers and UMKM sellers: create a USD₮ invoice with a rate-locked IDRX target, the client pays USD₮, the agent converts on Textile FX (tagged, onchain), and the freelancer receives IDRX in their own wallet with a public onchain receipt.

## Why this wins Track 1 (mapped to the 25/25/25/25 rubric)
1. **Quality of execution (25%)** — Full product flow, not a script: escrow contract (create → pay → convert → release), autonomous agent that quotes/settles FX via Textile RFQ v2 with attribution tagging and USD₮ fee abstraction, hosted invoice UI with live rate preview, onchain receipts, ERC-8004 identity + reputation feedback after each settled job. Tests + dry-run modes + honest failure states.
2. **Clear value proposition (25%)** — Indonesian freelancers earn in USD₮ but live in rupiah. Today they eat CEX spreads, P2P risk, and manual steps. KirimRupiah locks the IDRX amount at invoice time (live Textile preview), removes the manual conversion, and pays straight to their wallet. One sentence, real pain, Celo-native (IDRX is a listed corridor).
3. **Initial traction with tagged activity (25%)** — Real mainnet flow before judging: ERC-8004 registration, escrow deploy, ≥1 tagged Textile USD₮→IDRX conversion inside the product flow, IDRX payout landing in an external recipient's wallet. Every tx tagged with our Loops attribution code so Loops' onchain shortlist sees it.
4. **Named user, real job done (25%)** — A named Indonesian freelancer outside the team gets paid IDRX for a real micro-job (demo feedback + Bahasa copy review of the product), through a real invoice, with the receipt onchain. The job, the person (public name/handle with consent), and the tx hashes are documented in the repo.

## Differentiation
The visible competitor in this corridor (Tanda) is a Self-ID-gated payout desk for buyer *agents*. KirimRupiah is human-facing invoicing for freelancers/UMKM: rate lock at invoice creation, escrowed payment, any payer wallet, receipts a freelancer can show a client. Different user, different job, same rail.

## Product flow (all real, no fake success states)
1. Freelancer opens the hosted UI, enters payee wallet + USD₮ amount + memo → UI fetches live Textile preview → invoice created onchain with `idrxMin` (rate lock floor).
2. Client pays USD₮ into the escrow contract (`payInvoice`).
3. Agent detects payment, requests a firm Textile quote (wallet-signature auth), appends attribution tag to swap calldata, broadcasts (gas in USD₮ via fee abstraction), reports hash to Textile, polls settlement.
4. Agent deposits settled IDRX and calls `settleAndRelease`: contract verifies IDRX ≥ idrxMin, transfers to freelancer, emits receipt event (invoice id, USD₮ in, IDRX out, Textile tx hash).
5. Agent writes ERC-8004 reputation feedback for the completed job. Receipt page renders everything from chain data.

## Failure honesty
- If Textile returns `no_quote` or settles below `idrxMin`, the invoice stays in a visible "conversion pending/failed" state with the USD₮ refundable to the payer via `refundInvoice` after a timeout. No silent success.
- UI shows live chain state only; demo data is labeled as the real mainnet run.

## $0-spend execution
Mainnet activity is funded solely by the hackathon faucets (CELO code PM2M4C, USD₮ code QXO4ND). No Boss funds move. If faucet USD₮ is below Textile's minimum corridor size, we stop and escalate the ~$2 float decision to Boss (parent handles).

## Build plan (2–6 Dec)
- 2 Dec: repo + contract + tests (Foundry), agent skeleton, Textile preview integration, ERC-8004 registration script (dry-run).
- 3 Dec: frontend (GitHub Pages), agent end-to-end on Celo Sepolia rehearsal, attribution wiring (code from Boss registration).
- 4 Dec: mainnet run (faucet-funded): register ERC-8004 → deploy → invoice → pay → convert → payout to external freelancer. AskBots review round 2 is 4 Dec — repo must be public and complete by then.
- 5 Dec: receipts/polish, demo video, X post draft final.
- 6 Dec: submission-ready; parent visual gate; Boss submits (Loops entry + X post) before 7 Dec 09:00 GMT.
