# Celo Track 1 — Verified Rules (live, 2 Dec 2026 ~01:20 WIB)

Hackathon: **Agents Open for Business** (Celo Developers, final hackathon of 2026), on **Loops House**.
Registration + submission surface: https://www.loops.house/agents-open-for-business (celobuilders.xyz slug is dead/404 — Loops House is the live surface).
Deadline: **Mon 7 Dec 2026, 09:00 GMT = 16:00 WIB**. Winners: Fri 11 Dec 2026. Build window opened 20 Nov 2026.

## Track 1 · Stablecoin Corridors (Textile FX) · $2,000
- 1st $1,000 · 2nd $600 · 3rd $400 (prizes in CELO per Celo hackathon convention; Loops page lists $ values).
- Build: an agent that pays, gets paid, or pays out in a local stablecoin for a named person or business, converting on Textile FX between USD₮ and cNGN, IDRX, or Ripio wFIAT (wARS, wBRL, wMXN, wCOP).
- Judges: Textile + Celo Core Co. Celo DevRel shortlists from onchain data + Loops judge reading the repo.

## Track 1 hard requirements (miss one = not scored)
1. At least one **tagged Textile FX conversion on Celo mainnet** in a listed corridor, used in the product flow.
2. **Payments in a local stablecoin reach a recipient outside the team.**
3. **ERC-8004 identity** for the agent.
4. Arbitrage, self-trading, and acting as a Textile maker do not count.
5. Independent user definition: wallet outside the team, not funded by us or our main funder. Liquidity pools/routers/Textile makers/exchange wallets don't count. Activity is reviewed before judging.

## Global rules
- **Celo mainnet only** (testnet references in repo are fine, but counted activity must be mainnet).
- Every entry registers its agent on ERC-8004 (required); Self Agent ID recommended.
- Public GitHub repo at registration, still resolving at judging.
- **Attribution tag (ERC-8021) in every transaction we want counted** — code issued at Loops enrollment; append to calldata; cannot be added retroactively. For Textile: request quotes with wallet (no API key needed), append tag to `transactions.swap.data`; if using a Textile API key leave includeAttribution off.
- Code written during the hackathon (from 20 Nov 2026).
- One project can enter all tracks, win in up to two.
- Follow @Celo and @CeloDevs on X (Boss X post at submit covers the public step; follow = Boss account action).
- Sponsored gas is not a builder contribution (faucet-funded activity still counts as activity; the point is real tagged flow).

## Judging (Track 1) — 25% each
1. Quality of execution
2. Clear value proposition
3. Initial traction with tagged onchain activity
4. A named user with a real job done

## Faucets (mainnet, open until 7 Dec) — $0-spend route
- CELO faucet: app.faucetdrops.io/faucet/celo-agentic-hackathons-celo-3585 · code **PM2M4C** · 0.25 CELO/claim.
- USD₮ faucet: code **QXO4ND** (same faucetdrops surface; amount per claim to confirm at claim time).

## Token addresses (Celo mainnet, chain 42220)
- USD₮ `0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e` (6 decimals)
- IDRX `0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22`
- Textile LimitOrderReactor `0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3`
- ERC-8004 Identity Registry `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`

## Textile FX RFQ API v2 (https://api.textilecredit.com/v2)
- `POST /rfq/preview` (no auth): indicative price.
- `GET /rfq/levels?chainId=42220` (no auth): price ladder + min/max size per pair.
- `POST /rfq/request` (API key OR wallet signature): firm quote + `transactions.swap` calldata + claimToken.
- `POST /rfq/{id}/submit` (X-Rfq-Claim header): report tx hash after broadcast.
- `GET /rfq/{id}`: status + settled amounts.
- Amounts are strings in base units; rates scaled by 1e27. Gas can be paid in USD₮ via feeCurrency adapter (Celo fee abstraction), so the agent never strictly needs CELO — but the CELO faucet covers deploys anyway.

## Submit mechanics (what Boss does at the end)
- Loops House entry: project entry with public GitHub repo link + agent wallet added + ERC-8004 ID.
- X post tagging @CeloDevs + @Celo announcing the build with demo/repo link (draft in X-POST-DRAFT.md).
- Boss registration (~10 min) issues the attribution code — MUST happen before our first counted mainnet transaction.

Sources: Loops House page (crawled 1 Dec 2026 18:14 UTC), Celo Devs newsletter "Agents Open for Business: 9 days left", docs.celo.org Agentic DeFi page, Textile FX docs/app.
