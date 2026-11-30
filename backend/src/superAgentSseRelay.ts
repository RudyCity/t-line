/**
 * Relay of a single Core `/api/events` subscription for one T-Line WebSocket.
 *
 * The relay owns the whole subscription lifecycle so the transport policy is
 * testable against a local fake Core instead of only through the bridge:
 *
 * - exactly one live/nascent subscription per WebSocket (see
 *   `sseSubscriptionGate`), because two overlapping streams relay every frame
 *   twice and the console renders duplicated thinking/text;
 * - frames from a superseded response are dropped before they reach the client;
 * - a connect attempt that never settles is abandoned after the stall budget;
 * - frames buffered while a stream is down are replayed once per reconnect,
 *   keeping the authoritative Core event id so the client can discard a frame
 *   it already rendered instead of guessing from the text.
 *
 * Retry backoff, lifecycle bookkeeping and reconnect notices stay in the
 * caller (`superAgentBridge`), which injects them as callbacks.
 */

import http from 'http';
import { SseStreamParser } from './superAgentSseParser';
import {
  SSE_CONNECT_STALL_MS,
  canStartSseSubscription,
  isCurrentSseRequest,
  resolveSseSubscriptionState,
  type SseSubscriptionState,
} from './sseSubscriptionGate';

export interface CoreSseResponseInfo {
  statusCode: number;
  body: string;
}

export interface CoreSseRelayOptions {
  port: number;
  host?: string;
  /** Builds the `/api/events` path for one connection attempt. */
  buildPath: () => string;
  headers: () => http.OutgoingHttpHeaders;
  /** Delivers one SSE data payload to the client (live frames and replay). */
  onPayload: (payload: string, coreEventId?: string) => void;
  /** Authoritative Core event id carried by a frame. */
  onEventId?: (id: string) => void;
  /** A verified HTTP 200 stream is subscribed. */
  onConnected?: (statusCode: number) => void;
  /** Non-200 response after its bounded body was read; return true to retry. */
  onResponseRejected?: (info: CoreSseResponseInfo) => boolean;
  /** The upstream closed the stream. */
  onEnded?: () => void;
  /** The active request failed at the transport level. */
  onError?: () => void;
  /** A connect attempt exceeded the stall budget. */
  onStalled?: () => void;
  /** Caller-owned backoff scheduler. */
  scheduleRetry?: () => void;
  stallMs?: number;
  bufferLimit?: number;
  bufferMaxBytes?: number;
  logResponse?: boolean;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

const DEFAULT_BUFFER_LIMIT = 200;
const DEFAULT_BUFFER_MAX_BYTES = 5 * 1024 * 1024;
const MAX_REJECTED_BODY_BYTES = 4096;

export class CoreSseRelay {
  private readonly host: string;
  private readonly stallMs: number;
  private readonly bufferLimit: number;
  private readonly bufferMaxBytes: number;
  private readonly setTimer: (run: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  private activeRequest: http.ClientRequest | null = null;
  private readonly requests = new Set<http.ClientRequest>();
  private stallTimer: unknown = null;
  private connecting = false;
  private connected = false;
  private connectingSince = 0;
  private disposed = false;

  private buffer: Array<{ id: number; payload: string; coreEventId?: string }> = [];
  private bufferBytes = 0;
  private counter = 0;
  private lastEventId = 0;
  private replayCursor = 0;
  private suppressBufferWrite = false;

  constructor(private readonly options: CoreSseRelayOptions) {
    this.host = options.host ?? '127.0.0.1';
    this.stallMs = options.stallMs ?? SSE_CONNECT_STALL_MS;
    this.bufferLimit = options.bufferLimit ?? DEFAULT_BUFFER_LIMIT;
    this.bufferMaxBytes = options.bufferMaxBytes ?? DEFAULT_BUFFER_MAX_BYTES;
    this.setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as NodeJS.Timeout));
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public getState(): SseSubscriptionState {
    return resolveSseSubscriptionState(
      { connected: this.connected, connecting: this.connecting, connectingSince: this.connectingSince },
      Date.now(),
      this.stallMs
    );
  }

  /** Opens the subscription unless one is already connecting or live. */
  public connect(): void {
    if (this.disposed) return;
    if (!canStartSseSubscription(this.getState())) return;

    this.connecting = true;
    this.connectingSince = Date.now();
    this.connected = false;
    this.armStallTimer();
    this.dropActiveRequest();

    const replayEventId = this.replayCursor;
    let request: http.ClientRequest;
    request = http.request(
      {
        hostname: this.host,
        port: this.options.port,
        path: this.options.buildPath(),
        method: 'GET',
        headers: this.options.headers(),
        // An SSE stream is long-lived: reuse is never useful and a pooled
        // socket from a previous stream can surface as a spurious error.
        agent: false,
      },
      (res) => this.handleResponse(request, res, replayEventId)
    );
    this.activeRequest = request;
    this.requests.add(request);
    request.on('close', () => {
      this.requests.delete(request);
      if (this.activeRequest === request) this.activeRequest = null;
    });
    request.on('error', () => {
      if (!isCurrentSseRequest(this.activeRequest, request) || this.disposed) return;
      this.finishAttempt();
      this.options.onError?.();
    });
    request.end();
  }

  /** Destroys every outstanding request and stops all further delivery. */
  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.connected = false;
    this.connecting = false;
    this.clearStallTimer();
    for (const request of this.requests) {
      try { request.destroy(); } catch { /* already closed */ }
    }
    this.requests.clear();
    this.activeRequest = null;
    this.buffer = [];
    this.bufferBytes = 0;
  }

  private handleResponse(
    request: http.ClientRequest,
    res: http.IncomingMessage,
    replayEventId: number
  ): void {
    if (res.statusCode !== 200) {
      // A 503/dead-session response is never a successful subscription.
      this.connecting = false;
      let errorBody = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        errorBody += chunk;
        if (errorBody.length > MAX_REJECTED_BODY_BYTES) res.destroy();
      });
      res.once('end', () => {
        if (this.disposed) return;
        const shouldRetry = this.options.onResponseRejected?.({
          statusCode: res.statusCode || 0,
          body: errorBody,
        }) === true;
        if (shouldRetry) this.options.scheduleRetry?.();
      });
      return;
    }

    this.connected = true;
    this.connecting = false;
    this.clearStallTimer();
    this.options.onConnected?.(200);

    // SSE is latency sensitive; waiting for Nagle delays each frame.
    try { (res.socket as any)?.setNoDelay(true); } catch { /* socket already gone */ }

    res.setEncoding('utf8');
    const parser = new SseStreamParser((msg) => {
      // A superseded response must never relay another frame; overlapping
      // streams would duplicate every thinking/text chunk in the console.
      if (!isCurrentSseRequest(this.activeRequest, request) || this.disposed) return;
      if (msg.id) this.options.onEventId?.(msg.id);
      const dataStr = msg.data.trim();
      if (!dataStr || dataStr === '[DONE]') return;

      this.options.onPayload(dataStr, msg.id);
      if (!this.suppressBufferWrite) this.remember(dataStr, msg.id);
      if (this.options.logResponse) this.logStreamEvent(dataStr);
    });

    this.replayBufferedFrames(replayEventId);

    res.on('data', (chunk) => parser.feed(String(chunk)));
    res.on('end', () => {
      if (!isCurrentSseRequest(this.activeRequest, request)) return;
      this.finishAttempt();
      // Capture the replay cursor so the next connection can replay gaps.
      this.replayCursor = this.lastEventId;
      this.suppressBufferWrite = true;
      this.options.onEnded?.();
    });
  }

  private finishAttempt(): void {
    this.connected = false;
    this.connecting = false;
    this.clearStallTimer();
  }

  private remember(payload: string, coreEventId?: string): void {
    this.counter += 1;
    this.lastEventId = this.counter;
    this.buffer.push({ id: this.counter, payload, ...(coreEventId ? { coreEventId } : {}) });
    this.bufferBytes += Buffer.byteLength(payload, 'utf8');
    if (this.buffer.length <= this.bufferLimit && this.bufferBytes <= this.bufferMaxBytes) return;
    const dropCount = Math.max(1, Math.floor(this.buffer.length * 0.1));
    for (const dropped of this.buffer.splice(0, dropCount)) {
      this.bufferBytes -= Buffer.byteLength(dropped.payload, 'utf8');
    }
  }

  private replayBufferedFrames(replayEventId: number): void {
    this.suppressBufferWrite = false;
    if (replayEventId > 0 && replayEventId < this.lastEventId) {
      for (const buffered of this.buffer.filter((entry) => entry.id > replayEventId)) {
        try {
          this.options.onPayload(buffered.payload, buffered.coreEventId);
        } catch { /* client closed mid-replay */ }
      }
    }
    this.replayCursor = this.lastEventId;
  }

  private armStallTimer(): void {
    this.clearStallTimer();
    this.stallTimer = this.setTimer(() => {
      this.stallTimer = null;
      if (this.disposed || this.getState() !== 'stalled') return;
      // Abandon the attempt so the caller's backoff can retry instead of
      // latching the channel closed forever.
      this.connecting = false;
      this.options.onStalled?.();
      this.options.scheduleRetry?.();
    }, this.stallMs);
  }

  private clearStallTimer(): void {
    if (this.stallTimer === null) return;
    this.clearTimer(this.stallTimer);
    this.stallTimer = null;
  }

  private dropActiveRequest(): void {
    if (!this.activeRequest) return;
    const previous = this.activeRequest;
    this.activeRequest = null;
    try { previous.destroy(); } catch { /* already closed */ }
    this.requests.delete(previous);
  }

  private logStreamEvent(dataStr: string): void {
    try {
      const event = JSON.parse(dataStr);
      if (event.type !== 'agent_event' || !event.event) {
        console.log('\n[WS-Agent][Stream Event]', JSON.stringify(event));
        return;
      }
      const sub = event.event;
      if (sub.type === 'text_delta') {
        process.stdout.write(sub.text || sub.delta || sub.content || '');
      } else if (sub.type === 'message') {
        const contentStr = typeof sub.content === 'string' ? sub.content : JSON.stringify(sub.content);
        console.log(`\n[WS-Agent][Stream Message] [${sub.role || 'assistant'}]: ${contentStr}`);
      } else if (sub.type === 'tool_call') {
        console.log(`\n[WS-Agent][Stream ToolCall] ${sub.name || sub.tool}: ${JSON.stringify(sub.input || sub.args || {})}`);
      } else if (sub.type === 'tool_result') {
        console.log(`\n[WS-Agent][Stream ToolResult] ${sub.name || sub.tool}: ${JSON.stringify(sub.result || sub.output || '')}`);
      } else {
        console.log(`\n[WS-Agent][Stream Event] [${sub.type}]`, JSON.stringify(sub));
      }
    } catch { /* non-JSON payload when stream logging is enabled */ }
  }
}
