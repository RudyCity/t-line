/**
 * The renderer's IANA time zone, as it travels over the WebSocket query string.
 *
 * Core renders its per-step `time-context` block in this zone, so the socket
 * handshake is where the zone must first appear: it lets `/api/init` store it
 * before the user has sent anything. Untrusted input is narrowed here, and
 * Core validates it again, so a malformed value can only ever mean "no zone".
 */

const MAX_LENGTH = 64;

export function resolveBrowserTimeZoneQuery(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const candidate = value.trim();
  if (!candidate || candidate.length > MAX_LENGTH) return undefined;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return undefined;
  }
}
