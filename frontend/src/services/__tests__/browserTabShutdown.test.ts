import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserPresence } from '../browserPresence';
import { stopOrphanedBrowser } from '../browserTabShutdown';

type Invoke = (name: string, args?: Record<string, unknown>) => Promise<unknown>;

const basePresence = {
  tabId: 'tab-1',
  profileId: 'ptab1',
  targetId: '',
  title: '',
  url: '',
  claim: null,
  controlMode: null,
  registeredUntil: null,
  docked: true,
};

function setInvoke(impl: Invoke) {
  (globalThis as { __TAURI__?: unknown }).__TAURI__ = { core: { invoke: impl } };
}

describe('stopOrphanedBrowser', () => {
  beforeEach(() => {
    browserPresence.reset();
  });

  afterEach(() => {
    (globalThis as { __TAURI__?: unknown }).__TAURI__ = undefined;
  });

  it('stops the closed tab browser generation', async () => {
    let stopped: Record<string, unknown> | null = null;
    setInvoke(async (name, args) => {
      if (name === 'browser_sessions') return [];
      if (name === 'browser_stop') {
        stopped = { ...(args ?? {}) };
        return null;
      }
      return null;
    });
    browserPresence.publish({ ...basePresence, generation: 'gen-1' });
    stopOrphanedBrowser('ptab1', 'gen-1');
    await vi.waitFor(() => expect(stopped).not.toBeNull());
    expect(stopped).toEqual({ profileId: 'ptab1', generation: 'gen-1' });
    expect(browserPresence.getSnapshot().has('ptab1')).toBe(false);
  });

  it('leaves a fresh generation alone', async () => {
    const stopCalls: Array<Record<string, unknown>> = [];
    setInvoke(async (name, args) => {
      if (name === 'browser_sessions') {
        return [{
          profileId: 'ptab1',
          generation: 'gen-2',
          lifecycle: 'ready',
          debuggingAvailable: true,
          engineId: 'chrome',
          engineName: 'Chrome',
          docked: false,
        }];
      }
      if (name === 'browser_stop') stopCalls.push({ ...(args ?? {}) });
      return null;
    });
    stopOrphanedBrowser('ptab1', 'gen-1');
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(stopCalls).toEqual([]);
  });

  it('retries once when the stop raced a generation change', async () => {
    const stopCalls: Array<Record<string, unknown>> = [];
    let sessions: unknown = [
      {
        profileId: 'ptab1',
        generation: 'gen-1',
        lifecycle: 'ready',
        debuggingAvailable: true,
        engineId: 'chrome',
        engineName: 'Chrome',
        docked: false,
      },
    ];
    setInvoke(async (name, args) => {
      if (name === 'browser_sessions') return sessions;
      if (name === 'browser_stop') {
        stopCalls.push({ ...(args ?? {}) });
        if (stopCalls.length === 1) {
          sessions = [
            {
              profileId: 'ptab1',
              generation: 'gen-2',
              lifecycle: 'ready',
              debuggingAvailable: true,
              engineId: 'chrome',
              engineName: 'Chrome',
              docked: false,
            },
          ];
        }
        throw new Error('Stale browser generation.');
      }
      return null;
    });
    stopOrphanedBrowser('ptab1', 'gen-1');
    await vi.waitFor(() => expect(stopCalls).toHaveLength(2));
    expect(stopCalls[1]).toEqual({ profileId: 'ptab1', generation: 'gen-2' });
  });

  it('ignores concurrent stop requests for the same profile', async () => {
    const stopCalls: Array<Record<string, unknown>> = [];
    setInvoke(async (name, args) => {
      if (name === 'browser_sessions') return [];
      if (name === 'browser_stop') {
        stopCalls.push({ ...(args ?? {}) });
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      return null;
    });
    stopOrphanedBrowser('ptab1', 'gen-1');
    stopOrphanedBrowser('ptab1', 'gen-1');
    stopOrphanedBrowser('ptab2', 'gen-1');
    await vi.waitFor(() => expect(stopCalls.length).toBeGreaterThanOrEqual(2));
    expect(stopCalls.filter(call => call.profileId === 'ptab1')).toHaveLength(1);
  });

  it('resolves the live generation when the caller has none', async () => {
    const stopCalls: Array<Record<string, unknown>> = [];
    setInvoke(async (name, args) => {
      if (name === 'browser_sessions') {
        return [{
          profileId: 'ptab1',
          generation: 'gen-7',
          lifecycle: 'ready',
          debuggingAvailable: true,
          engineId: 'chrome',
          engineName: 'Chrome',
          docked: false,
        }];
      }
      if (name === 'browser_stop') stopCalls.push({ ...(args ?? {}) });
      return null;
    });
    stopOrphanedBrowser('ptab1');
    await vi.waitFor(() => expect(stopCalls).toHaveLength(1));
    expect(stopCalls[0]).toEqual({ profileId: 'ptab1', generation: 'gen-7' });
  });

  it('purges and stops the browser when a tab-closed event fires', async () => {
    const stopCalls: Array<Record<string, unknown>> = [];
    const purgeCalls: string[] = [];
    setInvoke(async (name, args) => {
      if (name === 'browser_sessions') {
        return [{
          profileId: 'pbrowser123',
          generation: 'gen-9',
          lifecycle: 'ready',
          debuggingAvailable: true,
          engineId: 'chrome',
          engineName: 'Chrome',
          docked: false,
        }];
      }
      if (name === 'browser_stop') stopCalls.push({ ...(args ?? {}) });
      return null;
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any) => {
      purgeCalls.push(String(input));
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    try {
      window.dispatchEvent(new CustomEvent('tline-browser-tab-closed', { detail: { tabId: 'browser-123' } }));
      await vi.waitFor(() => expect(stopCalls).toHaveLength(1));
      expect(stopCalls[0]).toEqual({ profileId: 'pbrowser123', generation: 'gen-9' });
      expect(purgeCalls.some(url => url.endsWith('/api/preview-proxy/purge-tab/browser-123'))).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('does nothing without the desktop runtime', async () => {
    (globalThis as { __TAURI__?: unknown }).__TAURI__ = undefined;
    expect(() => stopOrphanedBrowser('ptab1', 'gen-1')).not.toThrow();
    await new Promise(resolve => setTimeout(resolve, 10));
  });
});
