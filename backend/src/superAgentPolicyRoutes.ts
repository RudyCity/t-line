import type { Router } from 'express';
import { proxyToSuperAgentWithStatus } from './superAgentRoutes';

/**
 * Operator YOLO execution policy for the desktop UI.
 *
 * YOLO is exclusively a Chat Agent / CLI execution policy. These routes only
 * read and write Core's persisted operator mode; they never grant MCP
 * filesystem access, never elevate a connected MCP identity, and never bypass
 * Core's own path/blocklist checks. Core remains the single source of truth:
 * the desktop mirrors what Core reports and fails closed to `off`.
 */
const YOLO_MODES = new Set(['off', 'scoped', 'full']);

export function registerSuperAgentPolicyRoutes(router: Router): void {
  router.get('/desktop/yolo', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const upstream = await proxyToSuperAgentWithStatus('/api/desktop/yolo', 'GET', undefined, 3000);
    if (upstream.status !== 200 || !YOLO_MODES.has(upstream.payload?.mode)) {
      // Fail closed: an unreachable or malformed Core must never look permissive.
      res.status(upstream.status === 200 ? 502 : upstream.status).json({
        success: false,
        mode: 'off',
        error: upstream.payload?.error || 'SuperAgent YOLO state is unavailable.',
      });
      return;
    }
    res.json({ success: true, mode: upstream.payload.mode });
  });

  router.post('/desktop/yolo', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const mode = typeof req.body?.mode === 'string' ? req.body.mode.trim().toLowerCase() : '';
    if (!YOLO_MODES.has(mode)) {
      res.status(400).json({ success: false, error: 'Invalid mode. Allowed: off, scoped, full' });
      return;
    }
    const upstream = await proxyToSuperAgentWithStatus('/api/desktop/yolo', 'POST', { mode }, 3000);
    if (upstream.status !== 200) {
      res.status(upstream.status).json({
        success: false,
        error: upstream.payload?.error || 'SuperAgent YOLO state could not be updated.',
      });
      return;
    }
    // Re-read rather than echoing the request: Core may downgrade or reject.
    const confirmed = await proxyToSuperAgentWithStatus('/api/desktop/yolo', 'GET', undefined, 3000);
    const effective = YOLO_MODES.has(confirmed.payload?.mode) ? confirmed.payload.mode : 'off';
    res.json({ success: true, mode: effective });
  });

  /**
   * Manual context compaction. Core owns the strategy and the history database;
   * the desktop only asks it to compact the active session and reports the
   * resulting metadata. No transcript content is returned to the renderer.
   */
  router.post('/context/compact', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const workspace = typeof req.query.workspace === 'string' ? req.query.workspace : '';
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
    if (sessionId && !/^[A-Za-z0-9._:-]{1,128}$/.test(sessionId)) {
      res.status(400).json({ success: false, error: 'Invalid sessionId.' });
      return;
    }
    // Core resolves the session from ?workspace= / ?sessionId= (see resolveSession),
    // so the identifiers travel as query parameters, not as a request body.
    const query = new URLSearchParams();
    if (workspace) query.set('workspace', workspace);
    if (sessionId) query.set('sessionId', sessionId);
    const suffix = query.toString() ? `?${query.toString()}` : '';
    const upstream = await proxyToSuperAgentWithStatus(
      `/api/history/compaction/compact${suffix}`,
      'POST',
      {},
      30000,
    );
    res.status(upstream.status).json(upstream.payload);
  });

  router.get('/context/compaction', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const workspace = typeof req.query.workspace === 'string' ? req.query.workspace : '';
    const suffix = workspace ? `?workspace=${encodeURIComponent(workspace)}` : '';
    const upstream = await proxyToSuperAgentWithStatus(
      `/api/history/compaction${suffix}`,
      'GET',
      undefined,
      5000,
    );
    res.status(upstream.status).json(upstream.payload);
  });
}
