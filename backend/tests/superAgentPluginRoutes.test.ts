import { afterEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import express from 'express';

/**
 * The plugin proxy talks to Core over loopback with a server-side service token.
 * Pin the port and the token to a controllable fake so the route's forwarding,
 * pass-through and fail-closed behaviour are observable without a live Core.
 */
const core = vi.hoisted(() => ({ port: 0, authorized: true }));

vi.mock('../src/superAgentCorePort', () => ({
  resolveSuperAgentCorePort: () => core.port,
}));

vi.mock('../src/superAgentAuth', () => ({
  getSuperAgentServiceHeaders: () => (core.authorized ? { Authorization: 'Bearer core-service-token' } : {}),
}));

const { createSuperAgentPluginRouter } = await import('../src/superAgentPluginRoutes');

type CoreReply = { status: number; body: unknown };
type SeenRequest = { url: string; method: string; headers: http.IncomingHttpHeaders };

const closing: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const stop of closing.splice(0).reverse()) await stop();
  core.port = 0;
  core.authorized = true;
});

async function start(handler: http.RequestListener): Promise<number> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closing.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Port unavailable');
  return address.port;
}

async function closePort(): Promise<number> {
  const port = await start((_req, res) => res.end());
  const stop = closing.pop();
  if (stop) await stop();
  return port;
}

async function fixture(reply: (url: string) => CoreReply) {
  const seen: SeenRequest[] = [];
  const corePort = await start((req, res) => {
    seen.push({ url: req.url || '', method: req.method || '', headers: req.headers });
    const result = reply(req.url || '');
    res.writeHead(result.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result.body));
  });
  core.port = corePort;

  const app = express();
  app.use(express.json());
  app.use('/api/superagent', createSuperAgentPluginRouter());
  const port = await start(app);
  return { base: `http://127.0.0.1:${port}/api/superagent`, seen };
}

const VIEWS = [
  {
    pluginId: 'demo',
    id: 'summary',
    slot: 'settings',
    title: 'Demo summary',
    view: { kind: 'list', items: ['alpha', 'beta'] },
  },
];

describe('SuperAgent plugin routes proxy', () => {
  it('forwards declarative UI views with the workspace and the server-side service token', async () => {
    const { base, seen } = await fixture(() => ({ status: 200, body: { success: true, views: VIEWS } }));
    const response = await fetch(`${base}/plugins/demo/ui`, {
      headers: { 'x-workspace-path': 'D:/project' },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, views: VIEWS });
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe('/api/plugins/demo/ui');
    expect(seen[0].method).toBe('GET');
    expect(seen[0].headers.authorization).toBe('Bearer core-service-token');
    expect(seen[0].headers['x-client-mode']).toBe('tline');
    expect(seen[0].headers['x-workspace-path']).toBe('D:/project');
  });

  it('never returns the Core service token to the browser', async () => {
    const { base } = await fixture(() => ({ status: 200, body: { success: true, views: [] } }));
    const response = await fetch(`${base}/plugins/demo/ui`);
    const text = await response.text();
    expect(text).not.toContain('core-service-token');
    expect(response.headers.get('authorization')).toBeNull();
  });

  it('encodes the plugin id into the upstream path instead of interpolating raw input', async () => {
    const { base, seen } = await fixture(() => ({ status: 200, body: { success: true, views: [] } }));
    const response = await fetch(`${base}/plugins/demo%20plugin/ui`);
    expect(response.status).toBe(200);
    expect(seen[0].url).toBe('/api/plugins/demo%20plugin/ui');
  });

  it('rejects a blank plugin id before calling Core', async () => {
    const { base, seen } = await fixture(() => ({ status: 200, body: { success: true, views: [] } }));
    const response = await fetch(`${base}/plugins/%20/ui`);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ success: false, error: 'Plugin id is required.' });
    expect(seen).toHaveLength(0);
  });

  it('passes Core status and error through for an unknown plugin', async () => {
    const { base } = await fixture(() => ({
      status: 404,
      body: { success: false, error: 'Plugin "missing" not found' },
    }));
    const response = await fetch(`${base}/plugins/missing/ui`);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ success: false, error: 'Plugin "missing" not found' });
  });

  it('fails closed with the existing offline error shape when Core is unreachable', async () => {
    const { base } = await fixture(() => ({ status: 200, body: { success: true, views: [] } }));
    core.port = await closePort();
    const response = await fetch(`${base}/plugins/demo/ui`);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      success: false,
      error: 'SuperAgent plugin API is unavailable.',
    });
  });

  it('fails closed without calling Core when service authentication is unavailable', async () => {
    const { base, seen } = await fixture(() => ({ status: 200, body: { success: true, views: [] } }));
    core.authorized = false;
    const response = await fetch(`${base}/plugins/demo/ui`);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      success: false,
      error: 'SuperAgent service authentication is unavailable.',
    });
    expect(seen).toHaveLength(0);
  });
});
