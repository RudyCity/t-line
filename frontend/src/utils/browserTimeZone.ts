/**
 * The IANA zone this window renders timestamps in.
 *
 * Core's per-step `time-context` block renders "now" in the zone the user
 * actually reads, so both the socket handshake and every prompt carry this
 * value. Guarded because a hardened webview may refuse Intl data: the callers
 * treat `undefined` as "send nothing" and Core falls back to the host zone.
 */
export function getBrowserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}
