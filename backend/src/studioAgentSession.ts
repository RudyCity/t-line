/**
 * Studio agent session contract. A Studio editor chat uses its own Core agent
 * session and a Studio-only prompt/toolset, so long editor turns never share the
 * general assistant queue. The `studio-` prefix keeps the two namespaces apart:
 * a Studio connection can never adopt or abort a normal chat session.
 */

export type StudioAgentProfile = 'studio';

export const STUDIO_AGENT_SESSION_PREFIX = 'studio-';
const STUDIO_SESSION_ID = /^studio-[A-Za-z0-9][A-Za-z0-9._:-]{6,120}$/;

export function resolveStudioAgentProfile(raw: string | null | undefined): StudioAgentProfile | undefined {
  if (typeof raw !== 'string') return undefined;
  return raw.trim().toLowerCase() === 'studio' ? 'studio' : undefined;
}

export function isStudioAgentSessionId(sessionId: string | undefined): boolean {
  return typeof sessionId === 'string' && STUDIO_SESSION_ID.test(sessionId);
}

/** Returns a user-facing error when the pair is not a valid Studio request. */
export function validateStudioAgentProfileQuery(
  profile: StudioAgentProfile | undefined,
  sessionId: string | undefined
): string | null {
  if (!profile) return null;
  if (!isStudioAgentSessionId(sessionId)) {
    return `Studio agent connections require a sessionId starting with '${STUDIO_AGENT_SESSION_PREFIX}'.`;
  }
  return null;
}
