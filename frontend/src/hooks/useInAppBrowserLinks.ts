import { useEffect } from 'react';

/** Cross-component event that asks the app shell to open a T-Line browser tab. */
export const OPEN_BROWSER_TAB_EVENT = 'tline-open-browser-tab';

function isNativeDesktop(): boolean {
  return typeof window !== 'undefined' &&
    (window as unknown as { __TAURI__?: unknown }).__TAURI__ !== undefined;
}

/** Absolute HTTP(S) target for a link that should stay inside T-Line, or null
 * when the link must keep its normal behaviour (same origin, download, opt-out,
 * non-HTTP schemes). */
export function inAppLinkTarget(anchor: HTMLAnchorElement, currentOrigin: string): string | null {
  if (anchor.hasAttribute('download') || anchor.hasAttribute('data-keep-external')) return null;
  const href = anchor.getAttribute('href');
  if (!href) return null;
  let target: URL;
  try {
    target = new URL(href, window.location.href);
  } catch {
    return null;
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return null;
  if (target.origin === currentOrigin) return null;
  return target.href;
}

/** Opens a URL in a T-Line browser tab when the desktop runtime can host one.
 * Returns false so callers can fall back to their previous behaviour. */
export function openUrlInTLineBrowser(url: string): boolean {
  if (!isNativeDesktop()) return false;
  let target: URL;
  try {
    target = new URL(url, window.location.href);
  } catch {
    return false;
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return false;
  window.dispatchEvent(new CustomEvent(OPEN_BROWSER_TAB_EVENT, { detail: { url: target.href } }));
  return true;
}

/** Desktop default: a plain left click on an external HTTP(S) link opens a T-Line
 * browser tab hosting the embedded real browser instead of leaving the app for
 * the OS browser. Modified clicks, downloads, and `data-keep-external` links keep
 * their default behaviour, and the plain web build is untouched. */
export function useInAppBrowserLinks(): void {
  useEffect(() => {
    if (!isNativeDesktop()) return;
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const element = event.target instanceof Element ? event.target : null;
      const anchor = element?.closest('a[href]');
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const target = inAppLinkTarget(anchor, window.location.origin);
      if (!target) return;
      event.preventDefault();
      openUrlInTLineBrowser(target);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);
}
