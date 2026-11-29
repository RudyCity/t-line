// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { fireEvent } from '@testing-library/react';
import {
  OPEN_BROWSER_TAB_EVENT,
  inAppLinkTarget,
  openUrlInTLineBrowser,
  useInAppBrowserLinks,
} from '../useInAppBrowserLinks';

function setDesktop(enabled: boolean) {
  if (enabled) {
    (window as unknown as { __TAURI__?: unknown }).__TAURI__ = { core: { invoke: vi.fn() } };
  } else {
    delete (window as unknown as { __TAURI__?: unknown }).__TAURI__;
  }
}

function anchorFor(href: string, attributes: Record<string, string> = {}): HTMLAnchorElement {
  const anchor = document.createElement('a');
  anchor.href = href;
  Object.entries(attributes).forEach(([name, value]) => anchor.setAttribute(name, value));
  document.body.appendChild(anchor);
  return anchor;
}

function clickAnchor(anchor: HTMLAnchorElement, init: MouseEventInit = {}) {
  const listener = vi.fn();
  window.addEventListener(OPEN_BROWSER_TAB_EVENT, listener);
  const notCancelled = fireEvent.click(anchor, init);
  window.removeEventListener(OPEN_BROWSER_TAB_EVENT, listener);
  const urls = listener.mock.calls.map(
    ([event]) => (event as CustomEvent<{ url: string }>).detail.url,
  );
  return { urls, notCancelled };
}

describe('in-app browser links', () => {
  beforeEach(() => {
    setDesktop(false);
    document.body.innerHTML = '';
  });

  afterEach(() => {
    setDesktop(false);
    document.body.innerHTML = '';
  });

  it('resolves external HTTP(S) anchors and rejects internal, download, and opted-out links', () => {
    const origin = window.location.origin;
    expect(inAppLinkTarget(anchorFor('https://example.com/docs?x=1'), origin))
      .toBe('https://example.com/docs?x=1');
    expect(inAppLinkTarget(anchorFor('http://127.0.0.1:8080/'), origin))
      .toBe('http://127.0.0.1:8080/');
    expect(inAppLinkTarget(anchorFor(origin + '/app'), origin)).toBeNull();
    expect(inAppLinkTarget(anchorFor('javascript:alert(1)'), origin)).toBeNull();
    expect(inAppLinkTarget(anchorFor('https://example.com/file.zip', { download: '' }), origin)).toBeNull();
    expect(inAppLinkTarget(anchorFor('https://example.com/keep', { 'data-keep-external': '' }), origin)).toBeNull();
  });

  it('only dispatches the T-Line tab event on the native desktop runtime', () => {
    const listener = vi.fn();
    window.addEventListener(OPEN_BROWSER_TAB_EVENT, listener);

    expect(openUrlInTLineBrowser('https://example.com/')).toBe(false);
    expect(listener).not.toHaveBeenCalled();

    setDesktop(true);
    expect(openUrlInTLineBrowser('https://example.com/')).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect((listener.mock.calls[0][0] as CustomEvent).detail.url).toBe('https://example.com/');

    window.removeEventListener(OPEN_BROWSER_TAB_EVENT, listener);
  });

  it('keeps plain external link clicks inside the app on desktop', () => {
    setDesktop(true);
    renderHook(() => useInAppBrowserLinks());
    const { urls, notCancelled } = clickAnchor(anchorFor('https://example.com/page'));
    expect(urls).toEqual(['https://example.com/page']);
    expect(notCancelled).toBe(false);
  });

  it('leaves internal, download, modified, and non-anchor clicks alone', () => {
    setDesktop(true);
    renderHook(() => useInAppBrowserLinks());

    expect(clickAnchor(anchorFor(window.location.origin + '/app')).urls).toEqual([]);
    expect(clickAnchor(anchorFor('https://example.com/file.zip', { download: '' })).urls).toEqual([]);
    expect(clickAnchor(anchorFor('https://example.com/page'), { ctrlKey: true }).urls).toEqual([]);

    const button = document.createElement('button');
    document.body.appendChild(button);
    const listener = vi.fn();
    window.addEventListener(OPEN_BROWSER_TAB_EVENT, listener);
    fireEvent.click(button);
    expect(listener).not.toHaveBeenCalled();
    window.removeEventListener(OPEN_BROWSER_TAB_EVENT, listener);
  });

  it('does nothing in the plain web build', () => {
    setDesktop(false);
    renderHook(() => useInAppBrowserLinks());
    const { urls, notCancelled } = clickAnchor(anchorFor('https://example.com/page'));
    expect(urls).toEqual([]);
    expect(notCancelled).toBe(true);
  });
});
