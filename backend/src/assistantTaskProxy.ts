import http from 'node:http';
import { Router, type Request, type Response } from 'express';
import { getSuperAgentServiceHeaders } from './superAgentAuth';
import { resolveSuperAgentCorePort } from './superAgentCorePort';

/** Fixed authenticated operator proxy for session-scoped Core tasks.
 * The parent router applies authMiddleware. No arbitrary URL/tool invocation.
 */
export function createAssistantTaskProxy(
  options: { port?: number; getServiceHeaders?: () => Record<string, string> } = {},
) {
  const router = Router();
  const port = options.port ?? resolveSuperAgentCorePort();
  const getHeaders = options.getServiceHeaders ?? getSuperAgentServiceHeaders;
  router.use((req: Request, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = (req as Request & { user?: { role?: string; source?: string } }).user;
    if (!user || (user.role !== 'admin' && user.source !== 'local')) {
      res.status(403).json({ error: 'Local operator authority required' });
      return;
    }
    next();
  });

  type Action = 'list' | 'events' | 'inspect' | 'create' | 'cancel' |
    'run' | 'result' | 'prepare' | 'patch' | 'reconcile' |
    'pause' | 'resume' | 'retry' | 'checkpoint' | 'stats';
  const forward = (action: Action) => async (req: Request, res: Response) => {
    const workspace = req.query.workspace;
    const sessionId = req.query.sessionId;
    const taskId = req.params.taskId;
    if (typeof workspace !== 'string' || !workspace || workspace.length > 4096 ||
        typeof sessionId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId)) {
      res.status(400).json({ error: 'Explicit workspace and sessionId required' });
      return;
    }
    const hasId = action === 'inspect' || action === 'cancel' || action === 'run' ||
      action === 'result' || action === 'prepare' || action === 'patch' ||
      action === 'reconcile' || action === 'pause' || action === 'resume' ||
      action === 'retry' || action === 'checkpoint';
    if (hasId && (typeof taskId !== 'string' || !/^[0-9a-f-]{36}$/i.test(taskId))) {
      res.status(400).json({ error: 'Invalid task ID' });
      return;
    }
    const supplied = req.body;
    const body: Record<string, unknown> | undefined = action === 'create'
      ? { goalId: supplied?.goalId, title: supplied?.title,
          idempotencyKey: supplied?.idempotencyKey, ...(supplied?.domain !== undefined
            ? { domain: supplied.domain } : {}),
          ...(supplied?.priority !== undefined ? { priority: supplied.priority } : {}),
          ...(supplied?.tags !== undefined ? { tags: supplied.tags } : {}) }
      : (action === 'cancel' || action === 'run' || action === 'prepare' ||
          action === 'reconcile' || action === 'pause' || action === 'resume')
        ? { expectedRevision: supplied?.expectedRevision } :
        action === 'retry' ? { expectedRevision: supplied?.expectedRevision,
          idempotencyKey: supplied?.idempotencyKey,
          ...(supplied?.acknowledgeUnverifiedEffects !== undefined ?
            { acknowledgeUnverifiedEffects: supplied.acknowledgeUnverifiedEffects } : {}),
          ...(supplied?.expectedEvidenceSeq !== undefined ?
            { expectedEvidenceSeq: supplied.expectedEvidenceSeq } : {}),
        } : undefined;
    if (action === 'create' &&
        (typeof body?.goalId !== 'string' || typeof body?.title !== 'string' ||
         typeof body?.idempotencyKey !== 'string')) {
      res.status(400).json({ error: 'Invalid task draft' });
      return;
    }
    if (action === 'create' && body?.domain !== undefined &&
        (typeof body.domain !== 'string' || !/^(general|research|analysis|planning|files|coding)$/.test(body.domain))) {
      res.status(400).json({ error: 'Unsupported assistant task domain' });
      return;
    }
    if (action === 'create' && body?.priority !== undefined &&
        (typeof body.priority !== 'string' || !/^(low|normal|high|urgent)$/.test(body.priority))) {
      res.status(400).json({ error: 'Unsupported assistant task priority' });
      return;
    }
    if (action === 'create' && body?.tags !== undefined &&
        (!Array.isArray(body.tags) || body.tags.length > 16 ||
         body.tags.some((tag: unknown) => typeof tag !== 'string' ||
           tag.trim().length < 1 || tag.trim().length > 32 || /[\x00-\x1f\x7f]/.test(tag)))) {
      res.status(400).json({ error: 'Invalid task tags' });
      return;
    }
    if ((action === 'run' || action === 'cancel' ||
         action === 'prepare' || action === 'reconcile' || action === 'pause' ||
         action === 'resume' || action === 'retry') &&
        (!Number.isSafeInteger(body?.expectedRevision) || (body!.expectedRevision as number) < 1)) {
      res.status(400).json({ error: 'Expected task revision required' });
      return;
    }
    if (action === 'retry' && (typeof body?.idempotencyKey !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,128}$/.test(body.idempotencyKey))) {
      res.status(400).json({ error: 'Retry idempotency key required' }); return;
    }
    if (action === 'retry' &&
        ((body?.acknowledgeUnverifiedEffects !== undefined &&
          body.acknowledgeUnverifiedEffects !== true) ||
         (body?.expectedEvidenceSeq !== undefined &&
          (!Number.isSafeInteger(body.expectedEvidenceSeq) ||
           (body.expectedEvidenceSeq as number) < 0 || (body.expectedEvidenceSeq as number) > 256)))) {
      res.status(400).json({ error: 'Invalid checkpoint review acknowledgement' }); return;
    }
    const payload = body ? JSON.stringify(body) : '';
    if (Buffer.byteLength(payload) > 4096) {
      res.status(413).json({ error: 'Task payload too large' });
      return;
    }
    const headers = getHeaders();
    if (!headers.Authorization) {
      res.status(503).json({ error: 'Core service token unavailable' });
      return;
    }
    let route = '/api/assistant/tasks';
    if (action === 'events') route += '/events';
    if (action === 'stats') route += '/stats';
    if (hasId) route += '/' + taskId;
    if (action === 'cancel' || action === 'run' || action === 'result' ||
        action === 'prepare' || action === 'patch' || action === 'reconcile' ||
        action === 'pause' || action === 'resume' || action === 'retry' ||
        action === 'checkpoint') route += '/' + action;
    const cursor = req.query.cursor;
    if (action === 'events' && cursor !== undefined &&
        (typeof cursor !== 'string' || !/^\d{1,15}$/.test(cursor))) {
      res.status(400).json({ error: 'Invalid event cursor' });
      return;
    }
    const listFilters: Array<[string, RegExp | null]> = action === 'list' ? [
      ['status', /^(queued|paused|planning|awaiting_approval|running|completed|failed|cancelled|interrupted|reconcile_required)$/],
      ['domain', /^(general|research|analysis|planning|files|coding)$/],
      ['priority', /^(low|normal|high|urgent)$/],
      ['tag', null],
      ['q', null],
      ['limit', /^\d{1,6}$/],
      ['offset', /^\d{1,15}$/],
    ] : [];
    for (const [name, pattern] of listFilters) {
      const value = req.query[name];
      if (value !== undefined && (typeof value !== 'string' ||
          (pattern !== null && !pattern.test(value)) || value.length > 256)) {
        res.status(400).json({ error: 'Invalid task filter' });
        return;
      }
    }
    const query = new URLSearchParams({ sessionId, workspace });
    for (const [name] of listFilters) {
      const value = req.query[name];
      if (typeof value === 'string') query.set(name, value);
    }
    if (action === 'events' && typeof cursor === 'string') query.set('cursor', cursor);
    const method = action === 'create' || action === 'cancel' || action === 'run' ||
      action === 'prepare' || action === 'reconcile' || action === 'pause' ||
      action === 'resume' || action === 'retry' ? 'POST' : 'GET';
    const upstream = http.request({
      hostname: '127.0.0.1', port, path: route + '?' + query.toString(),
      method, timeout: 8000,
      headers: {
        ...headers, 'x-workspace-path': workspace, 'x-client-mode': 'tline',
        ...(body ? { 'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength(payload)) } : {}),
      },
    }, response => {
      let data = '';
      response.on('data', chunk => {
        data += String(chunk);
        if (data.length > 512_000) upstream.destroy(new Error('Oversized core response'));
      });
      response.on('end', () => {
        if (res.headersSent) return;
        try { res.status(response.statusCode || 502).json(JSON.parse(data)); }
        catch { res.status(502).json({ error: 'Invalid core task response' }); }
      });
    });
    upstream.on('timeout', () => upstream.destroy(new Error('Core task request timeout')));
    upstream.on('error', () => {
      if (!res.headersSent) res.status(503).json({ error: 'Core task service unavailable' });
    });
    if (payload) upstream.write(payload);
    upstream.end();
  };
  router.get('/', forward('list'));
  router.get('/stats', forward('stats'));
  router.get('/events', forward('events'));
  router.get('/:taskId', forward('inspect'));
  router.get('/:taskId/result', forward('result'));
  router.get('/:taskId/patch', forward('patch'));
  router.get('/:taskId/checkpoint', forward('checkpoint'));
  router.post('/', forward('create'));
  router.post('/:taskId/run', forward('run'));
  router.post('/:taskId/prepare', forward('prepare'));
  router.post('/:taskId/reconcile', forward('reconcile'));
  router.post('/:taskId/cancel', forward('cancel'));
  router.post('/:taskId/pause', forward('pause'));
  router.post('/:taskId/resume', forward('resume'));
  router.post('/:taskId/retry', forward('retry'));
  return router;
}
