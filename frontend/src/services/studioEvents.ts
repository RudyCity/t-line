/**
 * Desktop subscriber for the canonical Core Studio event stream
 * (`/api/motion/events`, proxied as `/api/superagent/studio/events`).
 *
 * The stream carries `project.*` and `job.*` events for one workspace. It is the
 * authoritative signal that the project changed outside this Studio tab; the UI
 * reconciles by inspecting the latest revision instead of trusting a payload.
 */

import { studioEventsRequest } from './studioApi';

export interface CoreStudioEvent {
  type: string;
  workspace?: string;
  projectId?: string;
  jobId?: string;
  revision?: number;
  progress?: number;
  artifactUrl?: string;
  error?: string;
  timestamp?: string;
}

export type StudioEventConnection = 'connected' | 'unavailable';

const MAX_FRAME_CHARS = 65536;
const MAX_RETRY_MS = 10_000;
const BASE_RETRY_MS = 2_000;

function isCoreStudioEvent(value: unknown): value is CoreStudioEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Record<string, unknown>;
  if (typeof event.type !== 'string' || event.type.length > 64) return false;
  for (const field of ['workspace', 'projectId', 'jobId', 'artifactUrl', 'error', 'timestamp'] as const) {
    if (event[field] !== undefined && (typeof event[field] !== 'string' || String(event[field]).length > 4096)) return false;
  }
  for (const field of ['revision', 'progress'] as const) {
    if (event[field] !== undefined && !Number.isFinite(event[field])) return false;
  }
  return true;
}

function parseFrame(frame: string): CoreStudioEvent | null {
  const eventLine = frame.split('\n').find(line => line.startsWith('event: '));
  if (eventLine && eventLine.slice(7).trim() !== 'motion.event') return null;
  const dataLine = frame.split('\n').find(line => line.startsWith('data: '));
  if (!dataLine) return null;
  try {
    const parsed: unknown = JSON.parse(dataLine.slice(6));
    return isCoreStudioEvent(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function retryDelay(attempt: number, signal: AbortSignal): Promise<void> {
  const delay = Math.min(MAX_RETRY_MS, BASE_RETRY_MS * attempt);
  return new Promise(resolve => {
    const timer = setTimeout(finish, delay);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    signal.addEventListener('abort', finish, { once: true });
  });
}

async function consumeStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: CoreStudioEvent) => void,
  signal: AbortSignal
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > MAX_FRAME_CHARS) throw new Error('Oversized Studio event frame');
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const event = parseFrame(frame);
        if (event) onEvent(event);
        boundary = buffer.indexOf('\n\n');
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

/**
 * Keeps one authenticated SSE subscription alive until the signal aborts.
 * Reconnects with bounded backoff and reports connection state so the caller can
 * inspect the latest revision for catch-up after a gap.
 */
export async function streamCoreStudioEvents(
  workspace: string,
  onEvent: (event: CoreStudioEvent) => void,
  signal: AbortSignal,
  onConnection?: (state: StudioEventConnection) => void
): Promise<void> {
  let attempt = 0;
  while (!signal.aborted) {
    try {
      const request = studioEventsRequest(workspace);
      const response = await fetch(request.url, {
        headers: request.headers,
        signal,
        cache: 'no-store',
      });
      if (!response.ok || !response.body) throw new Error('Studio event stream unavailable: HTTP ' + response.status);
      if (!String(response.headers.get('content-type') || '').includes('text/event-stream')) {
        throw new Error('Studio event stream rejected the response');
      }
      attempt = 0;
      onConnection?.('connected');
      await consumeStream(response.body, onEvent, signal);
      if (signal.aborted) return;
      onConnection?.('unavailable');
    } catch {
      if (signal.aborted) return;
      onConnection?.('unavailable');
    }
    attempt += 1;
    await retryDelay(attempt, signal);
  }
}
