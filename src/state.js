// Persistent state: which pools have been seen, their last verdict, and
// verdict history. Lets the scout report NEW pools and CHANGED verdicts
// across runs instead of repeating the same list every hour.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.js';

const STATE_DIR = join(config.root, 'state');
const STATE_FILE = join(STATE_DIR, 'seen.json');

export function loadState() {
  try {
    if (!existsSync(STATE_FILE)) return { pools: {}, runs: [] };
    const s = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
    return { pools: s.pools || {}, runs: s.runs || [] };
  } catch {
    return { pools: {}, runs: [] };
  }
}

export function saveState(state) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

/**
 * Merge fresh results into state. Returns the pools annotated with
 * isNew / verdictChanged vs the previous run.
 */
export function mergeResults(state, results, runMeta) {
  const now = new Date().toISOString();
  const annotated = results.map((r) => {
    const prev = state.pools[r.poolAddress];
    const isNew = !prev;
    const verdictChanged = !!prev && prev.verdict !== r.verdict;
    state.pools[r.poolAddress] = {
      poolAddress: r.poolAddress,
      baseMint: r.baseMint,
      name: r.name,
      verdict: r.verdict,
      score: r.score,
      liquidityUsd: r.liquidityUsd,
      firstSeenAt: prev?.firstSeenAt || now,
      lastSeenAt: now,
      history: [...(prev?.history || []), { at: now, verdict: r.verdict, score: r.score }].slice(-10),
    };
    return { ...r, isNew, verdictChanged, prevVerdict: prev?.verdict || null };
  });
  state.runs.push({ ...runMeta, at: now, poolsSeen: results.length });
  state.runs = state.runs.slice(-30);
  return annotated;
}
