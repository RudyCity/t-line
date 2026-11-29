#!/usr/bin/env bun
/**
 * scripts/check-desktop-soak.cjs
 *
 * Reads the Tauri-owned backend lifecycle log (`backend_exit.log`) and fails when
 * the desktop shell refused an occupied-but-unverified backend port during the
 * recent window. A refusal means the window showed its dead-end error page instead
 * of the app, so it is treated as a regression rather than a warning.
 *
 * Usage:
 *   bun scripts/check-desktop-soak.cjs [--minutes 15] [--log <path>] [--verbose]
 *
 * The log path defaults to the Tauri app-data directory for this platform. When
 * the file does not exist yet (fresh machine, app never launched) the check
 * reports SKIPPED and exits 0.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const APP_ID = 'com.tline.manager';
const DEFAULT_WINDOW_MINUTES = 15;
const REFUSAL_EVENT = 'start_refused';
const ATTACH_EVENT = 'attach';

function parseArgs(argv) {
  const options = { minutes: DEFAULT_WINDOW_MINUTES, logPath: null, verbose: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--minutes' && argv[i + 1]) {
      const minutes = Number(argv[i + 1]);
      if (!Number.isFinite(minutes) || minutes <= 0) {
        throw new Error('--minutes expects a positive number');
      }
      options.minutes = minutes;
      i += 1;
    } else if (arg === '--log' && argv[i + 1]) {
      options.logPath = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === '--verbose') {
      options.verbose = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: bun scripts/check-desktop-soak.cjs [--minutes 15] [--log <path>] [--verbose]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function defaultLogPath() {
  const home = process.env.USERPROFILE || process.env.HOME || os.homedir();
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(appData, APP_ID, 'backend_exit.log');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', APP_ID, 'backend_exit.log');
  }
  const configHome = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(configHome, APP_ID, 'backend_exit.log');
}

function parseEvents(contents) {
  const events = [];
  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/time_ms=(\d+)\s+event=(\S+)/);
    if (match) {
      events.push({ at: Number(match[1]), event: match[2], line });
    }
  }
  return events;
}

function formatLocal(epochMs) {
  return new Date(epochMs).toLocaleString();
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const logPath = options.logPath || defaultLogPath();

  if (!fs.existsSync(logPath)) {
    console.log(`[soak] SKIPPED - lifecycle log not found at ${logPath}`);
    return 0;
  }

  const cutoff = Date.now() - options.minutes * 60 * 1000;
  const events = parseEvents(fs.readFileSync(logPath, 'utf8'));
  const windowed = events.filter((entry) => entry.at >= cutoff);

  const counts = new Map();
  for (const entry of windowed) {
    counts.set(entry.event, (counts.get(entry.event) || 0) + 1);
  }

  const refusals = windowed.filter((entry) => entry.event === REFUSAL_EVENT);
  const attaches = counts.get(ATTACH_EVENT) || 0;

  console.log(
    `[soak] window=${options.minutes}m log=${logPath} events=${windowed.length} attach=${attaches} start_refused=${refusals.length}`,
  );

  if (options.verbose) {
    for (const [event, count] of [...counts.entries()].sort()) {
      console.log(`[soak]   ${event}=${count}`);
    }
    for (const entry of windowed) {
      console.log(`[soak]   ${formatLocal(entry.at)} ${entry.event}`);
    }
  }

  if (refusals.length > 0) {
    console.error(`[soak] FAIL - ${refusals.length} unverified-port refusal(s) in the last ${options.minutes}m:`);
    for (const entry of refusals) {
      console.error(`[soak]   ${formatLocal(entry.at)} ${entry.line}`);
    }
    console.error('[soak] A refusal means the desktop showed its error page instead of attaching.');
    return 1;
  }

  if (windowed.length === 0) {
    console.log('[soak] PASS - no desktop backend lifecycle events in the window');
    return 0;
  }

  console.log('[soak] PASS - no unverified-port refusals in the window');
  return 0;
}

try {
  process.exit(main());
} catch (error) {
  console.error(`[soak] ERROR - ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
