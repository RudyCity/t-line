import { useEffect, useMemo, useRef } from 'react';
import { claimDock, ownsDock, releaseDock } from './dockOwnership';
import { tauriInvoke } from './useBrowserRuntime';
import { useOverlayWatch } from './useOverlayWatch';

/**
 * Hosts the single native browser window inside the assistant panel.
 *
 * The card only borrows the window while it is genuinely laid out. Collapsing
 * the card, switching assistant tabs, opening an overlay, or hiding the document
 * returns the window to the browser tab instead of leaving it floating.
 */
export function useChatBrowserDock({
  enabled,
  profileId,
  generation,
  viewportRef,
}: {
  enabled: boolean;
  profileId: string;
  generation: string;
  viewportRef: React.RefObject<HTMLDivElement>;
}): boolean {
  const invoke = useMemo(() => tauriInvoke(), []);
  const overlayOpen = useOverlayWatch(enabled);
  const owner = `chat:${profileId}`;
  const visibleRef = useRef(false);
  const ready = enabled && !overlayOpen && !!invoke && !!profileId && !!generation;

  useEffect(() => {
    if (!ready || !invoke) return;
    const element = viewportRef.current;
    if (!element) return;
    claimDock(profileId, owner);
    let cancelled = false;

    const hide = () => {
      if (!visibleRef.current) return;
      visibleRef.current = false;
      void invoke('browser_dock_visible', { profileId, generation, visible: false }).catch(() => {});
    };

    let lastBounds = '';
    const report = () => {
      if (cancelled || document.hidden || !ownsDock(profileId, owner)) return;
      const rect = element.getBoundingClientRect();
      // Hidden assistant tab or scrolled out of the window: never host blindly.
      const offscreen = rect.bottom <= 0 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= window.innerWidth;
      if (rect.width < 64 || rect.height < 48 || offscreen) {
        hide();
        return;
      }
      const bounds = {
        x: Math.max(0, Math.round(rect.left)),
        y: Math.max(0, Math.round(rect.top)),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
      const key = `${bounds.x}:${bounds.y}:${bounds.width}:${bounds.height}`;
      if (key !== lastBounds) {
        lastBounds = key;
        void invoke('browser_dock_bounds', { profileId, generation, bounds }).catch(() => {});
      }
      if (!visibleRef.current) {
        visibleRef.current = true;
        void invoke('browser_dock_visible', { profileId, generation, visible: true }).catch(() => {});
      }
    };

    const handleVisibility = () => {
      if (document.hidden) hide();
      else report();
    };

    const handleHideEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ hide?: boolean }>).detail;
      if (detail?.hide) hide();
      else report();
    };

    // Coalesce bursts (scroll/resize/observer) into one report per frame.
    // rAF does not fire while the document is hidden, and report() also
    // guards on document.hidden, so no layout reads happen in the background.
    let rafId: number | null = null;
    const scheduleReport = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        report();
      });
    };

    report();
    // Bounds tracking keeps working while the page scrolls or the panel resizes.
    // ResizeObserver on the viewport (and its parent, for position-only shifts
    // caused by siblings growing above it) replaces the old 160ms poll.
    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(scheduleReport)
      : null;
    resizeObserver?.observe(element);
    if (element.parentElement) resizeObserver?.observe(element.parentElement);
    // Fallback for environments without ResizeObserver: slow poll, still
    // paused while hidden via the guard in report().
    const timer = resizeObserver ? null : window.setInterval(scheduleReport, 500);
    window.addEventListener('resize', scheduleReport);
    window.addEventListener('scroll', scheduleReport, true);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('tline-hide-native-webview', handleHideEvent);

    return () => {
      cancelled = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      if (timer !== null) window.clearInterval(timer);
      window.removeEventListener('resize', scheduleReport);
      window.removeEventListener('scroll', scheduleReport, true);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('tline-hide-native-webview', handleHideEvent);
      hide();
      if (ownsDock(profileId, owner)) releaseDock(profileId, owner);
    };
  }, [ready, invoke, profileId, generation, owner, viewportRef]);

  return ready;
}
