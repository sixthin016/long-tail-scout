// Brief renderers: Markdown (for the repo + Telegram) and a single-file HTML
// report (for judges and the demo video). Every number links to its source.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.js';

const fmtUsd = (n) => {
  if (!Number.isFinite(n)) return 'n/a';
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(n < 10 ? 2 : 0)}`;
};

const verdictEmoji = { PASS: '✅', WATCH: '⚠️', RISKY: '🛑' };

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderMarkdown(scan, annotated) {
  const d = new Date(scan.generatedAt);
  const dateStr = d.toISOString().slice(0, 10);
  const timeStr = d.toISOString().slice(11, 16) + ' UTC';
  const fresh = annotated.filter((r) => r.isNew);
  const changed = annotated.filter((r) => r.verdictChanged);
  const picks = annotated.filter((r) => r.verdict === 'PASS');
  const lines = [];
  lines.push(`# Longtail Scout — daily brief (${dateStr} ${timeStr})`);
  lines.push('');
  lines.push(
    `Autonomous scan of the newest Solana pools. Mode: **${scan.mode}** (CoinGecko ${scan.mode === 'analyst' ? 'Analyst key' : 'public API — token info, GT Score and top holders need a key'}). ` +
      `Discovered ${scan.discoveredCount} pools, ${scan.screenedCount} passed the first screen, ${scan.checkedCount} deep-checked. ` +
      `Verdicts: ${scan.summary.pass} PASS · ${scan.summary.watch} WATCH · ${scan.summary.risky} RISKY.`,
  );
  lines.push('');
  if (picks.length) {
    lines.push('## Top picks');
    lines.push('');
    for (const p of picks) {
      lines.push(
        `- **${p.name}** — score ${p.score} — liq ${fmtUsd(p.liquidityUsd)}, 24h vol ${fmtUsd(p.volume24hUsd)}, FDV ${fmtUsd(p.fdvUsd)} — [pool](${p.geckoTerminalUrl}) · [token](${p.solscanUrl})`,
      );
    }
    lines.push('');
  }
  if (fresh.length) {
    lines.push(`## New pools (${fresh.length})`);
    lines.push('');
    lines.push('| Pool | Verdict | Score | Liquidity | 24h vol | Mint auth | Top-10 holders |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const r of fresh) lines.push(rowMd(r));
    lines.push('');
  }
  if (changed.length) {
    lines.push(`## Verdict changes (${changed.length})`);
    lines.push('');
    for (const r of changed) {
      lines.push(`- **${r.name}**: ${r.prevVerdict} → **${r.verdict}** (score ${r.score})`);
    }
    lines.push('');
  }
  lines.push('## All checked pools');
  lines.push('');
  for (const r of annotated) {
    lines.push(`### ${verdictEmoji[r.verdict]} ${r.name} — ${r.verdict} (${r.score})`);
    lines.push('');
    lines.push(
      `- Pool: [GeckoTerminal](${r.geckoTerminalUrl}) · Token: [Solscan](${r.solscanUrl}) · Mint: \`${r.baseMint}\``,
    );
    lines.push(
      `- Liquidity ${fmtUsd(r.liquidityUsd)} · 24h volume ${fmtUsd(r.volume24hUsd)} · FDV ${fmtUsd(r.fdvUsd)} · price $${Number.isFinite(r.priceUsd) ? r.priceUsd.toFixed(8) : 'n/a'} · 24h change ${Number.isFinite(r.priceChange24hPct) ? r.priceChange24hPct.toFixed(1) + '%' : 'n/a'} · ${r.buys24h} buys / ${r.sells24h} sells (24h)`,
    );
    lines.push(`- Created: ${r.createdAt || 'unknown'} · DEX: ${r.dexId || 'unknown'}`);
    for (const c of r.checks) {
      const mark = c.status === 'pass' ? '✓' : c.status === 'fail' ? '✗' : c.status === 'warn' ? '!' : '?';
      lines.push(`- [${mark}] **${c.label}**: ${c.detail}`);
    }
    lines.push('');
  }
  lines.push('---');
  lines.push('_Data by [CoinGecko API](https://www.coingecko.com/en/api). Solana verification via public JSON-RPC. Not financial advice — DYOR._');
  return lines.join('\n');
}

function rowMd(r) {
  const mint = r.onchainOk
    ? r.checks.find((c) => c.id === 'mint-auth')?.status === 'pass'
      ? 'renounced'
      : 'LIVE'
    : 'unverified';
  const holders = r.holdersUnknown
    ? 'unknown'
    : (() => {
        const c = r.checks.find((x) => x.id === 'holders');
        return c ? c.detail.replace('top 10 hold ', '') : 'n/a';
      })();
  return `| [${r.name}](${r.geckoTerminalUrl}) | ${r.verdict} | ${r.score} | ${fmtUsd(r.liquidityUsd)} | ${fmtUsd(r.volume24hUsd)} | ${mint} | ${holders} |`;
}

export function renderHtml(scan, annotated) {
  const d = new Date(scan.generatedAt);
  const title = `Longtail Scout — ${d.toISOString().slice(0, 10)}`;
  const rows = annotated
    .map((r) => {
      const badge =
        r.verdict === 'PASS' ? 'pass' : r.verdict === 'WATCH' ? 'watch' : 'risky';
      const checks = r.checks
        .map(
          (c) =>
            `<li class="${c.status}"><b>${esc(c.label)}:</b> ${esc(c.detail)}</li>`,
        )
        .join('\n');
      return `<section class="pool ${badge}">
<h3>${verdictEmoji[r.verdict]} ${esc(r.name)} <span class="verdict">${r.verdict} · ${r.score}</span></h3>
<p class="links"><a href="${esc(r.geckoTerminalUrl)}">GeckoTerminal pool</a> · <a href="${esc(r.solscanUrl)}">Solscan token</a> · <code>${esc(r.baseMint)}</code></p>
<p>Liquidity <b>${esc(fmtUsd(r.liquidityUsd))}</b> · 24h volume <b>${esc(fmtUsd(r.volume24hUsd))}</b> · FDV <b>${esc(fmtUsd(r.fdvUsd))}</b> · 24h change <b>${Number.isFinite(r.priceChange24hPct) ? r.priceChange24hPct.toFixed(1) + '%' : 'n/a'}</b> · ${r.buys24h} buys / ${r.sells24h} sells (24h)</p>
<ul>${checks}</ul>
</section>`;
    })
    .join('\n');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<title>${esc(title)}</title>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:880px;margin:32px auto;padding:0 16px;color:#1a1a2e;background:#f7f7fb}
h1{font-size:26px} h3{margin:0 0 6px}
.pool{background:#fff;border:1px solid #e3e3ee;border-left:6px solid #888;border-radius:10px;padding:16px;margin:16px 0}
.pool.pass{border-left-color:#1d9e57}.pool.watch{border-left-color:#e8a13a}.pool.risky{border-left-color:#d43d3d}
.verdict{font-size:13px;background:#eee;border-radius:6px;padding:2px 8px}
ul{margin:8px 0 0;padding-left:20px} li{margin:3px 0}
li.pass{color:#145c33} li.fail{color:#8f1d1d;font-weight:600} li.warn{color:#7a5200} li.unknown{color:#555}
.links a{color:#2456c9} code{font-size:12px;background:#f0f0f5;padding:1px 5px;border-radius:4px}
.summary{font-size:15px;background:#fff;border:1px solid #e3e3ee;border-radius:10px;padding:14px 16px}
footer{color:#666;font-size:13px;margin:24px 0}
</style></head><body>
<h1>🔭 ${esc(title)}</h1>
<p class="summary">Autonomous scan of the newest Solana pools · mode <b>${esc(scan.mode)}</b> · discovered ${scan.discoveredCount} · screened ${scan.screenedCount} · deep-checked ${scan.checkedCount} · <b>${scan.summary.pass} PASS · ${scan.summary.watch} WATCH · ${scan.summary.risky} RISKY</b><br>Generated ${esc(scan.generatedAt)}</p>
${rows}
<footer>Data by <a href="https://www.coingecko.com/en/api">CoinGecko API</a> · Solana verification via public JSON-RPC · Not financial advice — DYOR.</footer>
</body></html>`;
}

export function writeBriefs(scan, annotated) {
  const dir = join(config.root, 'briefs');
  mkdirSync(dir, { recursive: true });
  const stamp = new Date(scan.generatedAt).toISOString().replace(/[:.]/g, '-').slice(0, 16);
  const md = renderMarkdown(scan, annotated);
  const html = renderHtml(scan, annotated);
  const mdPath = join(dir, `${stamp}.md`);
  writeFileSync(mdPath, md);
  writeFileSync(join(dir, 'latest.md'), md);
  writeFileSync(join(dir, 'latest.html'), html);
  writeFileSync(join(dir, 'latest.json'), JSON.stringify({ ...scan, results: annotated }, null, 2));
  return { mdPath, md: join(dir, 'latest.md'), html: join(dir, 'latest.html') };
}
