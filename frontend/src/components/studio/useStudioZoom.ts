import { useCallback, useEffect, useState } from 'react';

export const STUDIO_ZOOM_STORAGE_KEY = 'tline-studio-zoom';
export const STUDIO_ZOOM_MIN = 0.5;
export const STUDIO_ZOOM_MAX = 2;
export const STUDIO_ZOOM_STEP = 0.1;
export const STUDIO_ZOOM_DEFAULT = 1;

export function clampStudioZoom(value: number): number {
  if (!Number.isFinite(value)) return STUDIO_ZOOM_DEFAULT;
  const rounded = Math.round(value * 100) / 100;
  return Math.min(STUDIO_ZOOM_MAX, Math.max(STUDIO_ZOOM_MIN, rounded));
}

function readInitialStudioZoom(): number {
  try {
    const raw = localStorage.getItem(STUDIO_ZOOM_STORAGE_KEY);
    if (raw == null) return STUDIO_ZOOM_DEFAULT;
    return clampStudioZoom(parseFloat(raw));
  } catch {
    return STUDIO_ZOOM_DEFAULT;
  }
}

/**
 * Display zoom khusus tab Studio (Ctrl/Cmd + +/-/0, termasuk numpad).
 * Hanya aktif saat tab Studio menjadi tab aktif; tab lain tidak terpengaruh.
 * Zoom diterapkan lewat CSS `zoom` pada root Studio saja.
 */
export function useStudioZoom(isActive: boolean) {
  const [zoom, setZoomState] = useState<number>(readInitialStudioZoom);

  useEffect(() => {
    try {
      localStorage.setItem(STUDIO_ZOOM_STORAGE_KEY, String(zoom));
    } catch {
      // Storage tidak tersedia (mis. mode privat) — zoom tetap berfungsi in-memory.
    }
  }, [zoom]);

  const zoomIn = useCallback(() => {
    setZoomState(previous => clampStudioZoom(previous + STUDIO_ZOOM_STEP));
  }, []);

  const zoomOut = useCallback(() => {
    setZoomState(previous => clampStudioZoom(previous - STUDIO_ZOOM_STEP));
  }, []);

  const resetZoom = useCallback(() => {
    setZoomState(STUDIO_ZOOM_DEFAULT);
  }, []);

  const setZoom = useCallback((value: number) => {
    setZoomState(clampStudioZoom(value));
  }, []);

  useEffect(() => {
    if (!isActive) return;

    const handler = (event: KeyboardEvent) => {
      const isAltGr =
        Boolean(event.getModifierState?.('AltGraph')) || (event.ctrlKey && event.altKey);
      const ctrlOrCmd = (event.ctrlKey || event.metaKey) && !isAltGr;
      const alt = event.altKey && !isAltGr;
      if (!ctrlOrCmd && !alt) return;

      if (event.key === '=' || event.key === '+' || event.code === 'NumpadAdd' || event.key === 'Add') {
        event.preventDefault();
        event.stopPropagation();
        zoomIn();
        return;
      }

      if (
        event.key === '-' ||
        event.key === '_' ||
        event.code === 'NumpadSubtract' ||
        event.key === 'Subtract'
      ) {
        event.preventDefault();
        event.stopPropagation();
        zoomOut();
        return;
      }

      if (event.key === '0' || event.code === 'Numpad0') {
        event.preventDefault();
        event.stopPropagation();
        resetZoom();
      }
    };

    window.addEventListener('keydown', handler, { capture: true });
    return () => window.removeEventListener('keydown', handler, { capture: true });
  }, [isActive, zoomIn, zoomOut, resetZoom]);

  return { zoom, zoomIn, zoomOut, resetZoom, setZoom };
}
