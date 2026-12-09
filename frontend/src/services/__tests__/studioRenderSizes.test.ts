import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STUDIO_RENDER_SIZE_ID,
  STUDIO_RENDER_SIZE_PRESETS,
  STUDIO_RENDER_WIDTH_MAX,
  studioAspectFromRatio,
  studioRenderDimensions,
  studioRenderSizeOptions,
  studioRenderWidth,
  type StudioRenderAspect,
} from '../studioRenderSizes';

const landscape: StudioRenderAspect = { width: 1920, height: 1080 };
const portrait: StudioRenderAspect = { width: 1080, height: 1920 };
const square: StudioRenderAspect = { width: 1080, height: 1080 };
const ultrawide: StudioRenderAspect = { width: 2560, height: 1080 };

describe('Studio render size presets', () => {
  it('offers one ascending short-side class per standard delivery tier', () => {
    const ids = STUDIO_RENDER_SIZE_PRESETS.map(preset => preset.id);
    expect(ids).toEqual(['360p', '480p', '540p', '720p', '1080p', '1440p', '2160p']);
    expect(DEFAULT_STUDIO_RENDER_SIZE_ID).toBe('360p');
    const shortSides = STUDIO_RENDER_SIZE_PRESETS.map(preset => preset.shortSide);
    expect([...shortSides].sort((a, b) => a - b)).toEqual(shortSides);
  });

  it('keeps the historical 640 px default for a 16:9 scene', () => {
    expect(studioRenderWidth('360p', landscape)).toBe(640);
    expect(studioRenderDimensions(360, landscape)).toEqual({ width: 640, height: 360 });
  });

  it('resolves landscape, portrait and square frames to real pixel sizes', () => {
    expect(studioRenderDimensions(1080, landscape)).toEqual({ width: 1920, height: 1080 });
    expect(studioRenderDimensions(2160, landscape)).toEqual({ width: 3840, height: 2160 });
    expect(studioRenderDimensions(1080, portrait)).toEqual({ width: 1080, height: 1920 });
    expect(studioRenderDimensions(2160, portrait)).toEqual({ width: 2160, height: 3840 });
    expect(studioRenderDimensions(720, square)).toEqual({ width: 720, height: 720 });
  });

  it('derives the encoder width from the selected class and aspect', () => {
    expect(studioRenderWidth('1080p', landscape)).toBe(1920);
    expect(studioRenderWidth('1080p', studioAspectFromRatio('9:16'))).toBe(1080);
    expect(studioRenderWidth('720p', studioAspectFromRatio('1:1'))).toBe(720);
  });

  it('marks classes that exceed the 3840 px encoder width for very wide scenes', () => {
    const options = studioRenderSizeOptions(ultrawide);
    const hd = options.find(option => option.id === '1080p');
    const fourK = options.find(option => option.id === '2160p');
    expect(hd).toMatchObject({ width: 2560, height: 1080, available: true });
    expect(fourK?.available).toBe(false);
    expect(fourK?.width).toBeGreaterThan(STUDIO_RENDER_WIDTH_MAX);
    expect(fourK?.detail).toContain('exceeds the 3840 px encoder limit');
  });

  it('flags MP4-only sizes above the GIF/WebM conversion width', () => {
    const options = studioRenderSizeOptions(landscape);
    expect(options.find(option => option.id === '1080p')?.detail).not.toContain('MP4 only');
    expect(options.find(option => option.id === '1440p')?.detail).toContain('MP4 only');
  });

  it('falls back to 16:9 when no composition is supplied yet', () => {
    expect(studioRenderDimensions(1080)).toEqual({ width: 1920, height: 1080 });
    expect(studioRenderDimensions(1080, { width: 0, height: 0 })).toEqual({
      width: 1920,
      height: 1080,
    });
  });
});
