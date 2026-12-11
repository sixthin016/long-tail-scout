# 🔭 Longtail Scout

**Autonomous new-pool scout for Solana** — built for the [Long Tail hackathon](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/), **AI Agents track** (Superteam Earn × CoinGecko).

Every minute, dozens of new pools appear on Solana. Most are noise; a few are worth a look. Longtail Scout watches the newest pools on its own, screens them against transparent risk rules, verifies the onchain facts directly on Solana, and publishes a grounded brief — a Markdown report, an HTML page, and (optionally) a Telegram message. It never trades, never signs, never moves funds.

![Brief](screenshots/report.png)

## What it does

1. **Discovers** the newest Solana pools via CoinGecko (`new_pools`, most recent first; plus `megafilter` when an Analyst key is present).
2. **Screens** them on list data: quote must be SOL/USDC, liquidity above a floor (default $2,000).
3. **Deep-checks** the top candidates (default 8, most liquid first):
   - **Solana RPC**: mint authority, freeze authority, Token-2022 extensions (permanent delegate, transfer hook, transfer fee, pausable), holder concentration.
   - **CoinGecko (Analyst key only)**: GT Score, top holders.
4. **Scores** each pool 0–100 with a transparent checklist → **PASS / WATCH / RISKY**.
5. **Publishes** the brief and remembers what it has seen, so the next run reports **new pools** and **verdict changes** instead of repeating itself.

Unlike an on-demand due-diligence tool, the scout is **autonomous and continuous**: run it on a cron (hourly) and the briefs accumulate into a monitoring log.

## Quick start

```bash
# 0. Node 18+ — no dependencies to install (stdlib only)
node --version

# 1. Configure (optional — works without any key)
cp .env.example .env
# COINGECKO_API_KEY=...        # Analyst key: GT Score, top holders, megafilter
# TELEGRAM_BOT_TOKEN=...       # optional: deliver the brief to Telegram
# TELEGRAM_CHAT_ID=...

# 2. Run a scan
npm run scan
# or: node src/index.js scan --limit 8

# 3. Read the brief
cat briefs/latest.md        # Markdown report
open briefs/latest.html     # HTML report

# 4. Run it hourly (cron)
# 0 * * * * cd /path/to/longtail-scout && npm run scan
```

Behind a corporate proxy, Node needs `NODE_USE_ENV_PROXY=1` for `fetch()` to honour
`HTTP_PROXY`/`HTTPS_PROXY` (the npm scripts already set it).

## How it scores (transparent, no black box)

| Check | Points | Source |
|---|---|---|
| Liquidity ≥ $20K / $10K / $5K | +20 / +12 / +6 | CoinGecko `reserve_in_usd` |
| 24h volume ≥ $1K / $100 | +10 / +5 | CoinGecko `volume_usd.h24` |
| Buys ≥ sells (24h) | +5; heavy selling −10 | CoinGecko `transactions.h24` |
| FDV / liquidity < 10x | +5; > 50x −10 | CoinGecko `fdv_usd` |
| Launched < 1h ago | +5 | CoinGecko `pool_created_at` |
| Mint authority renounced | +20; **live −40 (hard fail)** | Solana `getAccountInfo` |
| Freeze authority renounced | +10; live −15 | Solana `getAccountInfo` |
| Permanent delegate extension | **−40 (hard fail)** | Solana Token-2022 TLV scan |
| Transfer hook / pausable | −15 each | Solana Token-2022 TLV scan |
| Transfer fee on every transfer | −10 | Solana Token-2022 extension |
| Top-10 holders < 30% / 30–50% / > 50% | +15 / +5 / −15 | Solana `getTokenLargestAccounts` (or CoinGecko top holders with key) |
| GT Score ≥ 50 / 30–49 / < 30 | +10 / +5 / −5 | CoinGecko `tokens/{mint}/info` (key only) |

**Verdicts:** `PASS` ≥ 70 (no hard fail) · `WATCH` 40–69 · `RISKY` < 40 or hard fail.
Unknown data is reported as **unknown** and scores 0 — never guessed.

## How CoinGecko API is used

Base URL `https://pro-api.coingecko.com/api/v3` with an Analyst key, otherwise
`https://api.coingecko.com/api/v3` (public). All onchain calls use network `solana`.

| Endpoint | Used for | Needs key? |
|---|---|---|
| `GET /onchain/networks/solana/new_pools` | Discovery: newest pools, price, liquidity, FDV, volume, buys/sells | No |
| `GET /onchain/networks/solana/trending_pools` | (available) trending context | No |
| `GET /onchain/networks/solana/tokens/{mint}/info` | GT Score, holder count | Yes |
| `GET /onchain/networks/solana/tokens/{mint}/top_holders` | Holder concentration | Yes |
| `GET /onchain/pools/megafilter?networks=solana` | Second discovery net, screened by liquidity | Yes |

Without a key the scout still runs end-to-end: discovery and scoring use the
public pool data, and Solana RPC covers the authority/extension checks. With a
key it additionally scores GT Score, exact top holders, and megafilter
screening. Data is attributed wherever shown ("Data by CoinGecko API").

## How Solana is used

Everything is **read-only** — no wallet, no signing, no transactions.

- `getAccountInfo` on each candidate mint, parsed locally: the 82-byte base
  Mint (mint authority, supply, decimals, freeze authority) plus a resilient
  TLV scan of Token-2022 extensions (verified against live pump.fun mints:
  `MetadataPointer` @166, `TokenMetadata` @234). Flags permanent delegate,
  transfer hook, transfer fees and pausable tokens.
- `getTokenLargestAccounts` for top-10 holder concentration (public RPCs
  throttle this method hard — on failure the scout reports "unknown" instead
  of inventing a number; with an Analyst key CoinGecko top holders is used).
- Links to every pool/token point at GeckoTerminal and Solscan.

## Project layout

```
src/
  index.js      CLI: scan | brief | status
  scout.js      orchestration: discover -> screen -> deep-check -> score
  coingecko.js  CoinGecko client (public + Analyst, graceful 401 fallback)
  solana.js     Solana RPC client + mint/extension parser
  rules.js      scoring engine (pure, unit-tested)
  state.js      seen-pool store (new vs changed verdicts)
  brief.js      Markdown + HTML brief renderers
  telegram.js   optional Telegram delivery
  config.js     .env + env config
test/           node:test suites (11 tests, no network)
briefs/         generated briefs (latest.md / latest.html / latest.json)
docs/           demo script
screenshots/    screenshots for this README
```

## Verification (real data, 11 Dec 2026)

```bash
npm test            # 11/11 pass
npm run scan        # live scan, public mode (no key)
```

Latest verified run (Analyst mode, key configured 11 Dec 2026):

```
[scout] mode=analyst — discovering new Solana pools via CoinGecko…
[scout] megafilter added 20 candidates
[scout] discovered 40 pools
[scout] 24 pass the first screen; deep-checking 8
[scout] YZY / USDC — PASS 80 (liq $37259987, mint renounced)
[scout] TRUMP / USDC — WATCH 60 (liq $3252054, mint renounced)
[scout] CASH / USDC — RISKY -25 (liq $2676321, mint LIVE)
[scout] SPCX / USDC — RISKY -10 (liq $2570753, mint LIVE)
[scout] CLAUDIA / SOL — PASS 75 (liq $476870, mint renounced)
[scout] TripleT / SOL — PASS 80 (liq $260218, mint renounced)
[scout] ETCHY / SOL — PASS 70 (liq $223118, mint renounced)
[scout] mihao / SOL — PASS 75 (liq $193419, mint renounced)
summary: 5 PASS · 1 WATCH · 2 RISKY
```

Full brief: [`briefs/latest.md`](briefs/latest.md). Known limits
(documented, not hidden): holder concentration is often "unknown" because
public Solana RPCs throttle `getTokenLargestAccounts`; GT Score now works
with the Analyst key configured.

## Demo video

Script: [`docs/DEMO-SCRIPT.md`](docs/DEMO-SCRIPT.md) (under 3 minutes).

## Attribution

Data by [CoinGecko API](https://www.coingecko.com/en/api). Solana verification
via public JSON-RPC. Built during the Long Tail hackathon (1–15 Dec 2026).

_Not financial advice. Scores are screening signals, not recommendations — DYOR._
