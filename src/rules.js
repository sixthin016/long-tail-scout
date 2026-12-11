// Risk scoring engine (pure functions — fully unit-testable, no network).
// Every check is transparent: id, label, status, detail, points. Scores are
// additive and documented in README.md. Unknown data is reported as unknown,
// never scored as good or bad.
//
// Verdicts:
//   PASS  — score >= 70 and no hard fail: worth a closer look.
//   WATCH — score 40–69: interesting but with open questions.
//   RISKY — score < 40, or a hard fail (live mint authority / permanent
//           delegate): do not touch without a very good reason.

export const VERDICTS = ['PASS', 'WATCH', 'RISKY'];

function check(id, label, status, detail, points) {
  return { id, label, status, detail, points };
}

const num = (v) => (Number.isFinite(v) ? v : null);

/**
 * Score one pool.
 * @param {object} pool CoinGecko pool (see coingecko.normalizePool)
 * @param {object} onchain Solana verification ({ok, mintAuthorityRenounced,
 *   freezeAuthorityRenounced, extensions, transferFeeBps, supply}) or null
 * @param {object} holders {ok, top10SharePct} or {ok:false, unknown:true}
 * @param {object} cgExtra {gtScore} (Analyst key only) or null
 */
export function scorePool(pool, onchain, holders, cgExtra) {
  const checks = [];
  let score = 0;
  let hardFail = null;

  // --- Liquidity (CoinGecko reserve_in_usd) ---
  const liq = num(pool.liquidityUsd);
  if (liq === null) {
    checks.push(check('liquidity', 'Liquidity', 'unknown', 'no liquidity reported', 0));
  } else if (liq >= 20000) {
    score += 20;
    checks.push(check('liquidity', 'Liquidity', 'pass', `$${fmt(liq)} in pool`, 20));
  } else if (liq >= 10000) {
    score += 12;
    checks.push(check('liquidity', 'Liquidity', 'pass', `$${fmt(liq)} in pool`, 12));
  } else if (liq >= 5000) {
    score += 6;
    checks.push(check('liquidity', 'Liquidity', 'warn', `thin: $${fmt(liq)} in pool`, 6));
  } else {
    checks.push(check('liquidity', 'Liquidity', 'warn', `very thin: $${fmt(liq)} in pool`, 0));
  }

  // --- 24h volume ---
  const vol = num(pool.volume24hUsd);
  if (vol === null) {
    checks.push(check('volume', '24h volume', 'unknown', 'no volume reported', 0));
  } else if (vol >= 1000) {
    score += 10;
    checks.push(check('volume', '24h volume', 'pass', `$${fmt(vol)} traded in 24h`, 10));
  } else if (vol >= 100) {
    score += 5;
    checks.push(check('volume', '24h volume', 'pass', `$${fmt(vol)} traded in 24h`, 5));
  } else {
    checks.push(check('volume', '24h volume', 'warn', `$${fmt(vol)} traded in 24h — quiet`, 0));
  }

  // --- Buy/sell balance (24h transactions) ---
  const buys = pool.buys24h || 0;
  const sells = pool.sells24h || 0;
  if (buys + sells === 0) {
    checks.push(check('flow', 'Buy/sell flow', 'unknown', 'no trades in 24h', 0));
  } else if (buys >= sells) {
    score += 5;
    checks.push(check('flow', 'Buy/sell flow', 'pass', `${buys} buys vs ${sells} sells (24h)`, 5));
  } else if (sells > buys * 2) {
    score -= 10;
    checks.push(
      check('flow', 'Buy/sell flow', 'fail', `${buys} buys vs ${sells} sells (24h) — heavy selling`, -10),
    );
  } else {
    checks.push(check('flow', 'Buy/sell flow', 'warn', `${buys} buys vs ${sells} sells (24h)`, 0));
  }

  // --- FDV vs liquidity ---
  const fdv = num(pool.fdvUsd);
  if (liq !== null && fdv !== null && liq > 0) {
    const ratio = fdv / liq;
    if (ratio < 10) {
      score += 5;
      checks.push(check('fdv-ratio', 'FDV / liquidity', 'pass', `FDV $${fmt(fdv)} is ${ratio.toFixed(1)}x liquidity`, 5));
    } else if (ratio <= 50) {
      checks.push(check('fdv-ratio', 'FDV / liquidity', 'warn', `FDV $${fmt(fdv)} is ${ratio.toFixed(1)}x liquidity`, 0));
    } else {
      score -= 10;
      checks.push(
        check('fdv-ratio', 'FDV / liquidity', 'fail', `FDV $${fmt(fdv)} is ${ratio.toFixed(1)}x liquidity — inflated`, -10),
      );
    }
  } else {
    checks.push(check('fdv-ratio', 'FDV / liquidity', 'unknown', 'FDV or liquidity missing', 0));
  }

  // --- Pool age ---
  if (pool.createdAt) {
    const ageMin = (Date.now() - new Date(pool.createdAt).getTime()) / 60000;
    if (ageMin < 60) {
      score += 5;
      checks.push(check('age', 'Pool age', 'pass', `launched ${Math.max(1, Math.round(ageMin))} min ago`, 5));
    } else {
      checks.push(
        check('age', 'Pool age', 'pass', `launched ${Math.round(ageMin / 60)}h ago`, 0),
      );
    }
  } else {
    checks.push(check('age', 'Pool age', 'unknown', 'creation time missing', 0));
  }

  // --- Solana onchain verification ---
  if (!onchain || !onchain.ok) {
    checks.push(
      check('mint-auth', 'Mint authority', 'unknown', 'Solana RPC unavailable — not verified', 0),
    );
    checks.push(
      check('freeze-auth', 'Freeze authority', 'unknown', 'Solana RPC unavailable — not verified', 0),
    );
  } else {
    if (onchain.mintAuthorityRenounced) {
      score += 20;
      checks.push(check('mint-auth', 'Mint authority', 'pass', 'renounced — no new tokens can be minted', 20));
    } else {
      score -= 40;
      hardFail = 'mint authority still live';
      checks.push(
        check('mint-auth', 'Mint authority', 'fail', 'LIVE — dev can mint new tokens at will', -40),
      );
    }
    if (onchain.freezeAuthorityRenounced) {
      score += 10;
      checks.push(check('freeze-auth', 'Freeze authority', 'pass', 'renounced — holdings cannot be frozen', 10));
    } else {
      score -= 15;
      checks.push(
        check('freeze-auth', 'Freeze authority', 'fail', 'LIVE — dev can freeze holder accounts', -15),
      );
    }
    // Token-2022 extensions
    const exts = onchain.extensions || [];
    const risky = exts.filter((e) => [2, 11, 28].includes(e.type));
    if (risky.length === 0) {
      const names = exts.map((e) => e.name);
      checks.push(
        check(
          'extensions',
          'Token extensions',
          'pass',
          exts.length ? `only benign: ${names.join(', ')}` : 'none',
          0,
        ),
      );
    } else {
      for (const e of risky) {
        if (e.type === 11) {
          score -= 40;
          hardFail = 'permanent delegate present';
          checks.push(
            check('extensions', 'Permanent delegate', 'fail', 'a delegate can move ANY holder balance', -40),
          );
        } else if (e.type === 2) {
          score -= 15;
          checks.push(
            check('extensions', 'Transfer hook', 'fail', 'transfers run through a hook program', -15),
          );
        } else if (e.type === 28) {
          score -= 15;
          checks.push(check('extensions', 'Pausable', 'fail', 'token can be paused', -15));
        }
      }
    }
    if (onchain.transferFeeBps !== null && onchain.transferFeeBps !== undefined) {
      score -= 10;
      checks.push(
        check(
          'transfer-fee',
          'Transfer fee',
          'fail',
          `${(onchain.transferFeeBps / 100).toFixed(2)}% fee on every transfer`,
          -10,
        ),
      );
    }
  }

  // --- Holder concentration ---
  if (!holders || !holders.ok) {
    checks.push(
      check(
        'holders',
        'Holder concentration',
        'unknown',
        holders?.reason ? `unavailable (${holders.reason})` : 'unavailable',
        0,
      ),
    );
  } else if (holders.top10SharePct === null || holders.top10SharePct === undefined) {
    checks.push(check('holders', 'Holder concentration', 'unknown', 'supply unknown', 0));
  } else {
    const s = holders.top10SharePct;
    if (s < 30) {
      score += 15;
      checks.push(check('holders', 'Holder concentration', 'pass', `top 10 hold ${s.toFixed(1)}% of supply`, 15));
    } else if (s <= 50) {
      score += 5;
      checks.push(check('holders', 'Holder concentration', 'warn', `top 10 hold ${s.toFixed(1)}% of supply`, 5));
    } else {
      score -= 15;
      checks.push(
        check('holders', 'Holder concentration', 'fail', `top 10 hold ${s.toFixed(1)}% of supply — concentrated`, -15),
      );
    }
  }

  // --- CoinGecko GT Score (Analyst key only) ---
  const gt = cgExtra?.gtScore;
  if (gt === null || gt === undefined) {
    checks.push(check('gt-score', 'CoinGecko GT Score', 'unknown', 'needs Analyst API key', 0));
  } else if (gt >= 50) {
    score += 10;
    checks.push(check('gt-score', 'CoinGecko GT Score', 'pass', `GT Score ${gt}`, 10));
  } else if (gt >= 30) {
    score += 5;
    checks.push(check('gt-score', 'CoinGecko GT Score', 'warn', `GT Score ${gt}`, 5));
  } else {
    score -= 5;
    checks.push(check('gt-score', 'CoinGecko GT Score', 'fail', `GT Score ${gt} — low trust`, -5));
  }

  const verdict = hardFail ? 'RISKY' : score >= 70 ? 'PASS' : score >= 40 ? 'WATCH' : 'RISKY';
  return {
    score,
    verdict,
    hardFail,
    checks,
    reasons: checks.filter((c) => c.status === 'fail' || c.status === 'warn').map((c) => c.detail),
  };
}

function fmt(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return n.toFixed(n < 10 ? 2 : 0);
}
