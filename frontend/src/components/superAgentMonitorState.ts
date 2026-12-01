/**
 * Pure reconciliation for the SuperAgent monitor snapshot.
 *
 * `/api/superagent/instances` is a workspace-wide registry snapshot. Every
 * response must be treated as authoritative: an agent that disappeared from
 * the snapshot (finished, replaced, or from a stale Core process) must not
 * linger in the monitor as a ghost row. Callers that need session scoping
 * first narrow the snapshot with `selectSessionScopedAgents`.
 */
import type { SubAgentItem } from './SubAgentTerminalModal';

export type RawSubagentSnapshotEntry = Record<string, any>;

function nonEmptyString(value: unknown, fallback?: string): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function timestampString(value: unknown, fallback?: string): string | undefined {
  if (typeof value === 'string' && value.length > 0) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
  return fallback;
}

function mergeAgent(known: SubAgentItem | undefined, raw: RawSubagentSnapshotEntry): SubAgentItem {
  const typeName = nonEmptyString(raw.typeName, known?.typeName);
  return {
    id: raw.id,
    typeName: typeName || 'subagent',
    role: nonEmptyString(raw.role, known?.role) || typeName || 'Agent',
    status: nonEmptyString(raw.status, known?.status) || 'RUNNING',
    prompt: nonEmptyString(raw.prompt, known?.prompt),
    result: nonEmptyString(raw.result, known?.result),
    logs: Array.isArray(raw.logs)
      ? raw.logs.filter((line: unknown): line is string => typeof line === 'string')
      : known?.logs ? [...known.logs] : undefined,
    startedAt: timestampString(raw.startedAt, known?.startedAt),
    completedAt: timestampString(raw.completedAt, known?.completedAt),
    model: nonEmptyString(raw.model, known?.model),
  };
}

/**
 * Build the monitored agent list from an authoritative registry snapshot.
 * Entries are ordered by the snapshot, matching ids keep fields the registry
 * does not repeat (logs, prompt, startedAt, model, ...), and an empty snapshot
 * clears the list.
 */
export function reconcileSubagentSnapshot(
  previous: SubAgentItem[],
  rawAgents: RawSubagentSnapshotEntry[],
): SubAgentItem[] {
  if (rawAgents.length === 0) return [];
  const previousById = new Map(previous.map(agent => [agent.id, agent]));
  const seen = new Set<string>();
  const next: SubAgentItem[] = [];
  for (const raw of rawAgents) {
    if (!raw || typeof raw.id !== 'string' || raw.id.length === 0 || seen.has(raw.id)) continue;
    seen.add(raw.id);
    next.push(mergeAgent(previousById.get(raw.id), raw));
  }
  return next;
}

export interface SessionScopedAgents {
  agents: RawSubagentSnapshotEntry[];
  ownership: boolean;
}

/**
 * Select the registry entries owned by the active chat.
 *
 * Ownership is evaluated per entry. A Core that reports `sessionId` on an
 * entry is authoritative for that entry: it is eligible only when the id
 * matches the active chat, so another chat's agent can never be discovered
 * into this chat's TASKS widget. An entry that does not report `sessionId`
 * yet (older Core, or a fresh instance whose parent session is not filled in)
 * is eligible only when this chat already observed it through session-scoped
 * WS events. Entries without a usable id are always dropped. `ownership`
 * reports whether the snapshot carried any session ownership at all; it is
 * diagnostic only and never widens or narrows the per-entry decision.
 */
export function selectSessionScopedAgents(
  rawAgents: RawSubagentSnapshotEntry[],
  activeSessionId: string,
  observedIds: ReadonlySet<string>,
): SessionScopedAgents {
  const ownership = rawAgents.some(
    entry => typeof entry?.sessionId === 'string' && entry.sessionId.length > 0,
  );
  if (!activeSessionId) return { agents: [], ownership };
  const agents = rawAgents.filter(entry => {
    if (!entry || typeof entry.id !== 'string' || entry.id.length === 0) return false;
    const owned = typeof entry.sessionId === 'string' && entry.sessionId.length > 0;
    if (owned) return entry.sessionId === activeSessionId;
    return observedIds.has(entry.id);
  });
  return { agents, ownership };
}

/**
 * Whether the checklist poll may ask Core for this session's task file.
 *
 * Newer Core fails closed for an unresolved session id, so a registered
 * session is the normal case. The registered gate stays as defence-in-depth
 * for older Cores that answer with any same-workspace session (or the
 * workspace checklist) when they cannot resolve the id.
 */
export function canPollChecklist(activeSessionId: string, sessionRegistered: boolean): boolean {
  return Boolean(activeSessionId) && sessionRegistered;
}
