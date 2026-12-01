import { describe, it, expect } from 'vitest';
import {
  canPollChecklist,
  reconcileSubagentSnapshot,
  selectSessionScopedAgents,
  type RawSubagentSnapshotEntry,
} from '../superAgentMonitorState';
import type { SubAgentItem } from '../SubAgentTerminalModal';

const agent = (overrides: Partial<SubAgentItem> & { id: string }): SubAgentItem => ({
  status: 'RUNNING',
  typeName: 'subagent',
  role: 'Researcher',
  ...overrides,
});

const snapshot = (overrides: Record<string, any> & { id: string }): RawSubagentSnapshotEntry => ({
  status: 'RUNNING',
  typeName: 'subagent',
  role: 'Researcher',
  ...overrides,
});

describe('reconcileSubagentSnapshot', () => {
  it('drops ids the registry snapshot no longer reports', () => {
    const next = reconcileSubagentSnapshot(
      [agent({ id: 'gone' }), agent({ id: 'alive' })],
      [snapshot({ id: 'alive', status: 'COMPLETED' })],
    );

    expect(next.map(item => item.id)).toEqual(['alive']);
    expect(next[0].status).toBe('COMPLETED');
  });

  it('keeps known logs and prompt for a matching id and takes the registry status', () => {
    const next = reconcileSubagentSnapshot(
      [agent({ id: 'a1', prompt: 'Audit bridge reconnect', logs: ['line one', 'line two'], startedAt: '2026-11-30T02:00:00Z' })],
      [snapshot({ id: 'a1', status: 'COMPLETED' })],
    );

    expect(next).toHaveLength(1);
    expect(next[0].status).toBe('COMPLETED');
    expect(next[0].prompt).toBe('Audit bridge reconnect');
    expect(next[0].logs).toEqual(['line one', 'line two']);
    expect(next[0].startedAt).toBe('2026-11-30T02:00:00Z');
  });

  it('clears the list for an empty registry snapshot', () => {
    expect(reconcileSubagentSnapshot([agent({ id: 'a1' })], [])).toEqual([]);
  });

  it('ignores entries without a non-empty string id', () => {
    const next = reconcileSubagentSnapshot([], [
      { role: 'no id' },
      { id: '', role: 'empty id' },
      { id: 42, role: 'numeric id' },
      snapshot({ id: 'valid', role: 'Engineer' }),
    ]);

    expect(next.map(item => item.id)).toEqual(['valid']);
  });

  it('orders agents by the registry snapshot', () => {
    const next = reconcileSubagentSnapshot(
      [agent({ id: 'first' }), agent({ id: 'second' })],
      [snapshot({ id: 'second' }), snapshot({ id: 'first' })],
    );

    expect(next.map(item => item.id)).toEqual(['second', 'first']);
  });
});

describe('selectSessionScopedAgents', () => {
  it('filters an ownership snapshot to the active session and drops foreign entries', () => {
    const result = selectSessionScopedAgents(
      [
        snapshot({ id: 'own', sessionId: 'sess-a' }),
        snapshot({ id: 'foreign', sessionId: 'sess-b' }),
        { sessionId: 'sess-a' },
      ],
      'sess-a',
      new Set(['own', 'foreign']),
    );

    expect(result.ownership).toBe(true);
    expect(result.agents.map(entry => entry.id)).toEqual(['own']);
  });

  it('falls back to observed ids for a legacy snapshot without sessionId', () => {
    const result = selectSessionScopedAgents(
      [snapshot({ id: 'observed' }), snapshot({ id: 'unseen' }), { role: 'no id' }],
      'sess-a',
      new Set(['observed']),
    );

    expect(result.ownership).toBe(false);
    expect(result.agents.map(entry => entry.id)).toEqual(['observed']);
  });

  it('keeps active-session and observed unowned entries in a mixed snapshot', () => {
    const result = selectSessionScopedAgents(
      [
        snapshot({ id: 'own', sessionId: 'sess-a' }),
        snapshot({ id: 'foreign', sessionId: 'sess-b' }),
        snapshot({ id: 'unowned-observed' }),
        snapshot({ id: 'unowned-unseen' }),
      ],
      'sess-a',
      new Set(['unowned-observed', 'foreign']),
    );

    expect(result.ownership).toBe(true);
    expect(result.agents.map(entry => entry.id)).toEqual(['own', 'unowned-observed']);
  });

  it('never admits a foreign agent through any ownership path', () => {
    const result = selectSessionScopedAgents(
      [
        snapshot({ id: 'foreign-owned', sessionId: 'sess-b' }),
        snapshot({ id: 'foreign-unowned' }),
        snapshot({ id: 'own', sessionId: 'sess-a' }),
      ],
      'sess-a',
      // A foreign session id cannot be observed for this chat, so only the
      // owned entry can pass; the unowned foreign id is unobserved.
      new Set(['foreign-owned']),
    );

    expect(result.agents.map(entry => entry.id)).toEqual(['own']);
  });

  it('returns no agents when there is no active session id', () => {
    const ownership = selectSessionScopedAgents(
      [snapshot({ id: 'own', sessionId: 'sess-a' })],
      '',
      new Set(['own']),
    );
    const legacy = selectSessionScopedAgents([snapshot({ id: 'own' })], '', new Set(['own']));

    expect(ownership.agents).toEqual([]);
    expect(legacy.agents).toEqual([]);
  });
});

describe('canPollChecklist', () => {
  it('requires both an active session id and a registered session', () => {
    expect(canPollChecklist('', false)).toBe(false);
    expect(canPollChecklist('sess-a', false)).toBe(false);
    expect(canPollChecklist('', true)).toBe(false);
    expect(canPollChecklist('sess-a', true)).toBe(true);
  });
});
