import { describe, it, expect } from 'vitest';
import { reconcileSubagentSnapshot, type RawSubagentSnapshotEntry } from '../superAgentMonitorState';
import type { SubAgentItem } from '../SubAgentTerminalModal';

const agent = (overrides: Partial<SubAgentItem> & { id: string }): SubAgentItem => ({
  status: 'RUNNING',
  typeName: 'subagent',
  role: 'Researcher',
  ...overrides,
});

const snapshot = (overrides: Partial<SubAgentItem> & { id: string }): RawSubagentSnapshotEntry => ({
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
