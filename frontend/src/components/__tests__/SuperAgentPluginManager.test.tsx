import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { SuperAgentPluginManager } from '../superAgent/SuperAgentPluginManager';

const authHeader = () => ({ Authorization: 'Bearer test' });

function plugin(overrides: Record<string, unknown> = {}) {
  return {
    id: 'demo',
    dirName: 'demo',
    trust: 'user',
    status: 'loaded',
    legacy: false,
    issues: [],
    toolNames: ['demo_tool'],
    commandNames: ['demo-cmd'],
    eventNames: [],
    promptIds: ['demo.guidance'],
    permissions: { fsRead: ['workspace'], fsWrite: [], net: false, exec: [], env: [] },
    ...overrides,
  };
}

function mockFetchOnce(payload: unknown, ok = true) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok,
    status: ok ? 200 : 500,
    json: async () => payload,
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('SuperAgentPluginManager', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders discovered plugins with trust, status and contribution counts', async () => {
    const fetchMock = mockFetchOnce({ success: true, plugins: [plugin()] });
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    await waitFor(() => expect(screen.getByText('demo')).toBeTruthy());
    expect(screen.getByText('user')).toBeTruthy();
    expect(screen.getByText('loaded')).toBeTruthy();
    expect(screen.getByText('T1 C1 E0 P1')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/superagent/plugins', expect.anything());
  });

  it('shows the empty state when no plugin is discovered', async () => {
    mockFetchOnce({ success: true, plugins: [] });
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    await waitFor(() => expect(screen.getByText(/No plugins discovered/)).toBeTruthy());
  });

  it('shows an actionable error with a retry button', async () => {
    mockFetchOnce({ success: false }, false);
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByText(/Could not load plugins/)).toBeTruthy();
    expect(screen.getByText('retry')).toBeTruthy();
  });

  it('surfaces quarantine issues for a rejected plugin', async () => {
    mockFetchOnce({
      success: true,
      plugins: [
        plugin({
          id: 'broken',
          status: 'quarantined',
          issues: [{ severity: 'error', code: 'id_invalid', message: 'Plugin id must be lowercase' }],
        }),
      ],
    });
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    await waitFor(() => expect(screen.getByText('broken')).toBeTruthy());
    expect(screen.getByText(/id_invalid/)).toBeTruthy();
    expect(screen.getByText(/Plugin id must be lowercase/)).toBeTruthy();
  });
});
