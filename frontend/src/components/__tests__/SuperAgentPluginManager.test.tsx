import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SuperAgentPluginManager } from '../superAgent/SuperAgentPluginManager';

/** Only the UI-view read is mocked: logs and actions keep exercising their real
 * fetch paths, while panel loading is scripted per test (no live Core). */
const fetchUiViewsMock = vi.hoisted(() => vi.fn());
vi.mock('../superAgent/pluginApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../superAgent/pluginApi')>();
  return { ...actual, fetchPluginUiViews: fetchUiViewsMock };
});

const authHeader = () => ({ Authorization: 'Bearer test' });

const UI_VIEWS = [
  {
    pluginId: 'demo',
    id: 'summary',
    slot: 'settings',
    title: 'Demo summary',
    view: { kind: 'list', items: ['alpha capability', 'beta capability'] },
  },
  {
    pluginId: 'demo',
    id: 'stats',
    slot: 'settings',
    title: 'Demo stats',
    view: { kind: 'table', columns: ['Metric', 'Value'], rows: [['latency', '42 ms']] },
  },
  {
    pluginId: 'demo',
    id: 'meta',
    slot: 'sidebar',
    title: 'Demo metadata',
    view: { kind: 'keyvalue', pairs: { owner: 'quality-team', region: 'eu-west' } },
  },
  {
    pluginId: 'demo',
    id: 'note',
    slot: 'sidebar',
    title: 'Demo note',
    view: { kind: 'text', text: 'Rendered from inert declarative data.' },
  },
  {
    pluginId: 'demo',
    id: 'raw',
    slot: 'settings',
    title: 'Demo raw',
    view: { kind: 'chart', series: [1, 2, 3] },
  },
];

/** Shapes the live Core smoke actually returned: column descriptors, keyed
 * rows and key/value entries instead of the documented string/positional ones. */
const LIVE_UI_VIEWS = [
  {
    pluginId: 'demo',
    id: 'live-table',
    slot: 'settings',
    title: 'Live Core table',
    view: {
      kind: 'table',
      columns: [
        { key: 'k', label: 'Key' },
        { key: 'v', label: 'Value' },
      ],
      rows: [{ k: 'a', v: '1' }],
    },
  },
  {
    pluginId: 'demo',
    id: 'live-keyvalue',
    slot: 'sidebar',
    title: 'Live Core key/value',
    view: {
      kind: 'keyvalue',
      entries: [
        { key: 'status', value: 'ok' },
        { key: 'count', value: 3 },
      ],
    },
  },
  {
    pluginId: 'demo',
    id: 'mixed-table',
    slot: 'settings',
    title: 'Mixed table',
    view: {
      kind: 'table',
      columns: ['Metric', 'Value', { key: 'unit' }],
      rows: [
        ['latency', '42 ms', 'ms'],
        { Metric: 'throughput', Value: '7 rps', unit: 'rps/k' },
      ],
    },
  },
  {
    pluginId: 'demo',
    id: 'mixed-list',
    slot: 'sidebar',
    title: 'Mixed list',
    view: { kind: 'list', items: ['plain entry', { name: 'structured entry' }] },
  },
];

/** No recognised shape: each panel must stay inert and show the JSON fallback. */
const MALFORMED_UI_VIEWS = [
  {
    pluginId: 'demo',
    id: 'bad-columns',
    slot: 'settings',
    title: 'Malformed columns',
    view: {
      kind: 'table',
      columns: [{ label: 'Key without key' }],
      rows: [{ k: 'a' }],
    },
  },
  {
    pluginId: 'demo',
    id: 'bad-rows',
    slot: 'settings',
    title: 'Malformed rows',
    view: { kind: 'table', columns: ['A'], rows: ['not-a-row'] },
  },
  {
    pluginId: 'demo',
    id: 'bad-keyvalue',
    slot: 'sidebar',
    title: 'Malformed key/value',
    view: { kind: 'keyvalue', entries: 'not-an-array' },
  },
];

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
    fetchUiViewsMock.mockReset();
    fetchUiViewsMock.mockResolvedValue([]);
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

  it('loads the plugin panels once per expansion and caches them', async () => {
    stubFetch(() => listResponse([plugin()]));
    fetchUiViewsMock.mockResolvedValue(UI_VIEWS);
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    const toggle = await screen.findByRole('button', { name: 'Toggle details for demo' });
    fireEvent.click(toggle);

    await waitFor(() => expect(fetchUiViewsMock).toHaveBeenCalledTimes(1));
    expect(fetchUiViewsMock).toHaveBeenCalledWith('demo', authHeader, undefined);
    expect(await screen.findByText('alpha capability')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Toggle details for demo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Toggle details for demo' }));
    expect(fetchUiViewsMock).toHaveBeenCalledTimes(1);
  });

  it('renders list, table, key-value, text and fallback panels', async () => {
    stubFetch(() => listResponse([plugin()]));
    fetchUiViewsMock.mockResolvedValue(UI_VIEWS);
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Toggle details for demo' }));

    expect(await screen.findByText('alpha capability')).toBeTruthy();
    expect(screen.getByText('beta capability')).toBeTruthy();
    expect(screen.getByText('Metric')).toBeTruthy();
    expect(screen.getByText('latency')).toBeTruthy();
    expect(screen.getByText('42 ms')).toBeTruthy();
    expect(screen.getByText('owner')).toBeTruthy();
    expect(screen.getByText('quality-team')).toBeTruthy();
    expect(screen.getByText('Rendered from inert declarative data.')).toBeTruthy();
    expect(screen.getByText(/Unrecognised view format/)).toBeTruthy();
    expect(document.body.textContent).toContain('"series"');
  });

  it('renders the live Core table, key-value, mixed and list shapes', async () => {
    stubFetch(() => listResponse([plugin()]));
    fetchUiViewsMock.mockResolvedValue(LIVE_UI_VIEWS);
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Toggle details for demo' }));

    expect(await screen.findByText('Key')).toBeTruthy();
    expect(screen.getAllByText('Value').length).toBe(2);
    expect(screen.getByText('a')).toBeTruthy();
    expect(screen.getByText('1')).toBeTruthy();
    expect(screen.getByText('status')).toBeTruthy();
    expect(screen.getByText('ok')).toBeTruthy();
    expect(screen.getByText('count')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.getByText('latency')).toBeTruthy();
    expect(screen.getByText('42 ms')).toBeTruthy();
    expect(screen.getByText('unit')).toBeTruthy();
    expect(screen.getByText('rps/k')).toBeTruthy();
    expect(screen.getByText('throughput')).toBeTruthy();
    expect(screen.getByText('7 rps')).toBeTruthy();
    expect(screen.getByText('plain entry')).toBeTruthy();
    expect(screen.getByText('{"name":"structured entry"}')).toBeTruthy();
    expect(screen.queryByText(/Unrecognised/)).toBeNull();
  });

  it('keeps malformed panel shapes inert with a JSON fallback', async () => {
    stubFetch(() => listResponse([plugin()]));
    fetchUiViewsMock.mockResolvedValue(MALFORMED_UI_VIEWS);
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Toggle details for demo' }));

    expect(await screen.findByText('Unrecognised key/value view')).toBeTruthy();
    expect(screen.getAllByText('Unrecognised table view').length).toBe(2);
    expect(document.body.textContent).toContain('Key without key');
    expect(document.body.textContent).toContain('not-a-row');
    expect(document.body.textContent).toContain('not-an-array');
  });

  it('shows a quiet no-panels state when the plugin declares none', async () => {
    stubFetch(() => listResponse([plugin()]));
    fetchUiViewsMock.mockResolvedValue([]);
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Toggle details for demo' }));
    expect(await screen.findByText(/No panels declared by this plugin/)).toBeTruthy();
  });

  it('keeps the rest of the panel working when the view read fails', async () => {
    stubFetch(() => listResponse([plugin()]));
    fetchUiViewsMock.mockRejectedValue(new Error('HTTP 503'));
    render(<SuperAgentPluginManager getAuthHeader={authHeader} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Toggle details for demo' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not load panels: HTTP 503');
    expect(screen.getByText('retry')).toBeTruthy();
    expect(screen.getByText(/plugins\/demo\/plugin.json/)).toBeTruthy();
    expect(screen.getByText('demo_tool')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refresh plugins' })).toBeTruthy();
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
