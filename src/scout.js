// Scout orchestration: discover -> screen -> deep-check -> score.
import { config, keyMode } from './config.js';
import * as cg from './coingecko.js';
import * as sol from './solana.js';
import { scorePool } from './rules.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** First screen on CoinGecko list data only (no extra calls). */
function screenCandidate(pool) {
  if (!pool || !pool.baseMint || !pool.poolAddress) return false;
  // Quote must be SOL or USDC; skip SOL/USDC themselves and stable pairs.
  if (![cg.KNOWN_MINTS.SOL, cg.KNOWN_MINTS.USDC].includes(pool.quoteMint)) return false;
  if ([cg.KNOWN_MINTS.SOL, cg.KNOWN_MINTS.USDC].includes(pool.baseMint)) return false;
  if (!Number.isFinite(pool.liquidityUsd) || pool.liquidityUsd < config.minLiquidityUsd) return false;
  return true;
}

async function deepCheck(pool) {
  const out = { onchain: null, holders: null, cgExtra: null };
  // Solana verification (always, key or not).
  try {
    const mint = await sol.fetchMintInfo(pool.baseMint);
    out.onchain = mint.ok ? mint : { ok: false, error: mint.error };
  } catch (e) {
    out.onchain = { ok: false, error: String(e.message || e) };
  }
  await sleep(700);
  // Holder concentration via public RPC (rate-limited; unknown is honest).
  if (out.onchain?.ok) {
    try {
      const hc = await sol.fetchHolderConcentration(pool.baseMint);
      if (hc.ok) {
        const supply = Number(out.onchain.supply) / 10 ** (out.onchain.decimals ?? 0);
        const top10SharePct = supply > 0 ? (hc.top10Amount / supply) * 100 : null;
        out.holders = { ok: true, top10SharePct, top10: hc.top20.slice(0, 10) };
      } else {
        out.holders = { ok: false, unknown: true, reason: hc.reason };
      }
    } catch (e) {
      out.holders = { ok: false, unknown: true, reason: String(e.message || e) };
    }
    await sleep(700);
  }
  // Analyst-only CoinGecko enrichment.
  if (keyMode() === 'analyst') {
    try {
      const info = await cg.fetchTokenInfo(pool.baseMint);
      if (info.ok) out.cgExtra = { gtScore: info.info.gtScore, holders: info.info.holders };
      const th = await cg.fetchTopHolders(pool.baseMint);
      if (th.ok && th.holders.length) {
        const top10 = th.holders.slice(0, 10).reduce((s, h) => s + (h.percentage || 0), 0);
        out.holders = { ok: true, top10SharePct: top10, source: 'coingecko' };
      }
    } catch {
      // enrichment is optional; scoring already handles missing data
    }
  }
  return out;
}

export async function runScan({ limit = config.maxDeepChecks, log = console.log } = {}) {
  const startedAt = new Date().toISOString();
  const mode = keyMode();
  log(`[scout] mode=${mode} — discovering new Solana pools via CoinGecko…`);

  // 1. Discover: new pools (public). With a key, megafilter adds a second net.
  let discovered = [];
  let discoverErrors = [];
  for (let page = 1; page <= config.newPoolPages; page++) {
    const r = await cg.fetchNewPools(page);
    if (r.ok) discovered.push(...r.pools);
    else discoverErrors.push(`new_pools p${page}: HTTP ${r.status}`);
    await sleep(400);
  }
  if (mode === 'analyst') {
    const mf = await cg.fetchMegafilter({ minLiquidityUsd: config.minLiquidityUsd });
    if (mf.ok) {
      const seen = new Set(discovered.map((p) => p.poolAddress));
      for (const p of mf.pools) if (!seen.has(p.poolAddress)) discovered.push(p);
      log(`[scout] megafilter added ${mf.pools.length} candidates`);
    } else {
      discoverErrors.push(`megafilter: HTTP ${mf.status}`);
    }
  }
  log(`[scout] discovered ${discovered.length} pools`);

  // 2. Screen on list data.
  const candidates = discovered.filter(screenCandidate);
  // Prefer the most liquid, then newest.
  candidates.sort((a, b) => (b.liquidityUsd || 0) - (a.liquidityUsd || 0));
  const shortlist = candidates.slice(0, limit);
  log(`[scout] ${candidates.length} pass the first screen; deep-checking ${shortlist.length}`);

  // 3. Deep-check + score (serial: public RPCs rate-limit bursts).
  const results = [];
  for (const pool of shortlist) {
    const { onchain, holders, cgExtra } = await deepCheck(pool);
    const scored = scorePool(pool, onchain, holders, cgExtra);
    results.push({
      ...pool,
      ...scored,
      solscanUrl: sol.solscanTokenUrl(pool.baseMint),
      onchainOk: !!onchain?.ok,
      holdersUnknown: !holders?.ok,
      gtScore: cgExtra?.gtScore ?? null,
    });
    log(
      `[scout] ${pool.name} — ${scored.verdict} ${scored.score} ` +
        `(liq $${Math.round(pool.liquidityUsd || 0)}, mint ${onchain?.ok ? (onchain.mintAuthorityRenounced ? 'renounced' : 'LIVE') : 'unverified'})`,
    );
  }

  const summary = {
    pass: results.filter((r) => r.verdict === 'PASS').length,
    watch: results.filter((r) => r.verdict === 'WATCH').length,
    risky: results.filter((r) => r.verdict === 'RISKY').length,
  };
  return {
    generatedAt: startedAt,
    finishedAt: new Date().toISOString(),
    mode,
    discoveredCount: discovered.length,
    screenedCount: candidates.length,
    checkedCount: results.length,
    discoverErrors,
    summary,
    results,
  };
}
