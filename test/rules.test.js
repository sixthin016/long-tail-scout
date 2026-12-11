// Unit tests for the scoring engine (pure functions, no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import { scorePool } from '../src/rules.js';
import { parseMintAccount } from '../src/solana.js';

const basePool = {
  name: 'TEST / SOL',
  poolAddress: 'abc',
  baseMint: 'mint1',
  quoteMint: 'So11111111111111111111111111111111111111112',
  liquidityUsd: 50000,
  volume24hUsd: 5000,
  buys24h: 120,
  sells24h: 40,
  fdvUsd: 200000,
  priceUsd: 0.0002,
  priceChange24hPct: 12,
  createdAt: new Date(Date.now() - 20 * 60000).toISOString(),
};

const cleanOnchain = {
  ok: true,
  mintAuthorityRenounced: true,
  freezeAuthorityRenounced: true,
  extensions: [],
  transferFeeBps: null,
  supply: 1000000000n,
  decimals: 6,
};

test('clean healthy pool scores PASS', () => {
  const r = scorePool(basePool, cleanOnchain, { ok: true, top10SharePct: 18 }, { gtScore: 62 });
  assert.equal(r.verdict, 'PASS');
  assert.ok(r.score >= 70, `score ${r.score}`);
  assert.equal(r.hardFail, null);
});

test('live mint authority is a hard fail to RISKY', () => {
  const bad = { ...cleanOnchain, mintAuthorityRenounced: false };
  const r = scorePool(basePool, bad, { ok: true, top10SharePct: 18 }, { gtScore: 62 });
  assert.equal(r.verdict, 'RISKY');
  assert.equal(r.hardFail, 'mint authority still live');
});

test('permanent delegate extension is a hard fail', () => {
  const bad = { ...cleanOnchain, extensions: [{ type: 11, name: 'PermanentDelegate', length: 32 }] };
  const r = scorePool(basePool, bad, { ok: true, top10SharePct: 18 }, null);
  assert.equal(r.verdict, 'RISKY');
  assert.equal(r.hardFail, 'permanent delegate present');
});

test('concentrated holders drag the score down', () => {
  const r = scorePool(basePool, cleanOnchain, { ok: true, top10SharePct: 82 }, null);
  const c = r.checks.find((x) => x.id === 'holders');
  assert.equal(c.status, 'fail');
  assert.ok(c.points < 0);
});

test('unknown holders are reported unknown, not scored', () => {
  const r = scorePool(basePool, cleanOnchain, { ok: false, unknown: true, reason: 'rate-limited' }, null);
  const c = r.checks.find((x) => x.id === 'holders');
  assert.equal(c.status, 'unknown');
  assert.equal(c.points, 0);
});

test('thin liquidity + no volume lands WATCH or RISKY, never PASS', () => {
  const thin = { ...basePool, liquidityUsd: 2100, volume24hUsd: 5, buys24h: 2, sells24h: 1 };
  const r = scorePool(thin, cleanOnchain, { ok: false, unknown: true }, null);
  assert.notEqual(r.verdict, 'PASS');
});

test('heavy selling is penalised', () => {
  const dump = { ...basePool, buys24h: 10, sells24h: 90 };
  const r = scorePool(dump, cleanOnchain, { ok: true, top10SharePct: 20 }, null);
  const c = r.checks.find((x) => x.id === 'flow');
  assert.equal(c.status, 'fail');
});

test('inflated FDV vs liquidity is penalised', () => {
  const inf = { ...basePool, fdvUsd: 5000000, liquidityUsd: 50000 };
  const r = scorePool(inf, cleanOnchain, { ok: true, top10SharePct: 20 }, null);
  const c = r.checks.find((x) => x.id === 'fdv-ratio');
  assert.equal(c.status, 'fail');
});

// --- mint account parsing ---

function buildMint({ mintAuth = false, freezeAuth = false, extensions = [] } = {}) {
  const buf = Buffer.alloc(82);
  if (mintAuth) {
    buf.writeUInt32LE(1, 0);
    Buffer.from('aa'.repeat(32), 'hex').copy(buf, 4);
  }
  buf.writeBigUInt64LE(1000000000n, 36);
  buf[44] = 6;
  buf[45] = 1;
  if (freezeAuth) {
    buf.writeUInt32LE(1, 46);
    Buffer.from('bb'.repeat(32), 'hex').copy(buf, 50);
  }
  const parts = [buf];
  for (const [type, data] of extensions) {
    const h = Buffer.alloc(4);
    h.writeUInt16LE(type, 0);
    h.writeUInt16LE(data.length, 2);
    parts.push(h, data);
  }
  return Buffer.concat(parts);
}

test('parseMintAccount reads authorities from the base struct', () => {
  const raw = buildMint({ mintAuth: true, freezeAuth: false });
  const p = parseMintAccount(raw);
  assert.equal(p.mintAuthorityRenounced, false);
  assert.equal(p.freezeAuthorityRenounced, true);
  assert.equal(p.decimals, 6);
  assert.equal(p.supply, 1000000000n);
});

test('parseMintAccount finds extensions after zero padding', () => {
  // Real pump.fun mints pad bytes 82..165 with zeros, then MetadataPointer @166.
  const pad = Buffer.alloc(84); // 82 + 84 = 166
  const meta = Buffer.alloc(64);
  const h = Buffer.alloc(4);
  h.writeUInt16LE(18, 0);
  h.writeUInt16LE(64, 2);
  const raw = Buffer.concat([buildMint(), pad, h, meta]);
  const p = parseMintAccount(raw);
  assert.equal(p.extensions.length, 1);
  assert.equal(p.extensions[0].name, 'MetadataPointer');
});

test('parseMintAccount extracts transfer fee bps from the tail', () => {
  const body = Buffer.alloc(108);
  body.writeBigUInt64LE(1000000n, 90 + 8); // newer maxFee
  body.writeUInt16LE(250, 90 + 16); // newer feeBps = 2.50%
  const raw = buildMint({ extensions: [[1, body]] });
  const p = parseMintAccount(raw);
  assert.equal(p.transferFeeBps, 250);
});
