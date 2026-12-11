// Config: reads .env (if present) + process env. No secrets are ever logged.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function loadDotEnv() {
  const p = join(ROOT, '.env');
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim();
    if (!(k in process.env)) process.env[k] = v;
  }
}
loadDotEnv();

const num = (v, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

export const config = {
  root: ROOT,
  coingeckoApiKey: process.env.COINGECKO_API_KEY || '',
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramChatId: process.env.TELEGRAM_CHAT_ID || '',
  solanaRpcUrls: (process.env.SOLANA_RPC_URLS ||
    'https://api.mainnet-beta.solana.com,https://solana.publicnode.com')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  maxDeepChecks: Math.max(1, Math.min(20, num(process.env.SCOUT_MAX_DEEP_CHECKS, 8))),
  minLiquidityUsd: num(process.env.SCOUT_MIN_LIQUIDITY_USD, 2000),
  newPoolPages: Math.max(1, Math.min(3, num(process.env.SCOUT_NEW_POOL_PAGES, 1))),
};

export const hasApiKey = () => config.coingeckoApiKey.length > 0;
export const keyMode = () => (hasApiKey() ? 'analyst' : 'public');
