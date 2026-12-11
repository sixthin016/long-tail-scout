// Telegram delivery (optional). Sends a short plain-text summary + top picks.
// No parse_mode: plain text avoids Markdown-escaping bugs. Skips silently
// when TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID are not configured.
import { config } from './config.js';

export async function sendBrief(scan, annotated) {
  if (!config.telegramBotToken || !config.telegramChatId) {
    return { sent: false, reason: 'telegram not configured' };
  }
  const picks = annotated.filter((r) => r.verdict === 'PASS');
  const d = new Date(scan.generatedAt).toISOString().slice(0, 10);
  const lines = [
    `🔭 Longtail Scout — ${d}`,
    `New Solana pools: ${scan.discoveredCount} found, ${scan.checkedCount} deep-checked.`,
    `${scan.summary.pass} PASS · ${scan.summary.watch} WATCH · ${scan.summary.risky} RISKY`,
    '',
  ];
  for (const p of picks.slice(0, 3)) {
    lines.push(`✅ ${p.name} — score ${p.score}, liq $${Math.round(p.liquidityUsd || 0)}`);
    lines.push(`   ${p.geckoTerminalUrl}`);
  }
  if (!picks.length) lines.push('No PASS picks this run — full brief in the repo.');
  lines.push('', 'Full brief: briefs/latest.md');
  const text = lines.join('\n').slice(0, 4000);
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: config.telegramChatId, text }),
        signal: AbortSignal.timeout(20000),
      },
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.ok === false) {
      return { sent: false, reason: `telegram HTTP ${res.status}: ${body.description || ''}` };
    }
    return { sent: true, messageId: body.result?.message_id };
  } catch (e) {
    return { sent: false, reason: String(e.message || e) };
  }
}
