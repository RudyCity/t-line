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
 *
 * The same merge also interprets the terminal overlay protocol the Core uses
 * for provider retries: `\r` countdown ticks rewrite the seconds they follow,
 * and only one `[SYS] ... Retrying in Xs` line may remain. Without that, every
 * tick of a 429 backoff appended a new line to the answer bubble.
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

/** One line of transient provider-retry status: banner, countdown tick or its residue. */
const RETRY_STATUS_LINE =
  /^[ \t]*(?:\[SYS\][ \t]*(?:Rate limit|Server overloaded|Communication error)\b|\[SYS\][^\n]*Retrying in \d+s\b|Retrying in \d+s\.\.\.)/i;

const RETRY_STATUS_CHUNK =
  /^(?:[\r\n\s]*\[SYS\][^\n]*Retrying in \d+s\b|[\r\n\s]*\[SYS\][ \t]*(?:Rate limit|Server overloaded|Communication error)\b|\r?Retrying in \d+s\.\.\.)/i;

const isRetryStatusLine = (line: string): boolean => RETRY_STATUS_LINE.test(line);

const isRetryStatusChunk = (chunk: string): boolean => RETRY_STATUS_CHUNK.test(chunk);

/** Terminal `\r` semantics: within a line, the text after the last CR wins. */
function resolveCarriageReturns(text: string): string {
  if (!text.includes('\r')) return text;
  return text
    .split('\n')
    .map((line) => {
      const clean = line.endsWith('\r') ? line.slice(0, -1) : line;
      const index = clean.lastIndexOf('\r');
      return index === -1 ? clean : clean.slice(index + 1);
    })
    .join('\n');
}

function mergeTickIntoBanner(banner: string, tick: string): string {
  const label = banner.replace(/\s*Retrying in \d+s\b[\s\S]*$/i, '').trimEnd();
  return label ? `${label} ${tick.trim()}` : tick.trim();
}

/** Locates the trailing block of retry-status lines, tolerating blank separators. */
function findTrailingStatusBlock(lines: string[]): { start: number; end: number } | null {
  let end = lines.length - 1;
  while (end >= 0 && lines[end].trim() === '') end -= 1;
  if (end < 0 || !isRetryStatusLine(lines[end])) return null;

  let start = end;
  let index = end - 1;
  while (index >= 0) {
    if (isRetryStatusLine(lines[index])) {
      start = index;
      index -= 1;
      continue;
    }
    if (lines[index].trim() === '') {
      let probe = index;
      while (probe >= 0 && lines[probe].trim() === '') probe -= 1;
      if (probe >= 0 && isRetryStatusLine(lines[probe])) {
        start = probe;
        index = probe - 1;
        continue;
      }
    }
    break;
  }
  return { start, end };
}

/** Drops trailing blank lines so a collapsed status replaces the whole block. */
function trimTrailingBlankLines(lines: string[]): string[] {
  const kept = [...lines];
  while (kept.length > 0 && kept[kept.length - 1].trim() === '') kept.pop();
  return kept;
}

/**
 * Collapses the trailing retry-status block to its newest state: a previous
 * attempt's banner and every countdown tick fold into one line, keeping the
 * label from the banner.
 */
function collapseTrailingRetryStatus(text: string): string {
  const lines = text.split('\n');
  const block = findTrailingStatusBlock(lines);
  if (!block) return text;

  const statusLines = lines.slice(block.start, block.end + 1).filter((line) => line.trim() !== '');
  const newest = statusLines[statusLines.length - 1];
  const banner = statusLines.find((line) => /^[ \t]*\[SYS\]/i.test(line));
  const updated =
    banner && banner !== newest && /^[ \t]*Retrying in \d+s/i.test(newest)
      ? mergeTickIntoBanner(banner, newest)
      : newest.trim();

  if (block.start === 0) return updated;
  return [...trimTrailingBlankLines(lines.slice(0, block.start)), updated].join('\n');
}

/** Removes a trailing retry-status block, keeping the answer separated by a newline. */
function stripTrailingRetryStatus(text: string): string {
  const lines = text.split('\n');
  const block = findTrailingStatusBlock(lines);
  if (!block) return text;

  const kept = trimTrailingBlankLines(lines.slice(0, block.start)).join('\n').trimEnd();
  return kept ? `${kept}\n` : '';
}

/**
 * Applies the terminal overlay rules the Core relies on: a `\r` countdown
 * rewrites the seconds it follows instead of stacking, and only the newest
 * attempt's status line survives.
 */
function normalizeRetryStatus(text: string): string {
  if (!text.includes('\r') && !text.includes('Retrying in') && !text.includes('[SYS]')) return text;
  const withLineBreaks = text.replace(/\r(?=Retrying in \d+s)/gi, '\n');
  return collapseTrailingRetryStatus(resolveCarriageReturns(withLineBreaks));
}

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
  const incoming = chunk ?? '';
  if (!incoming) return accumulated ?? '';

  let previous = accumulated ?? '';
  if (previous && !isRetryStatusChunk(incoming)) {
    previous = stripTrailingRetryStatus(previous);
  }
  if (!previous) return normalizeRetryStatus(incoming);
  if (incoming === previous && incoming.length >= MIN_IDENTICAL_REPLAY_LENGTH) return previous;
  if (incoming.startsWith(previous) && incoming.length > previous.length) return normalizeRetryStatus(incoming);
  if (!options?.authoritativeFrame &&
      incoming.length >= MIN_TAIL_REPLAY_LENGTH && previous.endsWith(incoming)) return previous;
  return normalizeRetryStatus(previous + incoming);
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
