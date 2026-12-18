import { describe, expect, it } from 'vitest';
import {
  FILE_TAB_IDLE_EVICT_MS,
  RETENTION_SCAN_INTERVAL_MS,
  selectEvictableFileTabs,
  type RetentionTab,
} from '../useTabRetention';

const NOW = 1_700_000_000_000;

function mounted(...ids: string[]): Set<string> {
  return new Set(ids);
}

function stamps(entries: Record<string, number>): Map<string, number> {
  return new Map(Object.entries(entries));
}

const tabs: RetentionTab[] = [
  { id: 'file-active', type: 'file' },
  { id: 'file-idle', type: 'file' },
  { id: 'file-dirty', type: 'file' },
  { id: 'agent-idle', type: 'agent' },
  { id: 'studio-idle', type: 'studio' },
  { id: 'browser-idle', type: 'browser' },
  { id: 'file-never-active', type: 'file' },
];

describe('selectEvictableFileTabs', () => {
  it('evicts only a clean, mounted, inactive file tab past the idle budget', () => {
    const result = selectEvictableFileTabs({
      tabs,
      activeTabId: 'file-active',
      mountedIds: mounted('file-active', 'file-idle', 'file-dirty', 'agent-idle', 'studio-idle', 'browser-idle'),
      dirtyIds: new Set(['file-dirty']),
      lastActiveAt: stamps({
        'file-active': NOW,
        'file-idle': NOW - FILE_TAB_IDLE_EVICT_MS - 1,
        'file-dirty': NOW - FILE_TAB_IDLE_EVICT_MS - 1,
        'agent-idle': NOW - FILE_TAB_IDLE_EVICT_MS - 1,
        'studio-idle': NOW - FILE_TAB_IDLE_EVICT_MS - 1,
        'browser-idle': NOW - FILE_TAB_IDLE_EVICT_MS - 1,
      }),
      now: NOW,
    });

    expect(result).toEqual(['file-idle']);
  });

  it('keeps the active tab even when it has been open for longer than the budget', () => {
    const result = selectEvictableFileTabs({
      tabs: [{ id: 'file-a', type: 'file' }],
      activeTabId: 'file-a',
      mountedIds: mounted('file-a'),
      dirtyIds: new Set(),
      lastActiveAt: stamps({ 'file-a': NOW - FILE_TAB_IDLE_EVICT_MS * 5 }),
      now: NOW,
    });

    expect(result).toEqual([]);
  });

  it('never touches agent, studio or browser tabs, which own live state', () => {
    const result = selectEvictableFileTabs({
      tabs: [
        { id: 'agent-a', type: 'agent' },
        { id: 'studio-a', type: 'studio' },
        { id: 'browser-a', type: 'browser' },
      ],
      activeTabId: 'file-active',
      mountedIds: mounted('agent-a', 'studio-a', 'browser-a'),
      dirtyIds: new Set(),
      lastActiveAt: stamps({
        'agent-a': NOW - FILE_TAB_IDLE_EVICT_MS * 10,
        'studio-a': NOW - FILE_TAB_IDLE_EVICT_MS * 10,
        'browser-a': NOW - FILE_TAB_IDLE_EVICT_MS * 10,
      }),
      now: NOW,
    });

    expect(result).toEqual([]);
  });

  it('skips mounted tabs without an activation stamp instead of guessing', () => {
    const result = selectEvictableFileTabs({
      tabs: [{ id: 'file-restored', type: 'file' }],
      activeTabId: null,
      mountedIds: mounted('file-restored'),
      dirtyIds: new Set(),
      lastActiveAt: stamps({}),
      now: NOW,
    });

    expect(result).toEqual([]);
  });

  it('ignores tabs that are not currently mounted', () => {
    const result = selectEvictableFileTabs({
      tabs: [{ id: 'file-closed', type: 'file' }],
      activeTabId: null,
      mountedIds: mounted(),
      dirtyIds: new Set(),
      lastActiveAt: stamps({ 'file-closed': NOW - FILE_TAB_IDLE_EVICT_MS * 2 }),
      now: NOW,
    });

    expect(result).toEqual([]);
  });

  it('honours a custom idle budget', () => {
    const result = selectEvictableFileTabs({
      tabs: [{ id: 'file-a', type: 'file' }],
      activeTabId: null,
      mountedIds: mounted('file-a'),
      dirtyIds: new Set(),
      lastActiveAt: stamps({ 'file-a': NOW - 1_000 }),
      now: NOW,
      idleMs: 500,
    });

    expect(result).toEqual(['file-a']);
  });

  it('keeps the documented budgets sane', () => {
    expect(FILE_TAB_IDLE_EVICT_MS).toBe(600_000);
    expect(RETENTION_SCAN_INTERVAL_MS).toBe(60_000);
    expect(RETENTION_SCAN_INTERVAL_MS).toBeLessThan(FILE_TAB_IDLE_EVICT_MS);
  });
});
