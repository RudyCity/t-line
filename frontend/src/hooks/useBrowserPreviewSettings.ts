import { useCallback, useState } from 'react';
import {
  PREVIEW_INTERVAL_OPTIONS,
  previewIntervalMs,
  readPreviewIntervalId,
  writePreviewIntervalId,
  type PreviewIntervalId,
} from '../services/browserPreviewSettings';

/** User-chosen mirror cadence, persisted across sessions. */
export function useBrowserPreviewSettings(): {
  intervalId: PreviewIntervalId;
  intervalMs: number;
  setIntervalId: (id: PreviewIntervalId) => void;
  cycleInterval: () => void;
} {
  const [intervalId, setIntervalIdState] = useState<PreviewIntervalId>(readPreviewIntervalId);

  const setIntervalId = useCallback((id: PreviewIntervalId) => {
    setIntervalIdState(id);
    writePreviewIntervalId(id);
  }, []);

  const cycleInterval = useCallback(() => {
    setIntervalIdState(current => {
      const index = PREVIEW_INTERVAL_OPTIONS.findIndex(option => option.id === current);
      const next = PREVIEW_INTERVAL_OPTIONS[(index + 1) % PREVIEW_INTERVAL_OPTIONS.length];
      writePreviewIntervalId(next.id);
      return next.id;
    });
  }, []);

  return { intervalId, intervalMs: previewIntervalMs(intervalId), setIntervalId, cycleInterval };
}
