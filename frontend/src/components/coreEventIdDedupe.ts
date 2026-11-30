/**
 * Event-id dedupe for Core frames relayed over the bridge WebSocket.
 *
 * Core stamps every journaled `/api/events` frame with an authoritative SSE id.
 * The bridge forwards it as an additive `coreEventId` field, so a frame can be
 * recognised as a replay from its identity alone. Before this, the console had
 * to guess from the text (identical chunk, cumulative prefix, trailing repeat),
 * which can neither prove duplication nor avoid dropping legitimately repeated
 * words in a long paragraph.
 *
 * Frames without an id — lifecycle notices, ACP engine output, or an older
 * bridge — are always accepted; `superAgentStreamDedupe` keeps its text
 * heuristics as the fallback for exactly those frames.
 */

/** Additive frame field written by the backend relay. */
export const CORE_EVENT_ID_FIELD = 'coreEventId';

/** How many ids one connection remembers before forgetting the oldest. */
export const DEFAULT_SEEN_EVENT_ID_LIMIT = 4096;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads the frame id defensively; `undefined` means the frame has no identity. */
export function readCoreEventId(frame: unknown): string | undefined {
  if (!isPlainObject(frame)) return undefined;
  const raw = frame[CORE_EVENT_ID_FIELD];
  if (typeof raw === 'string') {
    const id = raw.trim();
    return id || undefined;
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return undefined;
}

/**
 * Per-connection memory of delivered Core event ids.
 *
 * One instance belongs to one WebSocket: a reconnect (or a session switch)
 * starts with an empty memory, because Core replays the journal from an
 * exclusive cursor and the new connection must be able to render it.
 */
export class CoreEventIdDedupe {
  private readonly seen = new Set<string>();
  private readonly order: string[] = [];
  private readonly limit: number;

  constructor(limit: number = DEFAULT_SEEN_EVENT_ID_LIMIT) {
    this.limit = Math.max(1, Math.floor(limit));
  }

  /** Number of ids currently remembered; exposed for tests and diagnostics. */
  get size(): number {
    return this.seen.size;
  }

  /** Starts a fresh connection with no remembered ids. */
  reset(): void {
    this.seen.clear();
    this.order.length = 0;
  }

  /**
   * Returns `true` when this frame must still be processed.
   *
   * A repeated id is a replay and must be dropped before any side effect
   * (message append, permission prompt, turn status) runs again.
   */
  accept(frame: unknown): boolean {
    const id = readCoreEventId(frame);
    if (!id) return true;
    if (this.seen.has(id)) return false;

    this.seen.add(id);
    this.order.push(id);
    while (this.order.length > this.limit) {
      const oldest = this.order.shift();
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    return true;
  }
}
