import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleRendererHeap, useRendererHeapSample } from '../useRendererHeap';
import type { TabRetentionSnapshot } from '../../services/tabRetentionTelemetry';

function setHeap(usedMb: number, limitMb: number): void {
  Object.defineProperty(performance, 'memory', {
    configurable: true,
    value: { usedJSHeapSize: usedMb * 1024 * 1024, jsHeapSizeLimit: limitMb * 1024 * 1024 },
  });
}

function clearHeap(): void {
  Reflect.deleteProperty(performance, 'memory');
}

let hidden = false;

beforeEach(() => {
  hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Reflect.deleteProperty(window, '__TLINE_TAB_RETENTION__');
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  clearHeap();
  Reflect.deleteProperty(document, 'hidden');
  Reflect.deleteProperty(window, '__TLINE_TAB_RETENTION__');
});

describe('renderer heap readout', () => {
  it('samples the live heap immediately and again on the interval', () => {
    setHeap(128, 4096);
    const { result } = renderHook(() => useRendererHeapSample(1_000));

    expect(result.current?.usedMb).toBe(128);
    expect(result.current?.limitMb).toBe(4096);

    setHeap(256, 4096);
    act(() => { vi.advanceTimersByTime(1_000); });

    expect(result.current?.usedMb).toBe(256);
  });

  it('does not sample while the document is hidden', () => {
    setHeap(128, 4096);
    const { result } = renderHook(() => useRendererHeapSample(1_000));

    hidden = true;
    setHeap(512, 4096);
    act(() => { vi.advanceTimersByTime(5_000); });

    expect(result.current?.usedMb).toBe(128);
  });

  it('returns null when the engine has no performance.memory', () => {
    clearHeap();
    const { result } = renderHook(() => useRendererHeapSample(1_000));
    expect(result.current).toBeNull();
    expect(sampleRendererHeap()).toBeNull();
  });

  it('carries the last retention snapshot next to the heap', () => {
    setHeap(96, 2048);
    const snapshot: TabRetentionSnapshot = {
      mounted: { file: 2, agent: 1, studio: 0, other: 0, total: 3 },
      evictedTotal: 4,
      lastEvictedIds: ['file-x'],
      lastEvictionAt: 1_700_000_000_000,
      jsHeapUsedMb: 96,
      jsHeapLimitMb: 2048,
    };
    (window as unknown as Record<string, unknown>).__TLINE_TAB_RETENTION__ = snapshot;

    expect(sampleRendererHeap()?.retention).toEqual(snapshot);
  });
});
