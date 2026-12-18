import { useCallback, useEffect, useRef } from 'react';
import { publishTabRetentionSnapshot, recordTabEviction } from '../services/tabRetentionTelemetry';

/**
 * Idle retention policy for mounted file tabs.
 *
 * File, Studio, agent and browser tabs are mounted on first activation and then
 * kept alive with `display: none` so switching stays instant. For editors that
 * is the right trade (a remount would reload the file and drop the viewport),
 * but a long session can accumulate dozens of forgotten read-only previews,
 * each holding a Monaco model, a decoded PDF or a video buffer.
 *
 * The policy therefore evicts only *clean* file tabs that have been inactive
 * for a while. Dirty tabs stay mounted so unsaved edits cannot be lost, and
 * agent/Studio/browser tabs are never touched: they own live sockets, native
 * webviews and Core-backed editing state that a remount would destroy.
 */
export const FILE_TAB_IDLE_EVICT_MS = 10 * 60 * 1000;

/** How often the idle scan runs. One minute is finer than the 10 minute budget. */
export const RETENTION_SCAN_INTERVAL_MS = 60 * 1000;

export interface RetentionTab {
  id: string;
  type: string;
}

export interface EvictionInput {
  tabs: readonly RetentionTab[];
  activeTabId: string | null;
  mountedIds: ReadonlySet<string>;
  dirtyIds: ReadonlySet<string>;
  /** Last time each tab was the active tab. Tabs without a stamp are skipped. */
  lastActiveAt: ReadonlyMap<string, number>;
  now: number;
  idleMs?: number;
}

/**
 * Pure decision function: which mounted file tabs may be unmounted right now.
 * Anything it cannot prove safe (no timestamp, dirty, active, non-file) stays.
 */
export function selectEvictableFileTabs({
  tabs,
  activeTabId,
  mountedIds,
  dirtyIds,
  lastActiveAt,
  now,
  idleMs = FILE_TAB_IDLE_EVICT_MS,
}: EvictionInput): string[] {
  return tabs
    .filter(tab => tab.type === 'file')
    .filter(tab => tab.id !== activeTabId)
    .filter(tab => mountedIds.has(tab.id))
    .filter(tab => !dirtyIds.has(tab.id))
    .filter(tab => {
      const seenAt = lastActiveAt.get(tab.id);
      return typeof seenAt === 'number' && now - seenAt >= idleMs;
    })
    .map(tab => tab.id);
}

export type DirtyChangeHandler = (tabId: string, dirty: boolean) => void;

export interface UseFileTabRetentionOptions {
  tabs: readonly RetentionTab[];
  activeTabId: string | null;
  /** Currently mounted deferred tabs (file/agent/studio). */
  mountedIds: ReadonlySet<string>;
  setMountedIds: (update: (previous: Set<string>) => Set<string>) => void;
  idleMs?: number;
  scanIntervalMs?: number;
}

/**
 * Owns the whole retention loop for deferred tabs:
 * - drops mounted ids for tabs that were closed,
 * - remembers when each tab was last active,
 * - evicts idle clean file tabs through `setMountedIds`,
 * - returns the stable handler an editor calls to report unsaved edits.
 */
export function useFileTabRetention({
  tabs,
  activeTabId,
  mountedIds,
  setMountedIds,
  idleMs = FILE_TAB_IDLE_EVICT_MS,
  scanIntervalMs = RETENTION_SCAN_INTERVAL_MS,
}: UseFileTabRetentionOptions): DirtyChangeHandler {
  const lastActiveAtRef = useRef<Map<string, number>>(new Map());
  const dirtyIdsRef = useRef<Set<string>>(new Set());
  const tabsRef = useRef<readonly RetentionTab[]>(tabs);
  const activeTabIdRef = useRef<string | null>(activeTabId);
  const mountedIdsRef = useRef<ReadonlySet<string>>(mountedIds);
  const setMountedIdsRef = useRef(setMountedIds);

  tabsRef.current = tabs;
  activeTabIdRef.current = activeTabId;
  mountedIdsRef.current = mountedIds;
  setMountedIdsRef.current = setMountedIds;

  useEffect(() => {
    if (!activeTabId) return;
    lastActiveAtRef.current.set(activeTabId, Date.now());
  }, [activeTabId]);

  useEffect(() => {
    const available = new Set(tabs.map(tab => tab.id));
    for (const id of Array.from(lastActiveAtRef.current.keys())) {
      if (!available.has(id)) lastActiveAtRef.current.delete(id);
    }
    for (const id of Array.from(dirtyIdsRef.current)) {
      if (!available.has(id)) dirtyIdsRef.current.delete(id);
    }
    setMountedIdsRef.current(previous => {
      const next = new Set([...previous].filter(id => available.has(id)));
      return next.size === previous.size ? previous : next;
    });
  }, [tabs]);

  // Publish mounted-tab counts and the last eviction on the window so the
  // policy can be verified without Task Manager (see tabRetentionTelemetry).
  useEffect(() => {
    publishTabRetentionSnapshot(tabs, mountedIds);
  }, [tabs, mountedIds]);

  useEffect(() => {
    const scan = () => {
      const evictable = selectEvictableFileTabs({
        tabs: tabsRef.current,
        activeTabId: activeTabIdRef.current,
        mountedIds: mountedIdsRef.current,
        dirtyIds: dirtyIdsRef.current,
        lastActiveAt: lastActiveAtRef.current,
        now: Date.now(),
        idleMs,
      });
      if (evictable.length === 0) return;
      recordTabEviction(evictable);
      console.info('[tab-retention] evicted idle file tabs:', evictable.join(', '));
      setMountedIdsRef.current(previous => {
        let changed = false;
        const next = new Set(previous);
        for (const id of evictable) {
          if (next.delete(id)) changed = true;
        }
        return changed ? next : previous;
      });
    };
    const timer = window.setInterval(scan, scanIntervalMs);
    return () => window.clearInterval(timer);
  }, [idleMs, scanIntervalMs]);

  return useCallback<DirtyChangeHandler>((tabId, dirty) => {
    if (dirty) dirtyIdsRef.current.add(tabId);
    else dirtyIdsRef.current.delete(tabId);
  }, []);
}
