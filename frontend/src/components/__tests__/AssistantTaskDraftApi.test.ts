import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cancelAssistantDraft, prepareAssistantPatch, reconcileAssistantTask, getAssistantPatch,
  getAssistantDrafts, getAssistantTaskStats, addAssistantDraft,
} from '../AssistantTaskDraftApi';

afterEach(() => vi.unstubAllGlobals());
describe('desktop task API fixed-action paths', () => {
  it('calls exact scoped cancel/prepare/reconcile/patch routes and never forwards tools', async () => {
    const requests: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      return {
        ok: true, json: async () => ({ success: true, taskId: 'task', patch: 'diff', replayed: false }),
      };
    }));
    const auth = () => ({ Authorization: 'Bearer example' });
    const id = 'c7ba78d0-1719-4a8e-90b4-15832cf48114';
    await cancelAssistantDraft('D:/project', 'sess_1', id, 3, auth);
    await prepareAssistantPatch('D:/project', 'sess_1', id, 3, auth);
    await reconcileAssistantTask('D:/project', 'sess_1', id, 3, auth);
    await getAssistantPatch('D:/project', 'sess_1', id, auth);
    expect(requests.map(r => r.url.split('?')[0])).toEqual([
      '/api/superagent/assistant/tasks/' + id + '/cancel',
      '/api/superagent/assistant/tasks/' + id + '/prepare',
      '/api/superagent/assistant/tasks/' + id + '/reconcile',
      '/api/superagent/assistant/tasks/' + id + '/patch',
    ]);
    expect(requests.map(r => r.init.method ?? 'GET')).toEqual(['POST','POST','POST','GET']);
    expect(requests.every(r => r.url.includes('sessionId=sess_1') &&
      r.url.includes('workspace=D%3A%2Fproject'))).toBe(true);
    expect(JSON.parse(requests[0].init.body as string)).toEqual({ expectedRevision: 3 });
    expect(requests[3].init.body).toBeUndefined();
  });

  it('builds scoped list query from filters and omits them when absent', async () => {
    const requests: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      return {
        ok: true,
        json: async () => ({
          success: true, tasks: [], executionEnabled: false,
          liveTaskIds: [], unverifiedTaskIds: [], executionPolicy: 'read-only-explicit-run',
        }),
      };
    }));
    const auth = () => ({ Authorization: 'Bearer example' });
    await getAssistantDrafts('D:/project', 'sess_1', auth, undefined, {
      status: 'running', priority: 'urgent', tag: 'backend', q: 'login', limit: 20, offset: 5,
    });
    await getAssistantDrafts('D:/project', 'sess_1', auth);
    expect(requests[0].url).toContain('status=running');
    expect(requests[0].url).toContain('priority=urgent');
    expect(requests[0].url).toContain('tag=backend');
    expect(requests[0].url).toContain('q=login');
    expect(requests[0].url).toContain('limit=20');
    expect(requests[0].url).toContain('offset=5');
    expect(requests[0].url).toContain('sessionId=sess_1');
    expect(requests[1].url).not.toContain('status=');
    expect(requests[1].url).not.toContain('priority=');
    expect(requests[1].url).not.toContain('limit=');
  });

  it('fetches scoped task stats from the stats route', async () => {
    const requests: Array<{ url: string; init: RequestInit }> = [];
    const stats = {
      total: 7,
      byStatus: { running: 1 },
      byDomain: { coding: 1 },
      byPriority: { urgent: 1 },
      events: 3, nextEventSeq: 4,
      capacity: { tasks: 100, events: 1000 },
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      return { ok: true, json: async () => ({ success: true, sessionId: 'sess_1', stats }) };
    }));
    const auth = () => ({ Authorization: 'Bearer example' });
    const result = await getAssistantTaskStats('D:/project', 'sess_1', auth);
    expect(requests[0].url).toContain('/api/superagent/assistant/tasks/stats?');
    expect(requests[0].url).toContain('sessionId=sess_1');
    expect(result.stats).toEqual(stats);
  });

  it('includes priority and tags on create only when provided', async () => {
    const requests: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      return { ok: true, json: async () => ({ success: true, task: {}, executionEnabled: false }) };
    }));
    const auth = () => ({ Authorization: 'Bearer example' });
    await addAssistantDraft('D:/project', 'sess_1', 'Ship fix', auth, 'key-1', 'coding', {
      priority: 'high', tags: ['backend', 'release'],
    });
    await addAssistantDraft('D:/project', 'sess_1', 'Plain task', auth, 'key-2');
    const withOptions = JSON.parse(requests[0].init.body as string);
    expect(withOptions).toEqual({
      title: 'Ship fix', goalId: 'key-1', idempotencyKey: 'key-1', domain: 'coding',
      priority: 'high', tags: ['backend', 'release'],
    });
    const withoutOptions = JSON.parse(requests[1].init.body as string);
    expect(withoutOptions).toEqual({
      title: 'Plain task', goalId: 'key-2', idempotencyKey: 'key-2', domain: 'analysis',
    });
    expect(withoutOptions).not.toHaveProperty('priority');
    expect(withoutOptions).not.toHaveProperty('tags');
  });

});
