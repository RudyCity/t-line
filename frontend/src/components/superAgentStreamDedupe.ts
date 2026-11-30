/**
 * Idempotent helpers that keep the SuperAgent console free of duplicated
 * thinking/answer content.
 *
 * Reasoning and answer text reach the console through several relay paths
 * (live SSE frames, bounded replay after a reconnect, persisted history
 * reloads). Duplicate *frames* are now dropped by identity — the Core event id
 * carried in `coreEventId` (`coreEventIdDedupe`) — so the merge below only has
 * to distinguish a cumulative snapshot from an incremental delta. The text
 * heuristics stay for frames that arrive without an id (ACP engine output,
 * lifecycle notices, older bridges), where identity is unavailable.
 */

/** Minimal structural shape shared by console messages and timeline entries. */
export interface StreamLikeMessage {
  role: string;
  text?: string;
}

export interface MergeStreamOptions {
  /**
   * The frame carries an authoritative Core event id and duplicate ids were
   * already dropped. Text-level replay guessing must then stay inert: a chunk
   * repeating the tail of the accumulated text is new content, not a replay.
   */
  authoritativeFrame?: boolean;
}

const normalizeText = (text: string): string => text.replace(/\s+/g, ' ').trim();

/**
 * Trailing-replay detection only applies to chunks this long. Shorter chunks are
 * ordinary words/punctuation that a model may legitimately repeat back to back
 * ("ha" + "ha", "1" + "1"), so dropping them would corrupt real output.
 */
const MIN_TAIL_REPLAY_LENGTH = 8;

/**
 * A frame repeating the entire accumulated text verbatim only counts as a
 * replay once it is long enough that incremental streaming could not have
 * produced it as new content.
 */
const MIN_IDENTICAL_REPLAY_LENGTH = 24;

/**
 * Merges one incoming stream chunk into the text accumulated so far.
 *
 * Handles the deliveries a relay can produce for the same content: a replayed
 * identical frame, a cumulative snapshot (whole text so far), and a trailing
 * replay of the last chunk. Genuinely new text is still appended in order.
 *
 * With `authoritativeFrame` the trailing-replay guess is disabled: an id-carrying
 * frame is a distinct event, so repeating a run of words is real text. The
 * identical/snapshot rules stay, because a cumulative `message` frame may
 * rewrite the same text without adding anything.
 */
export function mergeStreamChunk(
  accumulated: string,
  chunk: string,
  options?: MergeStreamOptions
): string {
  const previous = accumulated ?? '';
  const incoming = chunk ?? '';
  if (!incoming) return previous;
  if (!previous) return incoming;
  if (incoming === previous && incoming.length >= MIN_IDENTICAL_REPLAY_LENGTH) return previous;
  if (incoming.startsWith(previous) && incoming.length > previous.length) return incoming;
  if (!options?.authoritativeFrame &&
      incoming.length >= MIN_TAIL_REPLAY_LENGTH && previous.endsWith(incoming)) return previous;
  return previous + incoming;
}

/**
 * Drops thinking blocks that duplicate content the console already shows.
 *
 * - Consecutive thought messages holding the same (or a cumulative) text are
 *   collapsed into a single block.
 * - A thinking block whose full text is repeated verbatim as the assistant
 *   reply keeps only the reply, so the same paragraph is not rendered twice.
 */
export function dedupeRedundantThoughts<T extends StreamLikeMessage>(messages: T[]): T[] {
  const result: T[] = [];

  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message || message.role !== 'thought') {
      result.push(message);
      continue;
    }

    const text = normalizeText(message.text || '');
    if (!text) {
      result.push(message);
      continue;
    }

    const previous = result[result.length - 1];
    if (previous && previous.role === 'thought') {
      const previousText = normalizeText(previous.text || '');
      if (previousText && text.startsWith(previousText)) {
        result[result.length - 1] = message;
        continue;
      }
      if (previousText === text || previousText.endsWith(text)) continue;
    }

    let nextReply: T | undefined;
    for (let cursor = index + 1; cursor < messages.length; cursor += 1) {
      const candidate = messages[cursor];
      if (!candidate) continue;
      if (candidate.role === 'thought') break;
      if (candidate.role === 'assistant') {
        nextReply = candidate;
        break;
      }
    }
    if (nextReply && normalizeText(nextReply.text || '') === text) continue;

    result.push(message);
  }

  return result;
}
