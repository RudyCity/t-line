/**
 * Read-only retention telemetry for the desktop WebView.
 *
 * The memory investigation could only be answered from Task Manager, which
 * lumps six WebView2 processes together and cannot say whether an idle file tab
 * was ever released. This module publishes a small snapshot that proves the
 * retention policy ran:
 *
 *   window.__TLINE_TAB_RETENTION__
 *
 * It reports how many deferred tabs are still mounted per type, how many tabs
 * the policy has evicted, when that last happened, and the renderer's own JS
 * heap when the engine exposes `performance.memory` (Chromium/WebView2 does,
 * jsdom does not). No DOM is touched and nothing is rendered, so the numbers
 * cost nothing while idle.
 */
export interface TabRetentionSnapshot {
  mounted: {
    file: number;
    agent: number;
    studio: number;
    other: number;
    total: number;
  };
  evictedTotal: number;
  lastEvictedIds: string[];
  lastEvictionAt: number | null;
  jsHeapUsedMb: number | null;
  jsHeapLimitMb: number | null;
}

let evictedTotal = 0;
let lastEvictedIds: string[] = [];
let lastEvictionAt: number | null = null;

interface PerformanceMemory {
  usedJSHeapSize: number;
  jsHeapSizeLimit: number;
}

function readHeap(): { usedMb: number; limitMb: number } | null {
  const memory = (performance as unknown as { memory?: PerformanceMemory }).memory;
  if (!memory || typeof memory.usedJSHeapSize !== 'number' || typeof memory.jsHeapSizeLimit !== 'number') {
    return null;
  }
  return {
    usedMb: Number((memory.usedJSHeapSize / (1024 * 1024)).toFixed(1)),
    limitMb: Number((memory.jsHeapSizeLimit / (1024 * 1024)).toFixed(1)),
  };
}

/**
 * Live renderer heap, independent of the last snapshot publication. The footer
 * samples this directly because the published snapshot only refreshes when the
 * tab list changes.
 */
export function getRendererHeapMb(): { usedMb: number; limitMb: number } | null {
  return readHeap();
}

/** Record one policy decision. Called right before the tabs are unmounted. */
export function recordTabEviction(ids: readonly string[], now: number = Date.now()): void {
  if (ids.length === 0) return;
  evictedTotal += ids.length;
  lastEvictedIds = [...ids];
  lastEvictionAt = now;
}

export function buildTabRetentionSnapshot(
  tabs: readonly { id: string; type: string }[],
  mountedIds: ReadonlySet<string>,
): TabRetentionSnapshot {
  const mounted = { file: 0, agent: 0, studio: 0, other: 0, total: 0 };
  for (const tab of tabs) {
    if (!mountedIds.has(tab.id)) continue;
    mounted.total += 1;
    if (tab.type === 'file' || tab.type === 'agent' || tab.type === 'studio') mounted[tab.type] += 1;
    else mounted.other += 1;
  }
  const heap = readHeap();
  return {
    mounted,
    evictedTotal,
    lastEvictedIds,
    lastEvictionAt,
    jsHeapUsedMb: heap?.usedMb ?? null,
    jsHeapLimitMb: heap?.limitMb ?? null,
  };
}

/** Publish the snapshot on the window so it is readable without DevTools APIs. */
export function publishTabRetentionSnapshot(
  tabs: readonly { id: string; type: string }[],
  mountedIds: ReadonlySet<string>,
): TabRetentionSnapshot {
  const snapshot = buildTabRetentionSnapshot(tabs, mountedIds);
  (window as unknown as Record<string, unknown>).__TLINE_TAB_RETENTION__ = snapshot;
  return snapshot;
}

export function getTabRetentionSnapshot(): TabRetentionSnapshot | null {
  const value = (window as unknown as Record<string, unknown>).__TLINE_TAB_RETENTION__;
  return value ? (value as TabRetentionSnapshot) : null;
}

/** Test-only: module state is process-wide, so suites must reset it. */
export function resetTabRetentionTelemetry(): void {
  evictedTotal = 0;
  lastEvictedIds = [];
  lastEvictionAt = null;
}
