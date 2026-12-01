import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SuperAgentPluginManager } from '../superAgent/SuperAgentPluginManager';

const authHeader = () => ({ Authorization: 'Bearer test' });

function plugin(overrides: Record<string, unknown> = {}) {
  return {
    id: 'demo',
    dirName: 'demo',
    sourceFile: 'plugins/demo/plugin.json',
    trust: 'user',
    status: 'loaded',
    legacy: false,
    active: true,
    issues: [],
    toolNames: ['demo_tool'],
    commandNames: ['demo-cmd'],
    eventNames: [],
    promptIds: ['demo.guidance'],
    permissions: { fsRead: ['workspace'], fsWrite: [], net: false, exec: [], env: [] },
    ...overrides,
  };
}

type JsonResponder = { ok?: boolean; status?: number; body: unknown };

function stubFetch(handler: (url: string, init?: any) => JsonResponder) {
  const fetchMock = vi.fn(async (url: string, init?: any) => {
    const response = handler(String(url), init);
    return {
      ok: response.ok ?? true,
      status: response.status ?? 200,
      json: async () => response.body,
    };
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function listResponse(plugins: unknown[], staged: unknown[] = []): JsonResponder {
  return { body: { success: true, plugins, staged, diagnostics: [] } };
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
    const fetchMock = stubFetch(() => listResponse([plugin()]));
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    await waitFor(() => expect(screen.getByText('demo')).toBeTruthy());
    expect(screen.getByText('user')).toBeTruthy();
    expect(screen.getByText('loaded')).toBeTruthy();
    expect(screen.getByText('T1 C1 E0 P1')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/superagent/plugins', expect.anything());
  });

  it('shows the empty state when no plugin is discovered', async () => {
    stubFetch(() => listResponse([]));
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    await waitFor(() => expect(screen.getByText(/No plugins discovered/)).toBeTruthy());
  });

  it('shows an actionable error with a retry button', async () => {
    stubFetch(() => ({ ok: false, status: 500, body: { success: false } }));
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByText(/Could not load plugins/)).toBeTruthy();
    expect(screen.getByText('retry')).toBeTruthy();
  });

  it('surfaces quarantine issues for a rejected plugin', async () => {
    stubFetch(() =>
      listResponse([
        plugin({
          id: 'broken',
          status: 'quarantined',
          active: false,
          issues: [{ severity: 'error', code: 'id_invalid', message: 'Plugin id must be lowercase' }],
        }),
      ]),
    );
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    await waitFor(() => expect(screen.getByText('broken')).toBeTruthy());
    expect(screen.getByText(/id_invalid/)).toBeTruthy();
    expect(screen.getByText(/Plugin id must be lowercase/)).toBeTruthy();
  });

  it('enables an inactive plugin after a two-step confirmation', async () => {
    const fetchMock = stubFetch((url) => {
      if (url.includes('/action')) return { body: { success: true, active: ['demo'] } };
      return listResponse([plugin({ status: 'inactive', active: false })]);
    });
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    const enable = await screen.findByRole('button', { name: 'Enable plugin demo' });
    fireEvent.click(enable);
    fireEvent.click(await screen.findByRole('button', { name: 'Enable plugin demo' }));

    await waitFor(() => {
      const actionCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/action'));
      expect(actionCall).toBeDefined();
      expect(JSON.parse(String(actionCall?.[1]?.body))).toEqual({ action: 'enable' });
    });
  });

  it('promotes a staged plugin and exposes the discard action', async () => {
    stubFetch((url) => {
      if (url.includes('/action')) return { body: { success: true } };
      return listResponse([], [plugin({ id: 'staged-demo', status: 'staged', active: false, trust: 'staged' })]);
    });
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    expect(await screen.findByRole('button', { name: 'Promote & enable plugin staged-demo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Discard plugin staged-demo' })).toBeTruthy();
    expect(screen.getAllByText('staged').length).toBeGreaterThan(0);
  });

  it('expands details and loads plugin logs on demand', async () => {
    stubFetch((url) => {
      if (url.includes('/logs')) {
        return { body: { success: true, lines: ['[TOOL: demo_tool] plugin output'], matched: true } };
      }
      return listResponse([plugin()]);
    });
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Toggle details for demo' }));
    expect(screen.getByText(/plugins\/demo\/plugin.json/)).toBeTruthy();
    expect(screen.getByText('demo_tool')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Toggle logs for demo' }));
    await waitFor(() => expect(screen.getByText(/plugin output/)).toBeTruthy());
  });
});
