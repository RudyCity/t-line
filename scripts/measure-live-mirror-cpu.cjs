#!/usr/bin/env node
/**
 * scripts/measure-live-mirror-cpu.cjs
 *
 * Measures the CPU cost of the WebView2 processes that decode the assistant
 * panel's live browser mirror, so the refresh interval can be judged on numbers
 * instead of guesses. Read-only: it samples existing processes and never starts,
 * stops or reconfigures the app, the backend or the browser.
 *
 * Usage:
 *   node scripts/measure-live-mirror-cpu.cjs
 *   node scripts/measure-live-mirror-cpu.cjs --seconds 60 --interval 2
 *   node scripts/measure-live-mirror-cpu.cjs --process msedgewebview2
 *
 * Suggested procedure (needs the installed desktop app):
 *   1. open a browser tab and connect an agent, open the assistant panel;
 *   2. run this script with Mirror mode ON, note the total CPU%;
 *   3. collapse the card (or stop the browser) and run it again;
 *   4. compare, and repeat with `--interval` changed in the card footer.
 *
 * Exit codes: 0 = measured or skipped (no matching process), 1 = sampling failed,
 * 2 = invalid arguments.
 */

'use strict';

const { execFileSync } = require('node:child_process');

const DEFAULT_PROCESS = 'msedgewebview2';
const DEFAULT_SECONDS = 30;
const DEFAULT_INTERVAL = 2;
const SAMPLE_COMMAND = (name) =>
  `Get-Process -Name ${name} -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id),$($_.CPU)" }`;

function parseArgs(argv) {
  const options = { process: DEFAULT_PROCESS, seconds: DEFAULT_SECONDS, interval: DEFAULT_INTERVAL, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg === '--process') { options.process = argv[index + 1]; index += 1; continue; }
    if (arg === '--seconds') { options.seconds = Number(argv[index + 1]); index += 1; continue; }
    if (arg === '--interval') { options.interval = Number(argv[index + 1]); index += 1; continue; }
    return { error: `Unknown argument: ${arg}` };
  }
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(options.process || '')) return { error: 'Invalid --process name.' };
  if (!Number.isFinite(options.seconds) || options.seconds < 4 || options.seconds > 3600) {
    return { error: '--seconds must be between 4 and 3600.' };
  }
  if (!Number.isFinite(options.interval) || options.interval < 1 || options.interval > 60) {
    return { error: '--interval must be between 1 and 60.' };
  }
  return { options };
}

function sample(processName) {
  const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SAMPLE_COMMAND(processName)], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000,
  });
  const rows = new Map();
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [pidText, cpuText] = trimmed.split(',');
    const pid = Number(pidText);
    const cpuSeconds = Number(cpuText);
    if (!Number.isSafeInteger(pid) || pid <= 0 || !Number.isFinite(cpuSeconds)) continue;
    rows.set(pid, cpuSeconds);
  }
  return rows;
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error) {
    console.error(`[mirror-cpu] ${parsed.error}`);
    console.error('[mirror-cpu] usage: node scripts/measure-live-mirror-cpu.cjs [--process name] [--seconds n] [--interval n]');
    process.exit(2);
  }
  const { process: processName, seconds, interval } = parsed.options;
  if (parsed.options.help) {
    console.log('Samples CPU% of the desktop WebView processes over time. See the file header for the procedure.');
    process.exit(0);
  }
  if (process.platform !== 'win32') {
    console.log('[mirror-cpu] SKIPPED: Windows PowerShell process sampling only.');
    process.exit(0);
  }

  console.log(`[mirror-cpu] process=${processName} seconds=${seconds} interval=${interval}s`);
  const samples = [];
  const startedAt = Date.now();
  while (Date.now() - startedAt < seconds * 1000) {
    const at = Date.now();
    let snapshot;
    try {
      snapshot = sample(processName);
    } catch (cause) {
      console.error(`[mirror-cpu] sampling failed: ${cause instanceof Error ? cause.message : String(cause)}`);
      process.exit(1);
    }
    samples.push({ at, snapshot });
    if (samples.length === 1 && snapshot.size === 0) {
      console.log(`[mirror-cpu] SKIPPED: no "${processName}" process is running.`);
      process.exit(0);
    }
    await sleep(interval * 1000);
  }
  if (samples.length < 2) {
    console.log('[mirror-cpu] SKIPPED: not enough samples.');
    process.exit(0);
  }

  const perPid = new Map();
  for (let index = 1; index < samples.length; index += 1) {
    const previous = samples[index - 1];
    const current = samples[index];
    const wallSeconds = (current.at - previous.at) / 1000;
    if (wallSeconds <= 0) continue;
    for (const [pid, cpuSeconds] of current.snapshot) {
      const before = previous.snapshot.get(pid);
      if (before === undefined) continue;
      const delta = cpuSeconds - before;
      if (delta < 0) continue;
      const bucket = perPid.get(pid) ?? { cpuSeconds: 0, wallSeconds: 0 };
      bucket.cpuSeconds += delta;
      bucket.wallSeconds += wallSeconds;
      perPid.set(pid, bucket);
    }
  }

  if (perPid.size === 0) {
    console.log('[mirror-cpu] SKIPPED: process set changed between samples.');
    process.exit(0);
  }

  const rows = [...perPid.entries()]
    .map(([pid, bucket]) => ({
      pid,
      cpuSeconds: bucket.cpuSeconds,
      percent: (bucket.cpuSeconds / Math.max(bucket.wallSeconds, 0.001)) * 100,
    }))
    .sort((left, right) => right.percent - left.percent);

  console.log('\n  pid      cpu(s)     cpu%');
  console.log('  -------  ---------  --------');
  let hiddenIdle = 0;
  for (const row of rows) {
    if (row.cpuSeconds < 0.005) {
      hiddenIdle += 1;
      continue;
    }
    console.log(`  ${String(row.pid).padEnd(7)}  ${row.cpuSeconds.toFixed(2).padStart(9)}  ${row.percent.toFixed(2).padStart(8)}`);
  }
  if (hiddenIdle > 0) console.log(`  (${hiddenIdle} idle pid${hiddenIdle === 1 ? '' : 's'} hidden)`);
  const totalSeconds = rows.reduce((sum, row) => sum + row.cpuSeconds, 0);
  const totalPercent = rows.reduce((sum, row) => sum + row.percent, 0);
  console.log('  -------  ---------  --------');
  console.log(`  total    ${totalSeconds.toFixed(2).padStart(9)}  ${totalPercent.toFixed(2).padStart(8)}`);
  console.log(`\n[mirror-cpu] samples=${samples.length} window=${((samples.at(-1).at - samples[0].at) / 1000).toFixed(1)}s`);
  console.log('[mirror-cpu] cpu% is per-sample wall time; a multi-threaded process can exceed 100%.');
  process.exit(0);
}

main().catch((cause) => {
  console.error(`[mirror-cpu] failed: ${cause instanceof Error ? cause.stack || cause.message : String(cause)}`);
  process.exit(1);
});
