# Demo script — Longtail Scout (target: under 3 minutes)

Shot list for the submission video. Record the terminal and the HTML brief
(`briefs/latest.html`) side by side; narrate in English.

## 0:00–0:20 — The problem (show CoinGecko new_pools page or terminal)
"Every minute, new pools launch on Solana. Most are thin, some are traps.
Longtail Scout watches them on its own and tells you which ones are worth a
second look — with every number traceable to its source."

## 0:20–1:00 — Run a live scan (terminal)
```bash
npm run scan
```
Narrate while it runs:
- "Discovery uses CoinGecko new pools — 20 fresh pools."
- "First screen: quote must be SOL or USDC, liquidity above $2,000."
- "Then it deep-checks each candidate on Solana itself: mint authority,
  freeze authority, Token-2022 extensions, holder concentration."
- Point at a PASS line as it appears: "STRN — PASS 75, $68K liquidity,
  mint renounced."

## 1:00–1:50 — The brief (open briefs/latest.html)
- Show the summary line (1 PASS · 4 WATCH · 0 RISKY).
- Open the PASS pool: walk the checklist — liquidity, volume, buys vs sells,
  mint renounced, freeze renounced, extensions benign.
- Open a WATCH pool: "Honest about what it doesn't know — holder
  concentration is unknown here because public RPCs throttle that call. It
  scores zero, it is never guessed."
- Click a GeckoTerminal link and a Solscan link: "Every number links to its
  source."

## 1:50–2:30 — Autonomy (terminal)
```bash
node src/index.js status
cat state/seen.json | head -30
```
- "It remembers what it has seen. The next run reports only new pools and
  verdict changes — this is a monitor, not a one-shot query tool."
- Show the cron line from the README: hourly scans, briefs accumulate in
  `briefs/`.

## 2:30–2:50 — Code + data (editor, quick pan)
- `src/rules.js`: "Scoring is a transparent checklist, unit-tested."
- `src/solana.js`: "Mint parsing, including the Token-2022 extension scan."
- "CoinGecko data drives the product; Solana RPC verifies the authorities.
  Read-only — no wallet, no signing, no funds."

## 2:50–3:00 — Close
"Longtail Scout — an autonomous new-pool scout for Solana. Repo link in the
description."
