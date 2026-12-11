import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import superAgentRouter from '../src/superAgentRoutes';
import { localBypassToken } from '../src/auth';
import { PARITY_READ_ACTIONS } from '../src/superAgentParityBridge';

const closing: Array<() => Promise<void>> = [];
let configDir = '';

async function start(handler: http.RequestListener) {
  const server = http.createServer(handler);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  closing.push(() => new Promise(resolve => server.close(() => resolve())));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('listener unavailable');
  return address.port;
}

const BOARD = {
  team: {
    id: 'team-1',
    status: 'open',
    goal: { objective: 'Ship the board panel', acceptance: ['panel renders'], revision: 2 },
  },
  members: [{ agentId: 'sub-1', role: 'coder', status: 'active', currentTaskId: 't1' }],
  tasks: [{
    id: 't1',
    title: 'Wire the panel',
    status: 'claimed',
    assignee: 'sub-1',
    leaseExpiresAt: 1_800_000_000_000,
    dependsOn: [],
    blockers: 1,
  }],
  counts: { total: 1, pending: 0, claimed: 1, done: 0 },
};

async function fixture(reply: (url: string) => { status: number; body: unknown }) {
  const observed: Array<{ url: string; method: string; auth?: string; mode?: string; ws?: string; session?: string }> = [];
  const corePort = await start((req, res) => {
    observed.push({
      url: req.url || '',
      method: req.method || '',
      auth: req.headers.authorization,
      mode: String(req.headers['x-client-mode'] || ''),
      ws: String(req.headers['x-workspace-path'] || ''),
      session: req.headers['x-session-id'] ? String(req.headers['x-session-id']) : undefined,
    });
    const { status, body } = reply(req.url || '');
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });

  process.env.TLINE_SUPERAGENT_CORE_PORT = String(corePort);
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(
    path.join(configDir, 'server-info-' + corePort + '.json'),
    JSON.stringify({ port: corePort, authToken: 'a'.repeat(48) }),
  );

  const app = express();
  app.use(express.json());
  app.use('/api/superagent', superAgentRouter);
  const port = await start(app);
  return { base: 'http://127.0.0.1:' + port + '/api/superagent/parity', observed };
}

function auth() {
  return { Authorization: 'Bearer ' + localBypassToken };
}

beforeEach(() => {
  configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tline-team-state-'));
  process.env.SUPERAGENT_CONFIG_DIR = configDir;
});

afterEach(async () => {
  for (const stop of closing.splice(0).reverse()) await stop();
  delete process.env.TLINE_SUPERAGENT_CORE_PORT;
  delete process.env.SUPERAGENT_CONFIG_DIR;
  fs.rmSync(configDir, { recursive: true, force: true });
});

describe('team board read proxy', () => {
  it('registers team.state as a typed read-only action', () => {
    expect(PARITY_READ_ACTIONS['team.state']).toBe('/api/team/state');
  });

  it('forwards the workspace with the server-side token and returns the board', async () => {
    const { base, observed } = await fixture(() => ({ status: 200, body: BOARD }));
    const response = await fetch(
      base + '/team.state?workspace=' + encodeURIComponent('D:/work'),
      { headers: auth() },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(BOARD);
    expect(observed).toHaveLength(1);
    expect(observed[0].method).toBe('GET');
    expect(observed[0].url).toBe('/api/team/state?workspace=D%3A%2Fwork');
    expect(observed[0].auth).toBe('Bearer ' + 'a'.repeat(48));
    expect(observed[0].mode).toBe('tline');
    expect(observed[0].ws).toBe('D:/work');
  });

  it('forwards the chat session id as a header so the board resolves per session', async () => {
    const { base, observed } = await fixture(() => ({ status: 200, body: BOARD }));
    const response = await fetch(
      base + '/team.state?workspace=' + encodeURIComponent('D:/work') + '&sessionId=sess-chat-1',
      { headers: auth() },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(BOARD);
    expect(observed).toHaveLength(1);
    expect(observed[0].session).toBe('sess-chat-1');
    // Forwarded as a header only: the upstream URL keeps its previous shape.
    expect(observed[0].url).toBe('/api/team/state?workspace=D%3A%2Fwork');
  });

  it('rejects a malformed session id without contacting the Core', async () => {
    const { base, observed } = await fixture(() => ({ status: 200, body: BOARD }));
    const response = await fetch(
      base + '/team.state?workspace=' + encodeURIComponent('D:/work') + '&sessionId=bad%20session%20id',
      { headers: auth() },
    );
    expect(response.status).toBe(400);
    expect(observed).toHaveLength(0);
  });

  it('passes an empty board through as a successful read, never as an error', async () => {
    const empty = { team: null, members: [], tasks: [], counts: { total: 0, pending: 0, claimed: 0, done: 0 } };
    const { base } = await fixture(() => ({ status: 200, body: empty }));
    const response = await fetch(base + '/team.state?workspace=' + encodeURIComponent('D:/work'), { headers: auth() });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(empty);
  });

  it('propagates the Core workspace/session rejection instead of masking it', async () => {
    const rejection = { success: false, error: 'Active T-Line session is required for this workspace.' };
    const { base } = await fixture(() => ({ status: 403, body: rejection }));
    const response = await fetch(base + '/team.state?workspace=' + encodeURIComponent('D:/other'), { headers: auth() });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(rejection);
  });

  it('requires a workspace before contacting the Core', async () => {
    const { base, observed } = await fixture(() => ({ status: 200, body: BOARD }));
    const response = await fetch(base + '/team.state', { headers: auth() });
    expect(response.status).toBe(400);
    expect(observed).toHaveLength(0);
  });

  it('fails closed when the Core service token is unavailable', async () => {
    const corePort = await start((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(BOARD));
    });
    process.env.TLINE_SUPERAGENT_CORE_PORT = String(corePort);
    // Intentionally no server-info-<port>.json.
    const app = express();
    app.use(express.json());
    app.use('/api/superagent', superAgentRouter);
    const port = await start(app);
    const response = await fetch(
      'http://127.0.0.1:' + port + '/api/superagent/parity/team.state?workspace=' + encodeURIComponent('D:/work'),
      { headers: auth() },
    );
    expect(response.status).toBe(503);
    expect((await response.json() as any).error).toContain('token unavailable');
  });

  it('keeps unknown actions 404 so no arbitrary path becomes proxyable', async () => {
    const { base, observed } = await fixture(() => ({ status: 200, body: BOARD }));
    const response = await fetch(base + '/team.mutate?workspace=' + encodeURIComponent('D:/work'), { headers: auth() });
    expect(response.status).toBe(404);
    expect(observed).toHaveLength(0);
  });
});
