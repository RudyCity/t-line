import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  DEFAULT_JSON_LIMIT,
  JSON_BODY_LIMIT_RULES,
  createJsonBodyErrorHandler,
  matchJsonBodyLimit,
  mountJsonBodyParsers,
  resolveJsonLimit,
} from '../src/jsonBodyLimits';

describe('JSON body limit rules', () => {
  it('matches a rule exactly or as a segment-aligned prefix only', () => {
    expect(resolveJsonLimit('/api/sync/state')).toBe('2mb');
    expect(resolveJsonLimit('/api/superagent/sessions')).toBe('2mb');
    expect(resolveJsonLimit('/api/superagent/sessions/import')).toBe('2mb');
    expect(resolveJsonLimit('/api/fs/write')).toBe('10mb');
    expect(resolveJsonLimit('/api/superagent/studio/projects')).toBe('4mb');
  });

  it('falls back to the tight default for everything else', () => {
    expect(resolveJsonLimit('/api/browser/open')).toBe(DEFAULT_JSON_LIMIT);
    expect(resolveJsonLimit('/api/sync/statex')).toBe(DEFAULT_JSON_LIMIT);
    expect(resolveJsonLimit('/api/superagent/sessions-archive')).toBe(DEFAULT_JSON_LIMIT);
    expect(matchJsonBodyLimit('/api/browser/open')).toBeNull();
  });

  it('documents a reason for every widened endpoint', () => {
    for (const rule of JSON_BODY_LIMIT_RULES) {
      expect(rule.path.startsWith('/api/')).toBe(true);
      expect(rule.reason.length).toBeGreaterThan(10);
      expect(rule.limit).not.toBe(DEFAULT_JSON_LIMIT);
    }
  });
});

describe('scoped JSON parsers', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = express();
    mountJsonBodyParsers(app);
    app.use(createJsonBodyErrorHandler());
    app.post('*', (req, res) => {
      res.json({ bytes: JSON.stringify(req.body ?? {}).length });
    });
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const postJson = (path: string, body: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('accepts a payload above the 100 KB default on a widened endpoint', async () => {
    const response = await postJson('/api/superagent/sessions', { pad: 'a'.repeat(150_000) });
    expect(response.status).toBe(200);
    expect((await response.json()).bytes).toBeGreaterThan(150_000);
  });

  it('accepts editor-sized file content on /api/fs/write', async () => {
    const response = await postJson('/api/fs/write', { path: 'x.ts', content: 'b'.repeat(400_000) });
    expect(response.status).toBe(200);
  });

  it('keeps the tight default elsewhere and names endpoint plus limit', async () => {
    const response = await postJson('/api/browser/open', { pad: 'c'.repeat(150_000) });
    expect(response.status).toBe(413);
    const payload = await response.json();
    expect(payload.error).toBe('Request payload too large');
    expect(payload.endpoint).toBe('/api/browser/open');
    expect(payload.limit).toBe(DEFAULT_JSON_LIMIT);
    expect(payload.hint).toContain(DEFAULT_JSON_LIMIT);
  });

  it('reports the widened limit when a widened endpoint still overflows', async () => {
    const response = await postJson('/api/superagent/sessions', { pad: 'd'.repeat(3_000_000) });
    expect(response.status).toBe(413);
    const payload = await response.json();
    expect(payload.limit).toBe('2mb');
    expect(payload.endpoint).toBe('/api/superagent/sessions');
    expect(payload.hint).toContain('session metadata');
  });

  it('answers malformed JSON with a JSON 400 instead of a handler stack', async () => {
    const response = await fetch(`${baseUrl}/api/browser/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"url": broken}',
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Invalid JSON body' });
  });
});
