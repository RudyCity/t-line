/**
 * Studio agent chat transport contract.
 *
 * The Studio editor assistant uses its own Core session (prefix `studio-`) and
 * the `studio` agent profile: a Studio-only system prompt and toolset running on
 * its own queue. It shares the Core runtime but never the general chat session.
 */

import { getAuthToken } from '../utils/tokenStorage';

export const STUDIO_AGENT_PROFILE = 'studio';
export const STUDIO_AGENT_SESSION_PREFIX = 'studio-';
const STORAGE_PREFIX = 'tline.studioAgentSession.v2.';

/** Stable per-project Studio conversation id. Survives reloads, never collides
 *  with a normal chat because the bridge requires the `studio-` prefix. A
 *  workspace-wide conversation is used only when no project is open. */
export function studioAgentSessionIdFor(
  workspace: string,
  projectId?: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage
): string {
  const trimmed = workspace.trim();
  if (!trimmed) throw new Error('Select a local workspace before opening the Studio agent');
  const key = STORAGE_PREFIX + trimmed + '::' + (projectId?.trim() || '@workspace');
  const existing = storage.getItem(key);
  if (existing && existing.startsWith(STUDIO_AGENT_SESSION_PREFIX)) return existing;
  const created = STUDIO_AGENT_SESSION_PREFIX + crypto.randomUUID();
  storage.setItem(key, created);
  return created;
}

export interface StudioAgentSocketTarget {
  url: string;
  token: string;
}

export function buildStudioAgentSocketTarget(
  workspace: string,
  sessionId: string,
  location: { protocol: string; host: string } = window.location
): StudioAgentSocketTarget {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let host = location.host;
  // The desktop shell serves the UI from :5773 and the bridge from :5779.
  if (host.endsWith(':5773')) host = host.slice(0, -5) + ':5779';
  const query = new URLSearchParams({
    workspace,
    agentMode: 'single',
    agentProfile: STUDIO_AGENT_PROFILE,
    sessionId,
  });
  return {
    url: `${protocol}//${host}/api/superagent?${query.toString()}`,
    token: getAuthToken() || '',
  };
}
