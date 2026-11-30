/**
 * Pure reconciliation for the SuperAgent monitor snapshot.
 *
 * `/api/superagent/instances` is a workspace-wide registry snapshot. Every
 * response must be treated as authoritative: an agent that disappeared from
 * the snapshot (finished, replaced, or from a stale Core process) must not
 * linger in the monitor as a ghost row. Callers that need session scoping
 * restrict the input to the ids they already track for that session.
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
