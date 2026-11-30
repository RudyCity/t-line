/**
 * Refresh cadence for the assistant panel's live browser mirror.
 *
 * Each frame is one CDP round trip plus a JPEG decode in the WebView, so the
 * interval is an explicit user choice rather than a hidden constant. Default is
 * balanced; `fast` halves the interval and roughly doubles the IPC traffic.
 */

export type PreviewIntervalId = 'fast' | 'balanced' | 'eco';

export interface PreviewIntervalOption {
  id: PreviewIntervalId;
  label: string;
  intervalMs: number;
}

export const PREVIEW_INTERVAL_OPTIONS: readonly PreviewIntervalOption[] = [
  { id: 'fast', label: '0.3s', intervalMs: 300 },
  { id: 'balanced', label: '0.55s', intervalMs: 550 },
  { id: 'eco', label: '1.2s', intervalMs: 1200 },
];

export const DEFAULT_PREVIEW_INTERVAL: PreviewIntervalId = 'balanced';

const STORAGE_KEY = 'tline-live-browser-interval';

function isIntervalId(value: unknown): value is PreviewIntervalId {
  return PREVIEW_INTERVAL_OPTIONS.some(option => option.id === value);
}

export function previewIntervalMs(id: PreviewIntervalId): number {
  return PREVIEW_INTERVAL_OPTIONS.find(option => option.id === id)?.intervalMs ?? 550;
}

export function readPreviewIntervalId(): PreviewIntervalId {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return isIntervalId(stored) ? stored : DEFAULT_PREVIEW_INTERVAL;
  } catch {
    return DEFAULT_PREVIEW_INTERVAL;
  }
}

export function writePreviewIntervalId(id: PreviewIntervalId): void {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    /* storage may be unavailable in hardened embeds */
  }
}

/** Measured frames per second over a rolling window, for honest live evidence. */
export class FrameRateMeter {
  private readonly windowMs: number;
  private timestamps: number[] = [];

  constructor(windowMs = 5000) {
    this.windowMs = windowMs;
  }

  record(at: number = Date.now()): void {
    this.timestamps.push(at);
    this.prune(at);
  }

  prune(at: number = Date.now()): void {
    const cutoff = at - this.windowMs;
    while (this.timestamps.length > 0 && this.timestamps[0] < cutoff) this.timestamps.shift();
  }

  fps(at: number = Date.now()): number {
    this.prune(at);
    if (this.timestamps.length < 2) return 0;
    const span = Math.max(1, at - this.timestamps[0]);
    return ((this.timestamps.length - 1) * 1000) / span;
  }

  reset(): void {
    this.timestamps = [];
  }
}
