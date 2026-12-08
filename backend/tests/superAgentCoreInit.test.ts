import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initializeSuperAgentSession } from '../src/superAgentCoreHttp';

let server: http.Server | null = null;

async function startFakeCore(handler: http.RequestListener): Promise<void> {
  server = http.createServer(handler);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  expect(port).toBeGreaterThan(1023);
  process.env.TLINE_SUPERAGENT_CORE_PORT = String(port);
}

const originalPort = process.env.TLINE_SUPERAGENT_CORE_PORT;

beforeEach(() => {
  delete process.env.TLINE_SUPERAGENT_CORE_PORT;
});

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  }
  if (originalPort === undefined) delete process.env.TLINE_SUPERAGENT_CORE_PORT;
  else process.env.TLINE_SUPERAGENT_CORE_PORT = originalPort;
});

describe('initializeSuperAgentSession transport budget', () => {
  it('resolves the init payload for a normal Core response', async () => {
    await startFakeCore((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, sessionId: 'sess_fake', workspace: '/ws', mode: 'single' }));
    });

    const result = await initializeSuperAgentSession('/ws', 'single', 'sess_fake', 2000);

    expect(result.success).toBe(true);
    expect(result.sessionId).toBe('sess_fake');
    expect(result.statusCode).toBe(200);
  });

  it('fails retryably when Core accepts the socket but never answers', async () => {
    await startFakeCore(() => {
      // Deliberately never respond: this is the hang that used to leave the
      // session in INIT_IN_PROGRESS forever with no READY and no error.
    });

    const startedAt = Date.now();
    const result = await initializeSuperAgentSession('/ws', 'single', undefined, 150);
    const elapsed = Date.now() - startedAt;

    expect(result.success).toBe(false);
    expect(result.statusCode).toBe(503);
    expect(result.error).toMatch(/did not answer \/api\/init within 150ms/);
    expect(elapsed).toBeLessThan(5000);
  });

  it('reports the transport error when Core refuses the connection', async () => {
    await startFakeCore((_req, res) => res.end('ok'));
    const port = Number(process.env.TLINE_SUPERAGENT_CORE_PORT);
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
    process.env.TLINE_SUPERAGENT_CORE_PORT = String(port);

    const result = await initializeSuperAgentSession('/ws', 'single', undefined, 500);

    expect(result.success).toBe(false);
    expect(result.statusCode).toBeUndefined();
    expect(typeof result.error).toBe('string');
  });
});
