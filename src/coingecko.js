// CoinGecko API client (onchain endpoints).
// - With COINGECKO_API_KEY: Pro API (pro-api.coingecko.com) + Analyst endpoints
//   (token info, top holders, megafilter, GT Score).
// - Without a key: public API (api.coingecko.com). Only the pool list endpoints
//   (new_pools, trending_pools) are open without a key; the detail endpoints
//   answer 401 and are skipped gracefully (their data is marked "unknown").
// Rate limits without a key are low, so a full public scan makes ~2 calls.
import { config, hasApiKey } from './config.js';

const PRO_BASE = 'https://pro-api.coingecko.com/api/v3';
const PUB_BASE = 'https://api.coingecko.com/api/v3';
const SOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function baseUrl() {
  return hasApiKey() ? PRO_BASE : PUB_BASE;
}

async function get(path, { retries = 2 } = {}) {
  const url = `${baseUrl()}${path}`;
  const headers = { accept: 'application/json' };
  if (hasApiKey()) headers['x-cg-pro-api-key'] = config.coingeckoApiKey;
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
      const body = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403) {
        return { ok: false, status: res.status, keyRequired: true, body };
      }
      if (res.status === 429) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      if (!res.ok) return { ok: false, status: res.status, body };
      return { ok: true, status: res.status, body };
    } catch (e) {
      lastErr = e;
      await sleep(1000 * (attempt + 1));
    }
  }
  return { ok: false, status: 0, error: String(lastErr) };
}

/** Newest pools on Solana, most recent first. Public: no key needed. */
export async function fetchNewPools(page = 1) {
  const r = await get(`/onchain/networks/solana/new_pools?page=${page}`);
  if (!r.ok) return { ok: false, status: r.status, keyRequired: r.keyRequired, pools: [] };
  return { ok: true, pools: (r.body.data || []).map(normalizePool) };
}

/** Currently trending Solana pools. Public: no key needed. */
export async function fetchTrendingPools() {
  const r = await get('/onchain/networks/solana/trending_pools');
  if (!r.ok) return { ok: false, status: r.status, pools: [] };
  return { ok: true, pools: (r.body.data || []).map(normalizePool) };
}

/** Full pool detail. Analyst key required (401 without). */
export async function fetchPoolDetail(poolAddress) {
  const r = await get(`/onchain/networks/solana/pools/${poolAddress}`);
  if (!r.ok) return { ok: false, status: r.status, keyRequired: r.keyRequired };
  return { ok: true, pool: normalizePool(r.body.data) };
}

/** Token info: name, GT Score, mint/freeze authority, holder count. Key required. */
export async function fetchTokenInfo(mint) {
  const r = await get(`/onchain/networks/solana/tokens/${mint}/info`);
  if (!r.ok) return { ok: false, status: r.status, keyRequired: r.keyRequired };
  const a = r.body.data?.attributes || {};
  return {
    ok: true,
    info: {
      name: a.name || null,
      symbol: a.symbol || null,
      imageUrl: a.image_url || null,
      gtScore: typeof a.gt_score === 'number' ? a.gt_score : null,
      mintAuthority: a.mint_authority ?? null,
      freezeAuthority: a.freeze_authority ?? null,
      holders: a.holders ?? null,
      coingeckoUrl: `https://www.coingecko.com/en/coins/${r.body.data?.id || ''}`,
    },
  };
}

/** Top holders for a token. Analyst key required. */
export async function fetchTopHolders(mint) {
  const r = await get(`/onchain/networks/solana/tokens/${mint}/top_holders`);
  if (!r.ok) return { ok: false, status: r.status, keyRequired: r.keyRequired };
  const holders = (r.body.data || []).map((h) => ({
    address: h.attributes?.address || h.id || '',
    amount: Number(h.attributes?.amount ?? 0),
    percentage: Number(h.attributes?.percentage ?? 0),
  }));
  return { ok: true, holders };
}

/**
 * Megafilter screening (Analyst exclusive). Best-effort: any failure (wrong
 * params, 401, 429) returns ok:false and the caller falls back to new_pools.
 */
export async function fetchMegafilter({ minLiquidityUsd = 5000 } = {}) {
  const q = new URLSearchParams({
    networks: 'solana',
    min_liquidity: String(minLiquidityUsd),
  });
  const r = await get(`/onchain/pools/megafilter?${q.toString()}`, { retries: 1 });
  if (!r.ok) return { ok: false, status: r.status, keyRequired: r.keyRequired, pools: [] };
  return { ok: true, pools: (r.body.data || []).map(normalizePool) };
}

export function normalizePool(item) {
  if (!item) return null;
  const a = item.attributes || {};
  const rel = item.relationships || {};
  const baseId = rel.base_token?.data?.id || '';
  const quoteId = rel.quote_token?.data?.id || '';
  const tx = a.transactions || {};
  const vol = a.volume_usd || {};
  const chg = a.price_change_percentage || {};
  const buys24 = Number(tx.h24?.buys ?? 0);
  const sells24 = Number(tx.h24?.sells ?? 0);
  return {
    poolAddress: a.address || item.id?.replace('solana_', '') || '',
    name: a.name || '',
    baseMint: baseId.replace('solana_', ''),
    quoteMint: quoteId.replace('solana_', ''),
    baseSymbol: (a.name || '').split(' / ')[0] || '',
    quoteSymbol: (a.name || '').split(' / ')[1] || '',
    createdAt: a.pool_created_at || null,
    priceUsd: Number(a.base_token_price_usd ?? NaN),
    fdvUsd: Number(a.fdv_usd ?? NaN),
    marketCapUsd: Number(a.market_cap_usd ?? NaN),
    liquidityUsd: Number(a.reserve_in_usd ?? NaN),
    volume24hUsd: Number(vol.h24 ?? NaN),
    volume1hUsd: Number(vol.h1 ?? NaN),
    buys24h: buys24,
    sells24h: sells24,
    txns24h: buys24 + sells24,
    priceChange24hPct: Number(chg.h24 ?? NaN),
    priceChange1hPct: Number(chg.h1 ?? NaN),
    dexId: rel.dex?.data?.id || '',
    geckoTerminalUrl: a.address
      ? `https://www.geckoterminal.com/solana/pools/${a.address}`
      : '',
  };
}

export const KNOWN_MINTS = { SOL, USDC };
