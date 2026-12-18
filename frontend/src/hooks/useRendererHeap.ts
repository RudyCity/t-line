import { useEffect, useState } from 'react';
import {
  getRendererHeapMb,
  getTabRetentionSnapshot,
  type TabRetentionSnapshot,
} from '../services/tabRetentionTelemetry';

/** Matches the backend/desktop stats cadence closely enough to read as one panel. */
export const RENDERER_HEAP_SAMPLE_MS = 10_000;

export interface RendererHeapState {
  usedMb: number;
  limitMb: number;
  retention: TabRetentionSnapshot | null;
}

/**
 * One reading of the renderer's JS heap plus the last published retention
 * snapshot. Returns null in engines without `performance.memory` (jsdom, tests),
 * so callers can simply not render the readout.
 */
export function sampleRendererHeap(): RendererHeapState | null {
  const heap = getRendererHeapMb();
  if (!heap) return null;
  return {
    usedMb: heap.usedMb,
    limitMb: heap.limitMb,
    retention: getTabRetentionSnapshot(),
  };
}

function sameReading(a: RendererHeapState, b: RendererHeapState): boolean {
  return (
    Math.round(a.usedMb) === Math.round(b.usedMb) &&
    a.limitMb === b.limitMb &&
    a.retention?.evictedTotal === b.retention?.evictedTotal &&
    a.retention?.mounted.total === b.retention?.mounted.total &&
    a.retention?.mounted.file === b.retention?.mounted.file
  );
}

/**
 * Samples the renderer heap on an interval and on visibility restore, skipping
 * work while the document is hidden. It only commits a new reading when a
 * displayed number actually changed, so an idle footer does not re-render.
 */
export function useRendererHeapSample(intervalMs: number = RENDERER_HEAP_SAMPLE_MS): RendererHeapState | null {
  const [sample, setSample] = useState<RendererHeapState | null>(() => sampleRendererHeap());

  useEffect(() => {
    const tick = () => {
      if (document.hidden) return;
      const next = sampleRendererHeap();
      if (!next) {
        setSample(previous => (previous === null ? previous : null));
        return;
      }
      setSample(previous => (previous && sameReading(previous, next) ? previous : next));
    };
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', tick);
    tick();
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [intervalMs]);

  return sample;
}
