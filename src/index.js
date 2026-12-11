#!/usr/bin/env node
// Longtail Scout CLI.
//   node src/index.js scan [--limit N] [--json]   full autonomous scan
//   node src/index.js brief                        re-render latest brief
//   node src/index.js status                       show mode + last run
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { config, keyMode } from './config.js';
import { runScan } from './scout.js';
import { loadState, saveState, mergeResults } from './state.js';
import { writeBriefs, renderMarkdown } from './brief.js';
import { sendBrief } from './telegram.js';

const args = process.argv.slice(2);
const cmd = args[0] || 'scan';
const has = (f) => args.includes(f);
const optVal = (f, d) => {
  const i = args.indexOf(f);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};

function usage() {
  console.log(`Longtail Scout — autonomous new-pool scout for Solana
Usage:
  node src/index.js scan [--limit N] [--json]   discover, screen, deep-check, brief
  node src/index.js brief                       re-render brief from latest scan
  node src/index.js status                      show mode and last run
Env (see .env.example): COINGECKO_API_KEY (optional), TELEGRAM_BOT_TOKEN,
TELEGRAM_CHAT_ID (optional), SOLANA_RPC_URLS, SCOUT_MAX_DEEP_CHECKS.`);
}

async function doScan() {
  const limit = Number(optVal('--limit', config.maxDeepChecks)) || config.maxDeepChecks;
  const scan = await runScan({ limit });
  const state = loadState();
  const annotated = mergeResults(state, scan.results, {
    mode: scan.mode,
    summary: scan.summary,
    discoverErrors: scan.discoverErrors,
  });
  saveState(state);
  const out = writeBriefs(scan, annotated);
  const tg = await sendBrief(scan, annotated);
  if (has('--json')) {
    console.log(JSON.stringify({ ...scan, results: annotated }, null, 2));
  } else {
    console.log(`\n== brief written: ${out.mdPath}`);
    console.log(`   html report: ${out.html}`);
    console.log(
      tg.sent ? `   telegram: sent (message ${tg.messageId})` : `   telegram: skipped (${tg.reason})`,
    );
    console.log(`   summary: ${scan.summary.pass} PASS · ${scan.summary.watch} WATCH · ${scan.summary.risky} RISKY`);
  }
  return scan;
}

function doBrief() {
  const latest = join(config.root, 'briefs', 'latest.json');
  if (!existsSync(latest)) {
    console.error('no scan yet — run `node src/index.js scan` first');
    process.exit(1);
  }
  const scan = JSON.parse(readFileSync(latest, 'utf8'));
  console.log(renderMarkdown(scan, scan.results));
}

function doStatus() {
  console.log(`mode: ${keyMode()} (CoinGecko ${keyMode() === 'analyst' ? 'Analyst key set' : 'public API, no key'})`);
  const latest = join(config.root, 'briefs', 'latest.json');
  if (!existsSync(latest)) {
    console.log('no scan yet');
    return;
  }
  const scan = JSON.parse(readFileSync(latest, 'utf8'));
  console.log(`last scan: ${scan.generatedAt}`);
  console.log(`discovered ${scan.discoveredCount}, checked ${scan.checkedCount}`);
  console.log(`summary: ${scan.summary.pass} PASS · ${scan.summary.watch} WATCH · ${scan.summary.risky} RISKY`);
}

if (cmd === '--help' || cmd === '-h' || cmd === 'help') usage();
else if (cmd === 'scan') await doScan();
else if (cmd === 'brief') doBrief();
else if (cmd === 'status') doStatus();
else {
  console.error(`unknown command: ${cmd}`);
  usage();
  process.exit(1);
}
