import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PREVIEW_INTERVAL,
  FrameRateMeter,
  PREVIEW_INTERVAL_OPTIONS,
  previewIntervalMs,
  readPreviewIntervalId,
  writePreviewIntervalId,
} from '../browserPreviewSettings';

describe('browserPreviewSettings', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('offers ordered cadence options with a balanced default', () => {
    expect(PREVIEW_INTERVAL_OPTIONS.map(option => option.intervalMs)).toEqual([300, 550, 1200]);
    expect(DEFAULT_PREVIEW_INTERVAL).toBe('balanced');
    expect(previewIntervalMs('fast')).toBe(300);
    expect(previewIntervalMs('balanced')).toBe(550);
    expect(previewIntervalMs('eco')).toBe(1200);
  });

  it('round-trips the chosen cadence through storage', () => {
    writePreviewIntervalId('fast');
    expect(readPreviewIntervalId()).toBe('fast');
    writePreviewIntervalId('eco');
    expect(readPreviewIntervalId()).toBe('eco');
  });

  it('falls back to the default for unknown or corrupt storage', () => {
    localStorage.setItem('tline-live-browser-interval', 'turbo');
    expect(readPreviewIntervalId()).toBe(DEFAULT_PREVIEW_INTERVAL);
  });
});

describe('FrameRateMeter', () => {
  it('reports zero until two frames arrive', () => {
    const meter = new FrameRateMeter(5000);
    expect(meter.fps(1000)).toBe(0);
    meter.record(1000);
    expect(meter.fps(1000)).toBe(0);
  });

  it('reports the measured rate inside the window', () => {
    const meter = new FrameRateMeter(5000);
    for (const at of [1000, 1500, 2000, 2500, 3000]) meter.record(at);

    expect(meter.fps(3000)).toBeCloseTo(2, 1);
  });

  it('drops frames that fall out of the rolling window', () => {
    const meter = new FrameRateMeter(2000);
    meter.record(1000);
    meter.record(1500);
    meter.record(9000);
    meter.record(9500);

    expect(meter.fps(9500)).toBeCloseTo(2, 1);
    meter.reset();
    expect(meter.fps(9500)).toBe(0);
  });
});
