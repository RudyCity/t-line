import fs from 'fs';
import os from 'os';
import path from 'path';
import { rotateAllKnownLogs } from './logRotation';

const SUPERAGENT_LOG_FILE = path.join(os.homedir(), '.tline-superagent.log');

// Bound on-disk log size at module init. Without this, the per-process log
// files in the user's home directory can grow to hundreds of MB over weeks
// of use. See backend/src/logRotation.ts for the rotation strategy.
rotateAllKnownLogs();

/** Append a diagnostic line to the dedicated SuperAgent log file. */
export function logToSuperAgentFile(message: string) {
  const timestamp = new Date().toISOString();
  const logLine = `[${timestamp}] ${message}\n`;
  try {
    // Rotate log file if it exceeds 5MB
    if (fs.existsSync(SUPERAGENT_LOG_FILE) && fs.statSync(SUPERAGENT_LOG_FILE).size > 5 * 1024 * 1024) {
      fs.writeFileSync(SUPERAGENT_LOG_FILE, `[${timestamp}] [INFO] Log file rotated (exceeded 5MB limit)\n`);
    }
    fs.appendFile(SUPERAGENT_LOG_FILE, logLine, () => {});
  } catch (err) {
    // Ignore logging errors
  }
}

/** One-line console + file trace for a SuperAgent event (payload clipped). */
export function logSuperAgentEvent(type: string, data: any) {
  const ts = new Date().toISOString();
  const msg = `[SA:${type}] ${JSON.stringify(data).slice(0, 500)}`;
  console.log(`[SA:${type}] ${ts}`, JSON.stringify(data).slice(0, 500));
  logToSuperAgentFile(msg);
}

// Log once on load
console.log(`[system] SuperAgent process logger initialized. Writing to: ${SUPERAGENT_LOG_FILE}`);
logToSuperAgentFile(`Logger initialized. Log file path: ${SUPERAGENT_LOG_FILE}`);
