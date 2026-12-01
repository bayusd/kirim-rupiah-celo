# Mainnet runbook — KirimRupiah (Celo Track 1)

Deadline: **7 Dec 2026, 09:00 GMT (16:00 WIB)**. Submission-ready target: 6 Dec.
All mainnet activity is funded **only** by the official hackathon faucets ($0 spend).
Attribution code must exist **before** the first counted transaction (tags cannot be added retroactively).

## Boss steps (in order)
1. **Loops House registration (~10 min)** — https://www.loops.house/agents-open-for-business
   Register the project (name: KirimRupiah, repo: https://github.com/bayusd/kirim-rupiah-celo, agent wallet: `0xbcFe81358b53f7d9Bf2A5eF6c0D03B7f447651A1`). Save the issued **attribution code** (`celo_…`) and send it to the agent (env `ATTRIBUTION_CODE`).
2. **Faucet claims (phone browser, ~3 min)** — claim to the agent wallet `0xbcFe81358b53f7d9Bf2A5eF6c0D03B7f447651A1`:
   - CELO: https://app.faucetdrops.io/faucet/celo-agentic-hackathons-celo-3585 · code `PM2M4C` (0.25 CELO)
   - USD₮: same FaucetDrops surface · code `QXO4ND` (amount per claim shown on page; corridor minimum is 1 USD₮)
3. **Named freelancer (the real job)** — one Indonesian freelancer outside the team who will do a real micro-job (demo feedback + Bahasa copy review, ~30 min) and receive the IDRX payout. Needed: their public name/handle (with consent) + Celo wallet address. The payout must reach a wallet outside the team and not funded by us.
4. **Submit (7 Dec)** — post the X draft (`X-POST-DRAFT.md`, tag @CeloDevs + @Celo, follow both), then complete the Loops House entry with repo link, agent wallet, ERC-8004 ID, X post URL, Track 1.

## Agent steps (after steps 1–3 land)
```bash
export ATTRIBUTION_CODE=celo_xxxxxxxxxxxx
export AGENT_KEY_FILE=~/workspace/stripchain/wallet-key.json

# 1. ERC-8004 registration (tagged)
cd ~/workspace/celo-track1/agent
node src/register-8004.mjs --dry-run
node src/register-8004.mjs
# -> put agentId into docs/agent.json registrations + docs/config.js, push

# 2. Deploy escrow (tagged via forge broadcast with attribution suffix is NOT
#    automatic: deploy through the agent wallet client script instead)
node scripts/deploy-escrow.mjs
# -> put escrow address into docs/config.js, push

# 3. Create invoice #1 for the freelancer (payee = freelancer wallet,
#    amount = faucet USDt balance, floor = preview - 0.5%, memo = the real job)
node scripts/create-invoice.mjs --payee 0x... --usdt 2 --memo "Demo feedback + Bahasa copy review"

# 4. Pay invoice from agent wallet (client leg, faucet-funded), then settle
node scripts/pay-invoice.mjs --invoice 1
node src/settle-invoice.mjs --escrow 0x... --invoice 1 --dry-run
node src/settle-invoice.mjs --escrow 0x... --invoice 1

# 5. Record receipts
# -> fill docs/RECEIPTS.md with every tx hash + amounts; push; re-screenshot UI
```

## Safety rails
- Simulate every send; verify recipient/amount/contract before broadcast; re-confirm if anything changes.
- Caps in code: ≤5 USD₮ per conversion, ≤1.5% firm-vs-preview deviation, quote age <55s, floor checked pre- and post-settlement.
- If faucet USD₮ < 1 USD₮ (corridor minimum) or Textile returns no_quote repeatedly: stop and escalate the ~$2 float decision to Boss. Do not spend.
- If the freelancer cannot be recruited: Track 1 requirement #2 (payment reaches recipient outside team) cannot be met honestly — escalate to parent/Boss; do not fake a recipient.
