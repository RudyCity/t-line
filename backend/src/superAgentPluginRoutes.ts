import { Router } from 'express';
import http from 'http';
import { resolveSuperAgentCorePort } from './superAgentCorePort';
import { getSuperAgentServiceHeaders } from './superAgentAuth';

type CoreResult = { status: number; payload: any };

/**
 * Proxy one plugin API call to Core, keeping the upstream status and forwarding
 * the workspace header so enable/disable writes land in the right project list.
 */
function callCorePluginApi(
  pathName: string,
  method: 'GET' | 'POST' = 'GET',
  body?: unknown,
  workspace?: string,
  timeoutMs = 5000,
): Promise<CoreResult> {
  return new Promise((resolve) => {
    const url = `http://127.0.0.1:${resolveSuperAgentCorePort()}${pathName}`;
    const headers: Record<string, string> = getSuperAgentServiceHeaders();
    if (!headers.Authorization) {
      resolve({
        status: 503,
        payload: { success: false, error: 'SuperAgent service authentication is unavailable.' },
      });
      return;
    }
    headers['x-client-mode'] = 'tline';
    if (workspace) headers['x-workspace-path'] = workspace;

    const postData = body === undefined ? undefined : JSON.stringify(body);
    if (postData !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(Buffer.byteLength(postData));
    }

    const upstream = http.request(url, { method, headers, timeout: timeoutMs }, (resp) => {
      let responseBody = '';
      resp.on('data', (chunk) => { responseBody += chunk; });
      resp.on('end', () => {
        let payload: any = {};
        if (responseBody) {
          try {
            payload = JSON.parse(responseBody);
          } catch {
            payload = { success: false, error: 'Invalid response from SuperAgent Core.' };
          }
        }
        resolve({ status: resp.statusCode || 502, payload });
      });
    });
    upstream.on('error', () => resolve({
      status: 503,
      payload: { success: false, error: 'SuperAgent plugin API is unavailable.' },
    }));
    upstream.on('timeout', () => {
      upstream.destroy();
      resolve({
        status: 503,
        payload: { success: false, error: 'SuperAgent plugin API timed out.' },
      });
    });
    if (postData !== undefined) upstream.write(postData);
    upstream.end();
  });
}

function workspaceOf(req: any): string {
  return (req.headers['x-workspace-path'] as string) || (req.query.workspace as string) || '';
}

/** Plugin list, management actions, detail and logs, all proxied to Core. */
export function createSuperAgentPluginRouter(): Router {
  const router = Router();

  router.get('/plugins', async (req, res) => {
    const result = await callCorePluginApi('/api/plugins', 'GET', undefined, workspaceOf(req), 3000);
    if (result.status >= 400 || !Array.isArray(result.payload?.plugins)) {
      res.json({
        success: false,
        error: result.payload?.error || 'SuperAgent plugin API unavailable',
        plugins: [],
        staged: [],
        diagnostics: [],
      });
      return;
    }
    res.json(result.payload);
  });

  router.post('/plugins/:id/action', async (req, res) => {
    const result = await callCorePluginApi(
      `/api/plugins/${encodeURIComponent(req.params.id)}/action`,
      'POST',
      req.body,
      workspaceOf(req),
      6000,
    );
    res.status(result.status).json(result.payload);
  });

  router.get('/plugins/:id/logs', async (req, res) => {
    const requested = Number.parseInt(String(req.query.lines || '80'), 10);
    const lines = Math.max(1, Math.min(400, Number.isFinite(requested) ? requested : 80));
    const result = await callCorePluginApi(
      `/api/plugins/${encodeURIComponent(req.params.id)}/logs?lines=${lines}`,
      'GET',
      undefined,
      workspaceOf(req),
      4000,
    );
    res.status(result.status).json(result.payload);
  });

  router.get('/plugins/:id/ui', async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!id) {
      res.status(400).json({ success: false, error: 'Plugin id is required.' });
      return;
    }
    const result = await callCorePluginApi(
      `/api/plugins/${encodeURIComponent(id)}/ui`,
      'GET',
      undefined,
      workspaceOf(req),
      4000,
    );
    res.status(result.status).json(result.payload);
  });

  router.get('/plugins/:id', async (req, res) => {
    const result = await callCorePluginApi(
      `/api/plugins/${encodeURIComponent(req.params.id)}`,
      'GET',
      undefined,
      workspaceOf(req),
      4000,
    );
    res.status(result.status).json(result.payload);
  });

  return router;
}
