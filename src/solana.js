// Solana JSON-RPC client (read-only, public endpoints, no keys).
// Used to verify onchain facts CoinGecko does not expose without a key:
// mint authority, freeze authority, Token-2022 extensions, holder concentration.
import { config } from './config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Token-2022 extension types (SPL Token-2022 program).
export const EXTENSIONS = {
  1: 'TransferFeeConfig',
  2: 'TransferHook',
  3: 'MintCloseAuthority',
  4: 'ConfidentialTransferMint',
  5: 'DefaultAccountState',
  6: 'ImmutableOwner',
  7: 'MemoTransfer',
  8: 'NonTransferable',
  9: 'InterestBearingMint',
  10: 'CpiGuard',
  11: 'PermanentDelegate',
  12: 'NonTransferableAccount',
  13: 'TransferHookAccount',
  14: 'ConfidentialTransferAccount',
  18: 'MetadataPointer',
  19: 'TokenMetadata',
  20: 'GroupPointer',
  21: 'TokenGroup',
  22: 'GroupMemberPointer',
  23: 'TokenGroupMember',
  27: 'ScaledUiAmountMint',
  28: 'Pausable',
};

// Extensions that change what a holder can do with the token.
export const RISKY_EXTENSIONS = new Set([2, 11, 28]); // TransferHook, PermanentDelegate, Pausable

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

let rpcIndex = 0;

async function rpcCall(method, params, { timeoutMs = 15000, maxAttempts = null } = {}) {
  const urls = config.solanaRpcUrls;
  const attempts = maxAttempts || urls.length * 2;
  let lastErr = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const url = urls[(rpcIndex + attempt) % urls.length];
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await res.json().catch(() => ({}));
      if (body.error) {
        const msg = String(body.error.message || '');
        // 429 / rate limits: back off, then rotate endpoint.
        if (body.error.code === 429 || /rate limit/i.test(msg) || body.error.code === -32005) {
          lastErr = new Error(`RPC rate-limited (${url}): ${msg}`);
          await sleep(1500 * (attempt + 1));
          continue;
        }
        throw new Error(`RPC ${method}: ${msg}`);
      }
      if (body.result !== undefined) {
        rpcIndex = (rpcIndex + attempt) % urls.length;
        return body.result;
      }
      throw new Error(`RPC ${method}: empty result`);
    } catch (e) {
      lastErr = e;
      await sleep(800 * (attempt + 1));
    }
    await sleep(600); // keep public RPCs happy: serial, spaced calls
  }
  throw lastErr || new Error(`RPC ${method} failed on all endpoints`);
}

function b64ToBytes(b64) {
  return Buffer.from(b64, 'base64');
}

/**
 * Parse a mint account: base Mint (82 bytes) + Token-2022 extensions.
 * Extensions are TLV-encoded after the base struct; real pump.fun mints pad
 * the gap with zeros, so the scan steps through zero regions instead of
 * assuming the first extension starts exactly at byte 82 (verified against
 * 6 live mints: MetadataPointer @166, TokenMetadata @234).
 */
export function parseMintAccount(raw) {
  if (!raw || raw.length < 82) return null;
  const u32 = (o) => raw.readUInt32LE(o);
  const mintAuthPresent = u32(0) !== 0;
  const freezeAuthPresent = u32(46) !== 0;
  const result = {
    mintAuthority: mintAuthPresent ? raw.subarray(4, 36).toString('hex') : null,
    mintAuthorityRenounced: !mintAuthPresent,
    supply: raw.readBigUInt64LE(36),
    decimals: raw[44],
    initialized: raw[45] === 1,
    freezeAuthority: freezeAuthPresent ? raw.subarray(50, 82).toString('hex') : null,
    freezeAuthorityRenounced: !freezeAuthPresent,
    extensions: [],
    transferFeeBps: null,
    transferFeeMax: null,
  };
  // Resilient TLV scan from offset 82.
  let off = 82;
  while (off + 4 <= raw.length) {
    const type = raw.readUInt16LE(off);
    const len = raw.readUInt16LE(off + 2);
    if (type === 0) {
      off += 4;
      continue;
    }
    if (off + 4 + len > raw.length) break;
    const ext = { type, name: EXTENSIONS[type] || `Unknown(${type})`, length: len };
    if (type === 1 && len >= 18) {
      // TransferFeeConfig body ends with the newer TransferFee:
      // epoch u64 (8) + maximum_fee u64 (8) + fee_basis_points u16 (2).
      const tail = off + 4 + len - 18;
      if (tail >= off + 4) {
        ext.transferFeeMax = Number(raw.readBigUInt64LE(tail + 8));
        ext.transferFeeBps = raw.readUInt16LE(tail + 16);
        result.transferFeeBps = ext.transferFeeBps;
        result.transferFeeMax = ext.transferFeeMax;
      }
    }
    if (type === 2 && len >= 33) {
      ext.hookProgram = raw.subarray(off + 4 + 1, off + 4 + 33).toString('hex');
    }
    if (type === 11 && len >= 32) {
      ext.delegate = raw.subarray(off + 4, off + 4 + 32).toString('hex');
    }
    result.extensions.push(ext);
    off += 4 + len;
  }
  return result;
}

export async function fetchMintInfo(mint) {
  const res = await rpcCall('getAccountInfo', [mint, { encoding: 'base64' }]);
  const value = res?.value; // getAccountInfo result: { context, value }
  if (!value) return { ok: false, error: 'mint account not found' };
  const raw = b64ToBytes(value.data[0]);
  const parsed = parseMintAccount(raw);
  if (!parsed) return { ok: false, error: 'mint account too short' };
  return {
    ok: true,
    program:
      value.owner === TOKEN_2022_PROGRAM
        ? 'Token-2022'
        : value.owner === TOKEN_PROGRAM
          ? 'Token'
          : value.owner,
    ...parsed,
  };
}

/**
 * Top token holders by balance. Returns { ok, top10SharePct, top: [...] } or
 * { ok:false, unknown:true } when the public RPC rate-limits the call — the
 * scout must report "unknown", never invent a number.
 */
export async function fetchHolderConcentration(mint) {
  try {
    // getTokenLargestAccounts is heavily throttled on public RPCs: try each
    // endpoint once, then report "unknown" honestly instead of hammering.
    const value = await rpcCall('getTokenLargestAccounts', [mint, { commitment: 'confirmed' }], {
      timeoutMs: 20000,
      maxAttempts: 2,
    });
    const accounts = value?.value || [];
    if (!accounts.length) return { ok: false, unknown: true, reason: 'no holders returned' };
    // Supply is unknown here; use the sum of the top 20 as a lower bound and
    // the mint supply from fetchMintInfo when available (caller merges).
    const amounts = accounts.map((a) => Number(a.uiAmountString ?? a.uiAmount ?? 0));
    return {
      ok: true,
      top20: accounts.slice(0, 20).map((a, i) => ({
        address: a.address,
        amount: amounts[i],
      })),
      top10Amount: amounts.slice(0, 10).reduce((s, v) => s + v, 0),
      top20Amount: amounts.reduce((s, v) => s + v, 0),
    };
  } catch (e) {
    return { ok: false, unknown: true, reason: String(e.message || e) };
  }
}

export function solscanTokenUrl(mint) {
  return `https://solscan.io/token/${mint}`;
}
