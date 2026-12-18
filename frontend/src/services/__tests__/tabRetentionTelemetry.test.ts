import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildTabRetentionSnapshot,
  getTabRetentionSnapshot,
  publishTabRetentionSnapshot,
  recordTabEviction,
  resetTabRetentionTelemetry,
  type TabRetentionSnapshot,
} from '../tabRetentionTelemetry';

const tabs = [
  { id: 'file-a', type: 'file' },
  { id: 'file-b', type: 'file' },
  { id: 'agent-a', type: 'agent' },
  { id: 'studio-a', type: 'studio' },
  { id: 'grid-a', type: 'grid' },
  { id: 'file-closed', type: 'file' },
];

beforeEach(() => {
  resetTabRetentionTelemetry();
  delete (window as unknown as Record<string, unknown>).__TLINE_TAB_RETENTION__;
  vi.restoreAllMocks();
});

describe('tab retention telemetry', () => {
  it('counts only mounted tabs, split by type', () => {
    const snapshot = buildTabRetentionSnapshot(tabs, new Set(['file-a', 'file-b', 'agent-a', 'studio-a', 'grid-a']));

    expect(snapshot.mounted).toEqual({ file: 2, agent: 1, studio: 1, other: 1, total: 5 });
  });

  it('accumulates evictions and keeps the last batch', () => {
    recordTabEviction(['file-a'], 1_000);
    recordTabEviction(['file-b', 'file-c'], 2_000);

    const snapshot = buildTabRetentionSnapshot(tabs, new Set());
    expect(snapshot.evictedTotal).toBe(3);
    expect(snapshot.lastEvictedIds).toEqual(['file-b', 'file-c']);
    expect(snapshot.lastEvictionAt).toBe(2_000);
  });

  it('ignores an empty eviction batch so the last real decision stays visible', () => {
    recordTabEviction(['file-a'], 1_000);
    recordTabEviction([], 2_000);

    const snapshot = buildTabRetentionSnapshot(tabs, new Set());
    expect(snapshot.evictedTotal).toBe(1);
    expect(snapshot.lastEvictionAt).toBe(1_000);
  });

  it('reports null heap numbers when the engine does not expose performance.memory', () => {
    const snapshot = buildTabRetentionSnapshot(tabs, new Set());
    expect(snapshot.jsHeapUsedMb).toBeNull();
    expect(snapshot.jsHeapLimitMb).toBeNull();
  });

  it('reports the renderer heap when performance.memory is available', () => {
    Object.defineProperty(performance, 'memory', {
      configurable: true,
      value: { usedJSHeapSize: 128 * 1024 * 1024, jsHeapSizeLimit: 4096 * 1024 * 1024 },
    });

    const snapshot = buildTabRetentionSnapshot(tabs, new Set());

    expect(snapshot.jsHeapUsedMb).toBe(128);
    expect(snapshot.jsHeapLimitMb).toBe(4096);
  });

  it('publishes and reads back the snapshot on the window', () => {
    recordTabEviction(['file-a'], 5_000);

    const published = publishTabRetentionSnapshot(tabs, new Set(['agent-a']));
    const readBack = getTabRetentionSnapshot() as TabRetentionSnapshot;

    expect(published.mounted.agent).toBe(1);
    expect(readBack).toEqual(published);
    expect(readBack.evictedTotal).toBe(1);
  });
});
