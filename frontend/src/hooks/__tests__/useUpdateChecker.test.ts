// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useUpdateChecker } from '../useUpdateChecker';

type FetchResponseStub = {
  ok: boolean;
  status: number;
  headers: { get: (name: string) => string | null };
  json: () => Promise<unknown>;
};

function jsonResponse(body: unknown, status = 200): FetchResponseStub {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'content-type' ? 'application/json' : null,
    },
    json: async () => body,
  };
}

function proxy502Response(): FetchResponseStub {
  return {
    ok: false,
    status: 502,
    headers: { get: () => 'text/plain' },
    json: async () => ({}),
  };
}

describe('useUpdateChecker.fetchLocalVersion', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function mockFetch(
    versionResponses: Array<() => Promise<FetchResponseStub>>,
  ) {
    let versionCall = 0;
    fetchMock.mockImplementation(async (url: unknown) => {
      if (String(url).includes('/api/system/version')) {
        const next =
          versionResponses[
            Math.min(versionCall, versionResponses.length - 1)
          ];
        versionCall += 1;
        return next();
      }
      // GitHub latest-release check: older than the bundled version, so
      // no update toast timer is scheduled.
      return jsonResponse({ tag_name: 'v1.0.0' });
    });
  }

  it('sets the app version on an immediate success', async () => {
    mockFetch([async () => jsonResponse({ version: '9.9.9' })]);
    const { result } = renderHook(() => useUpdateChecker());

    await act(async () => {
      await result.current.fetchLocalVersion();
    });

    expect(result.current.appVersion).toBe('9.9.9');
    // Version fetch + GitHub release check.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries after a refused connection and then succeeds without logging an error', async () => {
    vi.useFakeTimers();
    mockFetch([
      async () => {
        throw new TypeError('Failed to fetch');
      },
      async () => jsonResponse({ version: '9.9.9' }),
    ]);
    const { result } = renderHook(() => useUpdateChecker());

    await act(async () => {
      const pending = result.current.fetchLocalVersion();
      await vi.advanceTimersByTimeAsync(1000);
      await pending;
    });

    expect(result.current.appVersion).toBe('9.9.9');
    expect(console.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('Failed to fetch local version'),
      expect.anything(),
    );
    expect(console.error).not.toHaveBeenCalled();
  });

  it('retries on a proxy 502 while the backend is starting', async () => {
    vi.useFakeTimers();
    mockFetch([
      async () => proxy502Response(),
      async () => jsonResponse({ version: '9.9.9' }),
    ]);
    const { result } = renderHook(() => useUpdateChecker());

    await act(async () => {
      const pending = result.current.fetchLocalVersion();
      await vi.advanceTimersByTimeAsync(1000);
      await pending;
    });

    expect(result.current.appVersion).toBe('9.9.9');
    expect(console.error).not.toHaveBeenCalled();
  });

  it('logs once and falls back after all attempts fail', async () => {
    vi.useFakeTimers();
    mockFetch([
      async () => {
        throw new TypeError('Failed to fetch');
      },
    ]);
    const { result } = renderHook(() => useUpdateChecker());

    await act(async () => {
      const pending = result.current.fetchLocalVersion();
      await vi.advanceTimersByTimeAsync(3000);
      await pending;
    });

    const versionCalls = fetchMock.mock.calls.filter((call) =>
      String(call[0]).includes('/api/system/version'),
    );
    expect(versionCalls).toHaveLength(3);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to fetch local version'),
      expect.anything(),
    );
  });
});
