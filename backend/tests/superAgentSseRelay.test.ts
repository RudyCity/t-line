import { afterEach, describe, expect, it } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import { CoreSseRelay, type CoreSseResponseInfo } from '../src/superAgentSseRelay';

interface FakeCore {
  port: number;
  requestCount: () => number;
  close: () => Promise<void>;
}

type FakeCoreHandler = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  requestIndex: number
) => void;

async function startFakeCore(handler: FakeCoreHandler): Promise<FakeCore> {
  let requests = 0;
  const sockets = new Set<import('net').Socket>();
  const server = http.createServer((req, res) => {
    requests += 1;
    handler(req, res, requests);
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    requestCount: () => requests,
    close: () => new Promise<void>((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
    }),
  };
}

function writeFrame(res: http.ServerResponse, id: number, payload: string): void {
  res.write(`id: ${id}\ndata: ${payload}\n\n`);
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('waitFor timed out');
}

const settle = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop();
    if (cleanup) await cleanup();
  }
});

function trackRelay(relay: CoreSseRelay): CoreSseRelay {
  cleanups.push(() => relay.dispose());
  return relay;
}

function trackCore(core: FakeCore): FakeCore {
  cleanups.push(() => core.close());
  return core;
}

describe('CoreSseRelay against a fake Core SSE endpoint', () => {
  it('opens exactly one subscription for concurrent connect calls and relays each frame once', async () => {
    const payloads: string[] = [];
    const core = trackCore(await startFakeCore((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      writeFrame(res, 1, '{"n":1}');
      writeFrame(res, 2, '{"n":2}');
      writeFrame(res, 3, '{"n":3}');
    }));
    const relay = trackRelay(new CoreSseRelay({
      port: core.port,
      buildPath: () => '/api/events',
      headers: () => ({ Accept: 'text/event-stream' }),
      onPayload: (payload) => payloads.push(payload),
    }));

    // Session-init retry, health probe and resume can all race in one tick.
    relay.connect();
    relay.connect();
    relay.connect();

    await waitFor(() => payloads.length >= 3);
    await settle();

    expect(core.requestCount()).toBe(1);
    expect(payloads).toEqual(['{"n":1}', '{"n":2}', '{"n":3}']);
    expect(relay.isConnected()).toBe(true);
  });

  it('reopens after the stream ends and relays the next stream once', async () => {
    const payloads: string[] = [];
    let ended = 0;
    const core = trackCore(await startFakeCore((_req, res, index) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (index === 1) {
        writeFrame(res, 1, '{"n":1}');
        writeFrame(res, 2, '{"n":2}');
        res.end();
        return;
      }
      writeFrame(res, 3, '{"n":3}');
    }));
    const relay = trackRelay(new CoreSseRelay({
      port: core.port,
      buildPath: () => '/api/events',
      headers: () => ({ Accept: 'text/event-stream' }),
      onPayload: (payload) => payloads.push(payload),
      // The bridge owns backoff; it reconnects from this callback.
      onEnded: () => { ended += 1; },
    }));

    relay.connect();
    await waitFor(() => ended === 1);
    expect(payloads).toEqual(['{"n":1}', '{"n":2}']);

    relay.connect();
    await waitFor(() => payloads.length === 3);

    expect(core.requestCount()).toBe(2);
    expect(payloads).toEqual(['{"n":1}', '{"n":2}', '{"n":3}']);
  });

  it('reports a non-200 rejection without relaying payloads and honours the retry decision', async () => {
    const payloads: string[] = [];
    const rejections: CoreSseResponseInfo[] = [];
    const core = trackCore(await startFakeCore((_req, res) => {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end('{"code":"SESSION_WORKER_DEAD"}');
    }));

    let retries = 0;
    const noRetry = trackRelay(new CoreSseRelay({
      port: core.port,
      buildPath: () => '/api/events',
      headers: () => ({ Accept: 'text/event-stream' }),
      onPayload: (payload) => payloads.push(payload),
      onResponseRejected: (info) => { rejections.push(info); return false; },
      scheduleRetry: () => { retries += 1; },
    }));
    noRetry.connect();
    await waitFor(() => rejections.length === 1);
    await settle();

    expect(payloads).toEqual([]);
    expect(rejections[0].statusCode).toBe(503);
    expect(rejections[0].body).toContain('SESSION_WORKER_DEAD');
    expect(retries).toBe(0);
    expect(noRetry.isConnected()).toBe(false);
  });

  it('retries a rejected response only when the caller allows it', async () => {
    const core = trackCore(await startFakeCore((_req, res) => {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end('{"code":"CORE_SUPERVISOR_UNAVAILABLE"}');
    }));
    let retries = 0;
    const relay = trackRelay(new CoreSseRelay({
      port: core.port,
      buildPath: () => '/api/events',
      headers: () => ({ Accept: 'text/event-stream' }),
      onPayload: () => undefined,
      onResponseRejected: () => true,
      scheduleRetry: () => { retries += 1; },
    }));

    relay.connect();
    await waitFor(() => retries === 1);
    expect(core.requestCount()).toBe(1);
  });

  it('pairs every relayed payload with its Core event id', async () => {
    // The id is what lets the console recognise a repeated frame without
    // inspecting the text; it must survive the SSE parser boundary.
    const delivered: Array<{ payload: string; coreEventId?: string }> = [];
    const recordedIds: string[] = [];
    const core = trackCore(await startFakeCore((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      writeFrame(res, 11, '{"n":11}');
      writeFrame(res, 12, '{"n":12}');
    }));
    const relay = trackRelay(new CoreSseRelay({
      port: core.port,
      buildPath: () => '/api/events',
      headers: () => ({ Accept: 'text/event-stream' }),
      onPayload: (payload, coreEventId) => delivered.push({ payload, coreEventId }),
      onEventId: (id) => recordedIds.push(id),
    }));

    relay.connect();
    await waitFor(() => delivered.length === 2);
    await settle();

    expect(delivered).toEqual([
      { payload: '{"n":11}', coreEventId: '11' },
      { payload: '{"n":12}', coreEventId: '12' },
    ]);
    expect(recordedIds).toEqual(['11', '12']);
  });

  it('delivers payloads without an SSE id with an undefined id', async () => {
    const delivered: Array<{ payload: string; coreEventId?: string }> = [];
    const core = trackCore(await startFakeCore((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: {"n":1}\n\n');
    }));
    const relay = trackRelay(new CoreSseRelay({
      port: core.port,
      buildPath: () => '/api/events',
      headers: () => ({ Accept: 'text/event-stream' }),
      onPayload: (payload, coreEventId) => delivered.push({ payload, coreEventId }),
    }));

    relay.connect();
    await waitFor(() => delivered.length === 1);
    await settle();

    expect(delivered).toEqual([{ payload: '{"n":1}', coreEventId: undefined }]);
  });

  it('treats a mid-stream socket reset as one failed attempt and allows a retry', async () => {
    const payloads: string[] = [];
    let errors = 0;
    let ended = 0;
    const core = trackCore(await startFakeCore((_req, res, index) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (index === 1) {
        writeFrame(res, 1, '{"n":1}');
        // Core dies mid-stream: no `end`, just a destroyed socket.
        setTimeout(() => { res.socket?.destroy(); }, 20);
        return;
      }
      writeFrame(res, 2, '{"n":2}');
    }));
    const relay = trackRelay(new CoreSseRelay({
      port: core.port,
      buildPath: () => '/api/events',
      headers: () => ({ Accept: 'text/event-stream' }),
      onPayload: (payload) => payloads.push(payload),
      onError: () => { errors += 1; },
      onEnded: () => { ended += 1; },
    }));

    relay.connect();
    await waitFor(() => errors === 1);

    // A reset is a transport failure, not a clean end, and it releases the
    // subscription so the caller's backoff can subscribe again.
    expect(ended).toBe(0);
    expect(relay.isConnected()).toBe(false);

    // 'aborted' and 'error' can both fire for one reset; the attempt settles once.
    await settle(200);
    expect(errors).toBe(1);
    expect(core.requestCount()).toBe(1);

    relay.connect();
    await waitFor(() => payloads.length === 2);
    await settle(100);

    expect(core.requestCount()).toBe(2);
    expect(payloads).toEqual(['{"n":1}', '{"n":2}']);
    expect(errors).toBe(1);
    expect(ended).toBe(0);
  });

  it('dispose closes the in-flight request and blocks further delivery', async () => {
    const payloads: string[] = [];
    let serverSawClose = false;
    const core = trackCore(await startFakeCore((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      writeFrame(res, 1, '{"n":1}');
      res.on('close', () => { serverSawClose = true; });
    }));
    const relay = trackRelay(new CoreSseRelay({
      port: core.port,
      buildPath: () => '/api/events',
      headers: () => ({ Accept: 'text/event-stream' }),
      onPayload: (payload) => payloads.push(payload),
    }));

    relay.connect();
    await waitFor(() => payloads.length === 1);
    relay.dispose();
    await waitFor(() => serverSawClose);

    const deliveredBeforeConnect = payloads.length;
    relay.connect();
    await settle(200);

    expect(payloads.length).toBe(deliveredBeforeConnect);
    expect(core.requestCount()).toBe(1);
  });
});
