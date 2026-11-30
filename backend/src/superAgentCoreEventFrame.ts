/**
 * Adds the authoritative Core event id to an SSE data payload on its way to the
 * browser.
 *
 * Core stamps every journaled `/api/events` frame with an `id:` field, and the
 * relay already keeps that id for its reconnect cursor. The id was previously
 * dropped at the WebSocket boundary, so the console could only guess whether a
 * frame was a replay by comparing text. Forwarding the id makes duplication
 * decidable: a frame whose id was already delivered on the same connection is a
 * replay, regardless of the text it holds.
 *
 * The field is additive, never a replacement for the payload:
 * - a JSON object payload gains `coreEventId` and keeps every existing field,
 *   so a client that does not know the field parses the frame exactly as before;
 * - payloads without an id, and non-object/non-JSON payloads, are returned
 *   untouched.
 */

/** Name of the additive frame field read by the console. */
export const CORE_EVENT_ID_FIELD = 'coreEventId';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Returns the payload unchanged when no usable id is available, otherwise the
 * same JSON object with the Core event id appended.
 */
export function withCoreEventId(payload: string, coreEventId?: string | number | null): string {
  if (coreEventId === undefined || coreEventId === null) return payload;
  const id = String(coreEventId).trim();
  if (!id) return payload;

  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    // A non-JSON payload carries no fields to extend; keep the wire bytes intact.
    return payload;
  }
  if (!isPlainObject(parsed)) return payload;
  return JSON.stringify({ ...parsed, [CORE_EVENT_ID_FIELD]: id });
}
