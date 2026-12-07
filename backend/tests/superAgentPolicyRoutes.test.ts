import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import express from 'express';
import type {AddressInfo} from 'node:net';

const proxyMock = vi.fn();
vi.mock('../src/superAgentRoutes', () => ({
  proxyToSuperAgentWithStatus: (...args: unknown[]) => proxyMock(...args),
}));

const {registerSuperAgentPolicyRoutes} = await import('../src/superAgentPolicyRoutes');

let server: ReturnType<express.Express['listen']> | undefined;
let baseUrl = '';

beforeEach(async () => {
  proxyMock.mockReset();
  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerSuperAgentPolicyRoutes(router);
  app.use('/api/superagent', router);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/api/superagent`;
});

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

describe('SuperAgent operator policy routes', () => {
  describe('GET /desktop/yolo', () => {
    it('mirrors the mode Core reports', async () => {
      proxyMock.mockResolvedValue({status: 200, payload: {mode: 'scoped'}});
      const res = await fetch(`${baseUrl}/desktop/yolo`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({success: true, mode: 'scoped'});
      expect(proxyMock).toHaveBeenCalledWith('/api/desktop/yolo', 'GET', undefined, 3000);
    });

    it('fails closed to off when Core is unreachable', async () => {
      proxyMock.mockResolvedValue({status: 503, payload: {error: 'down'}});
      const res = await fetch(`${baseUrl}/desktop/yolo`);
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({success: false, mode: 'off'});
    });

    it('fails closed when Core returns an unknown mode', async () => {
      proxyMock.mockResolvedValue({status: 200, payload: {mode: 'yolo-everything'}});
      const res = await fetch(`${baseUrl}/desktop/yolo`);
      expect(res.status).toBe(502);
      expect(await res.json()).toMatchObject({success: false, mode: 'off'});
    });
  });

  describe('POST /desktop/yolo', () => {
    it('rejects a mode outside off|scoped|full without calling Core', async () => {
      const res = await fetch(`${baseUrl}/desktop/yolo`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({mode: 'unrestricted'}),
      });
      expect(res.status).toBe(400);
      expect(proxyMock).not.toHaveBeenCalled();
    });

    it('reports the mode Core confirms, not the requested one', async () => {
      proxyMock
        .mockResolvedValueOnce({status: 200, payload: {mode: 'full'}})
        .mockResolvedValueOnce({status: 200, payload: {mode: 'scoped'}});
      const res = await fetch(`${baseUrl}/desktop/yolo`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({mode: 'full'}),
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({success: true, mode: 'scoped'});
    });

    it('fails closed when the confirmation read is malformed', async () => {
      proxyMock
        .mockResolvedValueOnce({status: 200, payload: {mode: 'full'}})
        .mockResolvedValueOnce({status: 200, payload: {}});
      const res = await fetch(`${baseUrl}/desktop/yolo`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({mode: 'full'}),
      });
      expect(await res.json()).toEqual({success: true, mode: 'off'});
    });
  });

  describe('POST /context/compact', () => {
    it('forwards workspace and sessionId as query parameters', async () => {
      proxyMock.mockResolvedValue({status: 200, payload: {success: true, compacted: true}});
      const res = await fetch(`${baseUrl}/context/compact?workspace=${encodeURIComponent('D:/ws')}`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({sessionId: 'sess_1'}),
      });
      expect(res.status).toBe(200);
      expect(proxyMock).toHaveBeenCalledWith(
        '/api/history/compaction/compact?workspace=D%3A%2Fws&sessionId=sess_1',
        'POST',
        {},
        30000,
      );
    });

    it('rejects a sessionId with unsafe characters', async () => {
      const res = await fetch(`${baseUrl}/context/compact`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({sessionId: '../../etc/passwd'}),
      });
      expect(res.status).toBe(400);
      expect(proxyMock).not.toHaveBeenCalled();
    });
  });

  describe('GET /context/compaction', () => {
    it('passes the workspace through to Core', async () => {
      proxyMock.mockResolvedValue({status: 200, payload: {success: true, enabled: true}});
      const res = await fetch(`${baseUrl}/context/compaction?workspace=${encodeURIComponent('D:/ws')}`);
      expect(res.status).toBe(200);
      expect(proxyMock).toHaveBeenCalledWith('/api/history/compaction?workspace=D%3A%2Fws', 'GET', undefined, 5000);
    });
  });
});
