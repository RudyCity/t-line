import { afterEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import express from 'express';
import fsRouter from '../src/fsRoutes';

const closing: Array<() => Promise<void>> = [];

afterEach(async () => {
  // Reverse registration order, so each temp dir is deleted after its server closes.
  for (const stop of closing.splice(0).reverse()) await stop();
});

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-create-test-'));
  closing.push(async () => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  });
  return dir;
}

function mountApp(options: { bypassAuth: boolean }): express.Express {
  const app = express();
  app.use(express.json());
  if (options.bypassAuth) {
    app.use((req, _res, next) => {
      (req as any).user = { role: 'admin', source: 'local' };
      next();
    });
  }
  app.use('/api/fs', fsRouter);
  return app;
}

async function listen(app: express.Express): Promise<string> {
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  closing.push(() => new Promise<void>(resolve => server.close(() => resolve())));

  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Port unavailable');
  return `http://127.0.0.1:${address.port}/api/fs`;
}

async function startServer(): Promise<{ base: string; tmpDir: string }> {
  const tmpDir = makeTempDir();
  return { base: await listen(mountApp({ bypassAuth: true })), tmpDir };
}

function postCreate(
  base: string,
  payload: unknown,
  extraHeaders: Record<string, string> = {}
): Promise<Response> {
  return fetch(`${base}/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(payload)
  });
}

describe('POST /api/fs/create', () => {
  it('creates a directory and returns it from a subsequent directory listing', async () => {
    const { base, tmpDir } = await startServer();
    const target = path.join(tmpDir, 'new-folder');

    const res = await postCreate(base, { path: target, isDirectory: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });

    expect(fs.existsSync(target)).toBe(true);
    expect(fs.statSync(target).isDirectory()).toBe(true);

    const listRes = await fetch(`${base}/list?path=${encodeURIComponent(tmpDir)}`);
    expect(listRes.status).toBe(200);
    const listing = await listRes.json();
    expect(listing.currentPath).toBe(path.resolve(tmpDir));
    expect(listing.directories.map((d: { name: string }) => d.name)).toContain('new-folder');
    expect(
      listing.directories.find((d: { name: string }) => d.name === 'new-folder').path
    ).toBe(target);
  });

  it('creates an empty file when isDirectory is false', async () => {
    const { base, tmpDir } = await startServer();
    const target = path.join(tmpDir, 'notes.txt');

    const res = await postCreate(base, { path: target, isDirectory: false });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });

    expect(fs.existsSync(target)).toBe(true);
    const stat = fs.statSync(target);
    expect(stat.isFile()).toBe(true);
    expect(stat.size).toBe(0);
    expect(fs.readFileSync(target, 'utf8')).toBe('');
  });

  it('rejects an existing path and leaves the original file and directory untouched', async () => {
    const { base, tmpDir } = await startServer();
    const existingFile = path.join(tmpDir, 'keep.txt');
    fs.writeFileSync(existingFile, 'original-content', 'utf8');
    const existingDir = path.join(tmpDir, 'keep-dir');
    fs.mkdirSync(existingDir);
    fs.writeFileSync(path.join(existingDir, 'marker.txt'), 'dir-content', 'utf8');

    const fileRes = await postCreate(base, { path: existingFile, isDirectory: false });
    expect(fileRes.status).toBe(400);
    expect(await fileRes.json()).toEqual({ error: 'Path already exists.' });
    expect(fs.readFileSync(existingFile, 'utf8')).toBe('original-content');

    const dirRes = await postCreate(base, { path: existingDir, isDirectory: true });
    expect(dirRes.status).toBe(400);
    expect(await dirRes.json()).toEqual({ error: 'Path already exists.' });
    expect(fs.statSync(existingDir).isDirectory()).toBe(true);
    expect(fs.readFileSync(path.join(existingDir, 'marker.txt'), 'utf8')).toBe('dir-content');
  });

  it('rejects a missing parent without creating the nested path', async () => {
    const { base, tmpDir } = await startServer();
    const missingParent = path.join(tmpDir, 'missing');
    const target = path.join(missingParent, 'new-folder');

    const res = await postCreate(base, { path: target, isDirectory: true });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Parent directory does not exist.' });

    // The route must not recurse: the frontend creates each segment itself.
    expect(fs.existsSync(missingParent)).toBe(false);
    expect(fs.existsSync(target)).toBe(false);
  });

  it('rejects a request without a path', async () => {
    const { base } = await startServer();

    const res = await postCreate(base, { isDirectory: true });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Path is required.' });
  });

  it('rejects an unauthenticated remote create with 401 and creates nothing', async () => {
    const tmpDir = makeTempDir();
    const base = await listen(mountApp({ bypassAuth: false }));
    const target = path.join(tmpDir, 'remote-folder');

    // authMiddleware only challenges requests it classifies as remote/tunnel;
    // loopback is the trusted local desktop, so the remote header is required.
    const res = await postCreate(
      base,
      { path: target, isDirectory: true },
      { 'x-forwarded-for': '203.0.113.7' }
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Token required for remote access.' });
    expect(fs.existsSync(target)).toBe(false);
  });
});
