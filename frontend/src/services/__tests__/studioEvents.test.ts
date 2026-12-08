// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { streamCoreStudioEvents, type CoreStudioEvent, type StudioEventConnection } from '../studioEvents';

function sseResponse(frames: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const frame of frames) controller.enqueue(encoder.encode(frame));
        controller.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } }
  );
}

describe('streamCoreStudioEvents', () => {
  beforeEach(() => {
    localStorage.setItem('token', 'test-token');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('delivers motion events, ignores malformed frames and reports its connection lifecycle', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      sseResponse([
        'event: connected\ndata: {"status":"ok"}\n\n',
        'event: motion.event\ndata: {"type":"project.updated","workspace":"C:/ws","projectId":"p1","revision":2}\n\n',
        'event: motion.event\ndata: {"type":42}\n\n',
        'event: motion.event\ndata: {"type":"job.progress","jobId":"j1","progress":0.5}\n\n',
      ])
    );
    vi.stubGlobal('fetch', fetchMock);

    const events: CoreStudioEvent[] = [];
    const states: StudioEventConnection[] = [];
    const controller = new AbortController();
    const stream = streamCoreStudioEvents('C:/ws', event => events.push(event), controller.signal, state => states.push(state));

    await vi.waitFor(() => expect(events).toHaveLength(2));
    controller.abort();
    await stream;

    expect(events[0]).toEqual(expect.objectContaining({ type: 'project.updated', projectId: 'p1', revision: 2 }));
    expect(events[1]).toEqual(expect.objectContaining({ type: 'job.progress', jobId: 'j1', progress: 0.5 }));
    expect(states[0]).toBe('connected');
    expect(states).toContain('unavailable');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/superagent/studio/events?workspace=C%3A%2Fws');
    expect(init.headers).toEqual(expect.objectContaining({
      Authorization: 'Bearer test-token',
      Accept: 'text/event-stream',
    }));
  });

  it('rejects a non-event-stream response without emitting events', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('{"error":"nope"}', { status: 200, headers: { 'content-type': 'application/json' } })
    );
    vi.stubGlobal('fetch', fetchMock);

    const events: CoreStudioEvent[] = [];
    const states: StudioEventConnection[] = [];
    const controller = new AbortController();
    const stream = streamCoreStudioEvents('C:/ws', event => events.push(event), controller.signal, state => states.push(state));

    await vi.waitFor(() => expect(states).toContain('unavailable'));
    controller.abort();
    await stream;

    expect(events).toHaveLength(0);
  });
});
