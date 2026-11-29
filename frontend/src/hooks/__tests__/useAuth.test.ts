// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useAuth } from '../useAuth';

vi.mock('../../services/websocket', () => ({
  wsManager: {
    setToken: vi.fn(),
    reconnect: vi.fn(),
    disconnect: vi.fn(),
  },
}));

describe('useAuth', () => {
  const originalFetch = window.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    delete (window as any).__TAURI__;
  });

  afterEach(() => {
    vi.useRealTimers();
    window.fetch = originalFetch;
  });

  it('auto-authenticates local desktop even when master password is configured', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          setupRequired: false,
          isLocalDesktop: true,
          masterPasswordConfigured: true,
          token: 'bypass-123',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    window.fetch = fetchMock as any;

    const { result } = renderHook(() => useAuth());

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.isLocalDesktop).toBe(true);
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.setupRequired).toBe(false);
    expect(result.current.authCheckError).toBeNull();
    expect(sessionStorage.getItem('token')).toBe('bypass-123');
  });

  it('sets authCheckError on failed setup-status and auto-recovers on retry without exposing login', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            setupRequired: false,
            isLocalDesktop: true,
            masterPasswordConfigured: true,
            token: 'recovered-bypass',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    window.fetch = fetchMock as any;

    const { result } = renderHook(() => useAuth());

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.authCheckError).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.isLocalDesktop).toBe(true);
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.authCheckError).toBeNull();
  });

  it('keeps local desktop authenticated when handleLogout is called', async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            setupRequired: false,
            isLocalDesktop: true,
            masterPasswordConfigured: true,
            token: 'bypass-123',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );
    window.fetch = fetchMock as any;

    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    const setTabs = vi.fn();
    const setTerminalInstances = vi.fn();
    const setActiveTabId = vi.fn();

    await act(async () => {
      result.current.handleLogout(setTabs, setTerminalInstances, setActiveTabId);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.authCheckError).toBeNull();
    expect(setTabs).not.toHaveBeenCalled();
  });

  it('recovers bypass token on 401 without dropping local desktop to login', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : (input as Request).url;
      if (url.includes('/api/auth/setup-status')) {
        const token = fetchMock.mock.calls.length <= 1 ? 'old-bypass' : 'fresh-bypass';
        return Promise.resolve(
          new Response(
            JSON.stringify({
              setupRequired: false,
              isLocalDesktop: true,
              masterPasswordConfigured: true,
              token,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      if (url.includes('/api/workspaces')) {
        const wsCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes('/api/workspaces')).length;
        if (wsCalls === 1) {
          return Promise.resolve(new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }));
        }
        return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    });
    window.fetch = fetchMock as any;

    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    let res!: Response;
    await act(async () => {
      res = await window.fetch('/api/workspaces');
    });

    expect(res.status).toBe(200);
    expect(result.current.isAuthenticated).toBe(true);
    expect(sessionStorage.getItem('token')).toBe('fresh-bypass');
  });

  it('requires master password login for remote/tunnel requests without token', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          setupRequired: false,
          isLocalDesktop: false,
          masterPasswordConfigured: true,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    window.fetch = fetchMock as any;

    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.isLocalDesktop).toBe(false);
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.setupRequired).toBe(false);
    expect(result.current.authCheckError).toBeNull();
  });
});
