import http from 'http';
import { resolveSuperAgentCorePort } from './superAgentCorePort';
import { getSuperAgentServiceHeaders } from './superAgentAuth';
import { resolveSuperAgentAgentMode } from './superAgentAgentMode';
import type { CoreInitResponse } from './superAgentSessionLifecycle';

/**
 * HTTP helpers for the authenticated T-Line Core API: session init, the shared
 * JSON POST used by every outbound chat/tool-ish action handled outside
 * superAgentRoutes.ts, and the read-only session status probe for reconnect.
 *
 * Every call targets the selected Core port and never retries a write.
 */

export async function initializeSuperAgentSession(
  workspacePath: string,
  mode: string,
  sessionId?: string,
  timeoutMs: number = 15000,
  agentProfile?: 'studio',
  browserTimeZone?: string,
): Promise<CoreInitResponse> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (response: CoreInitResponse): void => {
      if (settled) return;
      settled = true;
      resolve(response);
    };

    const initPayload: any = {
      workspace: workspacePath,
      mode: resolveSuperAgentAgentMode(mode),
      clientMode: 'tline'
    };
    if (sessionId) {
      initPayload.sessionId = sessionId;
    }
    if (agentProfile) {
      initPayload.agentProfile = agentProfile;
    }
    // Stored by Core on the session, so a first turn that arrives without its
    // own zone still renders "now" in the user's zone.
    if (browserTimeZone) {
      initPayload.browserTimeZone = browserTimeZone;
    }
    const postData = JSON.stringify(initPayload);

    const req = http.request({
      hostname: '127.0.0.1',
      port: resolveSuperAgentCorePort(),
      path: '/api/init',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
        'x-workspace-path': workspacePath,
        'x-client-mode': 'tline',
        ...getSuperAgentServiceHeaders()
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          // Core reports the owning workspace in `workspace` on a 409 binding
          // rejection. Normalize it once so callers never have to guess which
          // field carries the owner.
          const boundWorkspace = typeof parsed?.boundWorkspace === 'string'
            ? parsed.boundWorkspace
            : (parsed?.code === 'SESSION_BOUND_ELSEWHERE' && typeof parsed?.workspace === 'string'
                ? parsed.workspace
                : undefined);
          settle({
            ...parsed,
            ...(boundWorkspace ? { boundWorkspace } : {}),
            statusCode: res.statusCode,
          });
        } catch {
          settle({ success: false, statusCode: res.statusCode, error: 'Malformed init response' });
        }
      });
    });

    // A Core that accepts the socket but never answers used to leave the
    // session in INIT_IN_PROGRESS forever: no READY, no error, no retry, and
    // the console waited behind "agent session not ready" with no explanation.
    // Report a retryable failure instead so the bridge's backoff can recover.
    req.setTimeout(Math.max(1, timeoutMs), () => {
      req.destroy();
      settle({
        success: false,
        statusCode: 503,
        error: `SuperAgent Core did not answer /api/init within ${timeoutMs}ms`,
      });
    });

    req.on('error', (err) => settle({ success: false, error: err?.message || String(err) }));
    req.write(postData);
    req.end();
  });
}

export function sendSuperAgentRequest(pathName: string, payload: any, workspacePath: string, timeoutMs: number = 30000): Promise<any> {
  return new Promise((resolve, reject) => {
    const postData = JSON.stringify(payload);
    const req = http.request({
      hostname: '127.0.0.1',
      port: resolveSuperAgentCorePort(),
      path: `${pathName}?workspace=${encodeURIComponent(workspacePath)}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
        'x-workspace-path': workspacePath,
        'x-client-mode': 'tline',
        ...(typeof payload?.sessionId === 'string' ? { 'x-session-id': payload.sessionId } : {}),
        ...getSuperAgentServiceHeaders()
      },
      timeout: timeoutMs
    }, (res) => {
      const statusCode = res.statusCode || 0;
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        // Detect HTML error pages (e.g. proxy 404/502 returning <!doctype html>)
        const trimmed = body.trim().toLowerCase();
        if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
          resolve({ error: `SuperAgent server returned an HTML error page (HTTP ${statusCode}). The server may not be running or the endpoint is unreachable.` });
          return;
        }

        // Non-2xx status code
        if (statusCode < 200 || statusCode >= 300) {
          try {
            const parsed = JSON.parse(body);
            const boundWorkspace = typeof parsed.boundWorkspace === 'string'
              ? parsed.boundWorkspace
              : (parsed.code === 'SESSION_BOUND_ELSEWHERE' && typeof parsed.workspace === 'string'
                  ? parsed.workspace
                  : undefined);
            resolve({ error: parsed.error || parsed.message || `SuperAgent server returned HTTP ${statusCode}`,
              statusCode, code: typeof parsed.code === 'string' ? parsed.code : undefined,
              ...(boundWorkspace ? { boundWorkspace } : {}),
              requiresExplicitResume: parsed.requiresExplicitResume === true,
              automaticChatReplayAllowed: false });
          } catch {
            resolve({ error: `SuperAgent server returned HTTP ${statusCode}: ${body.slice(0, 200)}`, statusCode });
          }
          return;
        }

        try {
          const parsed = JSON.parse(body);
          resolve(parsed);
        } catch {
          resolve({ error: `Invalid response from SuperAgent server: ${body.slice(0, 200)}` });
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`Request to ${pathName} timed out after ${timeoutMs}ms`));
    });

    req.on('error', (err) => reject(err));
    req.write(postData);
    req.end();
  });
}

// Read-only health query for one already-bound session. This never uses chat or
// init and never changes Core owner/session affinity.
export async function readCoreSessionForReconnect(sessionId: string, workspacePath: string):
    Promise<{ statusCode: number; code?: string }> {
  return new Promise(resolve => {
    const pathName = '/api/status?sessionId=' + encodeURIComponent(sessionId) +
      '&workspace=' + encodeURIComponent(workspacePath);
    const request = http.request({
      host: '127.0.0.1', port: resolveSuperAgentCorePort(), method: 'GET', path: pathName,
      timeout: 2200, headers: {
        'x-client-mode': 'tline', 'x-workspace-path': workspacePath,
        ...getSuperAgentServiceHeaders()
      },
    }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        body += chunk;
        if (body.length > 4096) request.destroy();
      });
      response.once('end', () => {
        let code: string | undefined;
        try { const data = JSON.parse(body); if (typeof data?.code === 'string') code = data.code; }
        catch {}
        resolve({ statusCode: response.statusCode || 0, code });
      });
    });
    request.once('timeout', () => request.destroy());
    request.once('error', () => resolve({ statusCode: 0 }));
    request.end();
  });
}
