/**
 * Debug diagnostics stay out of the default backend log.
 *
 * Verbose lines in this backend already carry a `[scope][debug]` prefix, but
 * they were written unconditionally, so a long-lived desktop instance added a
 * line for every WebSocket connect. `TLINE_DEBUG=1` (or `true`) opts them in;
 * the value is read per call so tests and supervisors can toggle it without a
 * second logging module.
 */

export function isDebugLoggingEnabled(): boolean {
  const raw = process.env.TLINE_DEBUG;
  if (!raw) return false;
  const value = raw.trim().toLowerCase();
  return value === '1' || value === 'true';
}

export function debugLog(scope: string, message: string): void {
  if (!isDebugLoggingEnabled()) return;
  console.log(`[${scope}][debug] ${message}`);
}
