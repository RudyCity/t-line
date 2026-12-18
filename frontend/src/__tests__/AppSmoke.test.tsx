// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Renders the real application shell once.
 *
 * No other test mounts `App`, which is why the root component can drift (hook
 * order, a missing provider, a broken import) while the whole suite stays green.
 * The first render hits the `loading` early return and the second one mounts the
 * dashboard, so a hook declared after an early return makes React throw
 * "Rendered more hooks than during the previous render" and fails this test.
 */
const { wsManagerMock } = vi.hoisted(() => ({
  wsManagerMock: {
    setToken: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    reconnect: vi.fn(),
    send: vi.fn(),
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    removeListener: vi.fn(),
    on: vi.fn(),
    setOnConnectionChange: vi.fn(),
    addGlobalMessageListener: vi.fn(),
    removeGlobalMessageListener: vi.fn(),
  },
}));

vi.mock('../services/websocket', () => ({ wsManager: wsManagerMock }));

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

/** Flipped by the error-branch test so the first setup-status checks fail and
 * the app shows its recovery screen. It stays on until the assertion is made,
 * so the 1s automatic retry cannot race ahead of the explicit Retry click. */
const backendState = { failSetupStatus: false };

/** Answers the requests the shell fires during mount; anything else gets an
 * empty object so an unexpected endpoint cannot hang the test. */
function installBackendMock() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : String(input);

    if (url.includes('/api/auth/setup-status')) {
      if (backendState.failSetupStatus) {
        return new Response('', { status: 503 });
      }
      return jsonResponse({
        setupRequired: false,
        isLocalDesktop: true,
        masterPasswordConfigured: false,
        token: 'smoke-token',
      });
    }
    if (url.includes('/api/workspaces')) return jsonResponse([]);
    if (url.includes('/api/sync/state')) {
      return jsonResponse({ tabs: [], terminalInstances: {}, savedPrompts: [] });
    }
    if (url.includes('/api/system/stats')) {
      return jsonResponse({
        backend: { rss: 0, heapUsed: 0 },
        system: { free: 0, total: 0 },
      });
    }
    if (url.includes('/api/system/version')) return jsonResponse({ version: '0.0.0-test' });
    if (url.includes('/api/tunnel/status')) {
      return jsonResponse({ tline: { active: false, url: null, type: 'none', error: null }, customs: [] });
    }
    if (url.includes('/api/terminals/active')) return jsonResponse([]);
    if (url.includes('/api/terminal/shells/availability')) return jsonResponse({});
    return jsonResponse({});
  });

  // jsdom copies globals onto `globalThis`, so assigning only `window.fetch`
  // leaves bare `fetch(...)` calls going to Node's implementation (which
  // rejects relative URLs).
  window.fetch = fetchMock as unknown as typeof window.fetch;
  globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
  return fetchMock;
}

describe('App smoke render', () => {
  const originalWindowFetch = window.fetch;
  const originalGlobalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    backendState.failSetupStatus = false;
    delete (window as any).__TAURI__;
    delete (window as any).electron;

    window.matchMedia = window.matchMedia || ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;

    global.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    global.IntersectionObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() { return []; }
      root = null;
      rootMargin = '';
      thresholds = [];
    } as unknown as typeof IntersectionObserver;

    installBackendMock();
  });

  afterEach(() => {
    cleanup();
    window.fetch = originalWindowFetch;
    globalThis.fetch = originalGlobalFetch;
    vi.clearAllMocks();
  });

  it('mounts the dashboard after the loading gate without breaking hook order', async () => {
    const { default: App } = await import('../App');

    render(<App />);

    // Second render: `loading` flipped, so the shell replaces the early return.
    await waitFor(() => expect(document.querySelector('.app-container')).not.toBeNull(), {
      timeout: 5000,
    });

    // The chrome actually mounted, not just an empty container.
    expect(document.querySelector('.activity-bar')).not.toBeNull();
  });

  it('shows the backend recovery screen and recovers when Retry is pressed', async () => {
    backendState.failSetupStatus = true;
    const { default: App } = await import('../App');

    render(<App />);

    // `checkAuth` catches the failed setup-status and renders this branch.
    const recovery = await screen.findByText(/Connecting to local T-Line backend/i, undefined, {
      timeout: 5000,
    });
    expect(recovery).toBeTruthy();

    const retry = screen.getByRole('button', { name: /Retry Connection/i });
    expect(retry).toBeTruthy();
    // Nothing from the dashboard may leak into the recovery screen.
    expect(document.querySelector('.app-container')).toBeNull();

    // Stop failing only now: any pending automatic retry so far also failed,
    // so the recovery screen is still the rendered state.
    backendState.failSetupStatus = false;
    fireEvent.click(retry);

    await waitFor(() => expect(document.querySelector('.app-container')).not.toBeNull(), {
      timeout: 5000,
    });
    expect(document.querySelector('.activity-bar')).not.toBeNull();
  });
});
