/**
 * Studio MP4 render sizes.
 *
 * The SuperAgent motion encoder derives the output height from the project
 * composition aspect ratio and accepts only an even width between 160 and
 * 3840 px (see motion renderWidthMax/renderHeightMax). A size is therefore
 * expressed as the frame's short side — the number people quote for both
 * landscape ("1080p" = 1920x1080) and portrait ("1080p" = 1080x1920) video —
 * and the encoder width is derived from the current composition, so one
 * preset list covers every aspect ratio the Studio can produce.
 */

export interface StudioRenderAspect {
  width: number;
  height: number;
}

export interface StudioRenderDimensions {
  width: number;
  height: number;
}

export type StudioRenderSizeId =
  | '360p'
  | '480p'
  | '540p'
  | '720p'
  | '1080p'
  | '1440p'
  | '2160p';

export interface StudioRenderSizePreset {
  id: StudioRenderSizeId;
  label: string;
  /** Short side of the frame in pixels; the encoder width follows the aspect. */
  shortSide: number;
  note: string;
}

export interface StudioRenderSizeOption extends StudioRenderDimensions {
  id: StudioRenderSizeId;
  label: string;
  note: string;
  /** `note` plus the resolved size, or the encoder limit that blocks it. */
  detail: string;
  available: boolean;
  reason: string;
}

/** Encoder contract shared with the SuperAgent motion renderer. */
export const STUDIO_RENDER_WIDTH_MIN = 160;
export const STUDIO_RENDER_WIDTH_MAX = 3840;
export const STUDIO_RENDER_HEIGHT_MAX = 3840;
/** GIF/WebM conversion rejects completed clips wider than 1920 px. */
export const STUDIO_EXTRA_EXPORT_WIDTH_MAX = 1920;

/** Falls back to the default 16:9 scene when no project is selected yet. */
export const FALLBACK_STUDIO_RENDER_ASPECT: StudioRenderAspect = { width: 1920, height: 1080 };
export const DEFAULT_STUDIO_RENDER_SIZE_ID: StudioRenderSizeId = '360p';

export const STUDIO_RENDER_SIZE_PRESETS: ReadonlyArray<StudioRenderSizePreset> = Object.freeze([
  { id: '360p', label: '360p Draft', shortSide: 360, note: 'Fastest preview' },
  { id: '480p', label: '480p SD', shortSide: 480, note: 'Small social clips' },
  { id: '540p', label: '540p qHD', shortSide: 540, note: 'Compact delivery' },
  { id: '720p', label: '720p HD', shortSide: 720, note: 'Standard web' },
  { id: '1080p', label: '1080p Full HD', shortSide: 1080, note: 'Client delivery' },
  { id: '1440p', label: '1440p QHD 2K', shortSide: 1440, note: 'High detail' },
  { id: '2160p', label: '2160p 4K UHD', shortSide: 2160, note: 'Maximum quality' },
]);

const ASPECT_RATIO_DIMENSIONS: Record<'16:9' | '1:1' | '9:16', StudioRenderAspect> = {
  '16:9': { width: 1920, height: 1080 },
  '1:1': { width: 1080, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
};

export function studioAspectFromRatio(ratio: '16:9' | '1:1' | '9:16'): StudioRenderAspect {
  return ASPECT_RATIO_DIMENSIONS[ratio] ?? FALLBACK_STUDIO_RENDER_ASPECT;
}

/** The encoder rejects odd and sub-2px dimensions, so every size is rounded. */
export function studioEvenDimension(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

function safeAspect(aspect?: StudioRenderAspect | null): StudioRenderAspect {
  if (
    !aspect ||
    !Number.isFinite(aspect.width) ||
    !Number.isFinite(aspect.height) ||
    aspect.width <= 0 ||
    aspect.height <= 0
  ) {
    return FALLBACK_STUDIO_RENDER_ASPECT;
  }
  return aspect;
}

/** Resolve a short-side class to the encoder width/height for one aspect. */
export function studioRenderDimensions(
  shortSide: number,
  aspect?: StudioRenderAspect | null
): StudioRenderDimensions {
  const frame = safeAspect(aspect);
  const short = Math.min(frame.width, frame.height);
  const scale = Number.isFinite(shortSide) && shortSide > 0 && short > 0 ? shortSide / short : 1;
  return {
    width: studioEvenDimension(frame.width * scale),
    height: studioEvenDimension(frame.height * scale),
  };
}

export function isStudioRenderSizeId(value: string): value is StudioRenderSizeId {
  return STUDIO_RENDER_SIZE_PRESETS.some(preset => preset.id === value);
}

function availability(dimensions: StudioRenderDimensions): { available: boolean; reason: string } {
  if (dimensions.width < STUDIO_RENDER_WIDTH_MIN) {
    return { available: false, reason: `below the ${STUDIO_RENDER_WIDTH_MIN} px encoder minimum` };
  }
  if (
    dimensions.width > STUDIO_RENDER_WIDTH_MAX ||
    dimensions.height > STUDIO_RENDER_HEIGHT_MAX
  ) {
    return { available: false, reason: `exceeds the ${STUDIO_RENDER_WIDTH_MAX} px encoder limit` };
  }
  return { available: true, reason: '' };
}

/** Presets resolved for one aspect ratio, including the encodable size. */
export function studioRenderSizeOptions(
  aspect?: StudioRenderAspect | null
): StudioRenderSizeOption[] {
  const frame = safeAspect(aspect);
  return STUDIO_RENDER_SIZE_PRESETS.map(preset => {
    const dimensions = studioRenderDimensions(preset.shortSide, frame);
    const support = availability(dimensions);
    const detail = support.available
      ? `${dimensions.width} × ${dimensions.height} · ${preset.note}` +
        (dimensions.width > STUDIO_EXTRA_EXPORT_WIDTH_MAX
          ? ' · MP4 only'
          : '')
      : `${dimensions.width} × ${dimensions.height} · ${support.reason}`;
    return { ...preset, ...dimensions, detail, ...support };
  });
}

export function studioRenderSizeOption(
  id: StudioRenderSizeId,
  aspect?: StudioRenderAspect | null
): StudioRenderSizeOption {
  return (
    studioRenderSizeOptions(aspect).find(option => option.id === id) ??
    studioRenderSizeOptions(aspect)[0]
  );
}

/** Encoder width for a preset and aspect — the value sent to Core. */
export function studioRenderWidth(
  id: StudioRenderSizeId,
  aspect?: StudioRenderAspect | null
): number {
  return studioRenderDimensions(
    STUDIO_RENDER_SIZE_PRESETS.find(preset => preset.id === id)?.shortSide ?? 0,
    aspect
  ).width;
}
