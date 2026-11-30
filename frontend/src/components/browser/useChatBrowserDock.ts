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
      if (cancelled || !ownsDock(profileId, owner)) return;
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

    report();
    // Bounds tracking keeps working while the page scrolls or the panel resizes.
    const timer = window.setInterval(report, 160);
    window.addEventListener('resize', report);
    window.addEventListener('scroll', report, true);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('tline-hide-native-webview', handleHideEvent);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('resize', report);
      window.removeEventListener('scroll', report, true);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('tline-hide-native-webview', handleHideEvent);
      hide();
      if (ownsDock(profileId, owner)) releaseDock(profileId, owner);
    };
  }, [ready, invoke, profileId, generation, owner, viewportRef]);

  return ready;
}
