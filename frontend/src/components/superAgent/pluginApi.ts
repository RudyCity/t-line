import type { PluginSnapshot, PluginUiView } from './pluginTypes';

export type AuthHeaders = () => Record<string, string>;

function workspaceQuery(workspace?: string): string {
  return workspace ? `?workspace=${encodeURIComponent(workspace)}` : '';
}

export async function fetchPlugins(getAuthHeader: AuthHeaders, workspace?: string): Promise<PluginSnapshot> {
  const response = await fetch(`/api/superagent/plugins${workspaceQuery(workspace)}`, {
    headers: getAuthHeader(),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  return {
    plugins: Array.isArray(data?.plugins) ? data.plugins : [],
    staged: Array.isArray(data?.staged) ? data.staged : [],
    diagnostics: Array.isArray(data?.diagnostics) ? data.diagnostics : [],
  };
}

export interface PluginLogPayload {
  lines: string[];
  matched: boolean;
}

export async function fetchPluginLogs(
  id: string,
  getAuthHeader: AuthHeaders,
  workspace?: string,
  lines = 40,
): Promise<PluginLogPayload> {
  const response = await fetch(
    `/api/superagent/plugins/${encodeURIComponent(id)}/logs?lines=${lines}${workspace ? `&workspace=${encodeURIComponent(workspace)}` : ''}`,
    { headers: getAuthHeader() },
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.success === false) {
    throw new Error(data?.error || `HTTP ${response.status}`);
  }
  return {
    lines: Array.isArray(data?.lines) ? data.lines : [],
    matched: data?.matched === true,
  };
}

/** Declarative UI panels a plugin contributes; inert data, rendered as-is. */
export async function fetchPluginUiViews(
  id: string,
  getAuthHeader: AuthHeaders,
  workspace?: string,
): Promise<PluginUiView[]> {
  const response = await fetch(
    `/api/superagent/plugins/${encodeURIComponent(id)}/ui${workspaceQuery(workspace)}`,
    { headers: getAuthHeader() },
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.success === false) {
    throw new Error(data?.error || `HTTP ${response.status}`);
  }
  return Array.isArray(data?.views) ? (data.views as PluginUiView[]) : [];
}

export interface PluginActionResult {
  ok: boolean;
  error?: string;
  body: Record<string, unknown>;
}

export async function runPluginAction(
  id: string,
  action: 'enable' | 'disable' | 'promote' | 'discard' | 'reload',
  getAuthHeader: AuthHeaders,
  workspace?: string,
): Promise<PluginActionResult> {
  const response = await fetch(
    `/api/superagent/plugins/${encodeURIComponent(id)}/action${workspaceQuery(workspace)}`,
    {
      method: 'POST',
      headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    },
  );
  const body = await response.json().catch(() => ({}));
  return {
    ok: response.ok && body?.success !== false,
    error: typeof body?.error === 'string' ? body.error : undefined,
    body,
  };
}
