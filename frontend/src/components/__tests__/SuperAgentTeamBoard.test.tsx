// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { SuperAgentTeamBoard } from '../SuperAgentTeamBoard';
import { CORE_CAPTURED_PAYLOAD } from './fixtures/coreTeamStatePayload';

const manifest = {
  server: 'superagent',
  schemaVersion: 1,
  commands: [],
  httpActions: [{ id: 'team_state', method: 'GET', path: '/api/team/state', access: 'read' }],
};

const populated = {
  team: {
    id: 'team-1',
    status: 'open',
    goal: { objective: 'Ship the board panel', acceptance: ['panel renders', 'tests green'], revision: 4 },
  },
  members: [{ agentId: 'sub-1', role: 'coder', status: 'active', currentTaskId: 't1' }],
  tasks: [
    {
      id: 't1', title: 'Wire the panel', status: 'claimed', assignee: 'sub-1',
      leaseExpiresAt: Date.now() - 1000, dependsOn: [], blockers: 2,
    },
    {
      id: 't2', title: 'Write tests', status: 'done', assignee: 'sub-2',
      leaseExpiresAt: null, dependsOn: ['t1'], blockers: 0,
    },
  ],
  counts: { total: 2, pending: 0, claimed: 1, done: 1 },
};

const empty = { team: null, members: [], tasks: [], counts: { total: 0, pending: 0, claimed: 0, done: 0 } };

const response = (data: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => data,
}) as unknown as Response;

function stubBoard(board: unknown, capability = manifest, status = 200) {
  const calls: string[] = [];
  const fetchMock = vi.fn(async (url: any) => {
    const target = String(url);
    calls.push(target);
    if (target.includes('/capabilities')) return response(capability);
    return response(board, status);
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

function openBoard(extra: Partial<Parameters<typeof SuperAgentTeamBoard>[0]> = {}) {
  const props = { workspace: 'D:/work', ...extra };
  const view = render(<SuperAgentTeamBoard {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Toggle team board' }));
  return view;
}

beforeEach(() => {
  vi.useRealTimers();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('team board panel', () => {
  it('stays collapsed and makes no request until it is opened', () => {
    const calls = stubBoard(populated);
    render(<SuperAgentTeamBoard workspace="D:/work" />);
    expect(screen.getByRole('button', { name: 'Toggle team board' }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('(open board)')).toBeDefined();
    expect(calls).toHaveLength(0);
  });

  it('renders the goal, counts, owner, blocker badge and task rows once opened', async () => {
    stubBoard(populated);
    openBoard();

    expect(await screen.findByText('Ship the board panel')).toBeDefined();
    expect(screen.getByRole('region', { name: 'Shared team board' })).toBeDefined();
    expect(screen.getByText('Wire the panel')).toBeDefined();
    expect(screen.getByText('Write tests')).toBeDefined();
    expect(screen.getByText('sub-1')).toBeDefined();
    expect(screen.getByText('2⚠')).toBeDefined();
    expect(screen.getByText('dep:1')).toBeDefined();
    expect(screen.getByText('CLAIMED')).toBeDefined();
    expect(screen.getByText('DONE')).toBeDefined();
    expect(screen.getByText('lease expired')).toBeDefined();
    expect(screen.getByText(/1 member/)).toBeDefined();
    expect(screen.getByText(/2 acceptance/)).toBeDefined();
  });

  it('reports completion through the progress bar semantics', async () => {
    stubBoard(populated);
    openBoard();

    const bar = await screen.findByRole('progressbar', { name: 'Board completion' });
    await waitFor(() => expect(bar.getAttribute('aria-valuenow')).toBe('50'));
  });

  it('summarizes the board in the collapsed header', async () => {
    stubBoard(populated);
    openBoard();
    await screen.findByText('Ship the board panel');
    fireEvent.click(screen.getByRole('button', { name: 'Toggle team board' }));
    expect(screen.getByText(/1\/2 done/)).toBeDefined();
  });

  it('renders an explicit empty state instead of an error when there is no board', async () => {
    stubBoard(empty);
    openBoard();

    expect(await screen.findByText(/No shared team board in this workspace/)).toBeDefined();
    expect(screen.getByText(/team_create/)).toBeDefined();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('hides itself quietly when the Core does not advertise the board API', async () => {
    stubBoard(empty, { ...manifest, httpActions: [] });
    openBoard();

    expect(await screen.findByText(/has no team board API/)).toBeDefined();
    expect(screen.queryByText(/Team board read failed/)).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('opens the owning agent transcript from a task owner', async () => {
    stubBoard(populated);
    const onSelectAssignee = vi.fn();
    openBoard({ onSelectAssignee });

    fireEvent.click(await screen.findByRole('button', { name: /Open agent sub-1/ }));
    expect(onSelectAssignee).toHaveBeenCalledWith('sub-1');
  });

  it('re-reads the board when refresh is requested', async () => {
    const calls = stubBoard(populated);
    openBoard();
    await screen.findByText('Ship the board panel');
    const boardReads = () => calls.filter(call => call.includes('/team.state')).length;
    const before = boardReads();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh team board' }));
    await waitFor(() => expect(boardReads()).toBeGreaterThan(before));
  });

  it('scopes board reads to the owning chat session when one is given', async () => {
    const calls = stubBoard(populated);
    openBoard({ sessionId: 'sess-chat-1' });
    await screen.findByText('Ship the board panel');
    expect(calls.some(call => call.includes('/team.state') && call.includes('sessionId=sess-chat-1'))).toBe(true);
    expect(calls.some(call => call.includes('/capabilities') && call.includes('sessionId='))).toBe(false);
  });

  it('shows a real failure status when the workspace is rejected', async () => {
    stubBoard({ success: false, error: 'nope' }, manifest, 403);
    openBoard();
    expect(await screen.findByText(/Team board read failed \(HTTP 403\)/)).toBeDefined();
  });
});

describe('team board panel against the captured Core payload', () => {
  it('renders a payload taken from the real Core builder', async () => {
    stubBoard(CORE_CAPTURED_PAYLOAD);
    openBoard();

    expect(await screen.findByText('Ship the shared team board panel')).toBeDefined();
    expect(screen.getByText('Wire the board panel')).toBeDefined();
    expect(screen.getByText('Write panel regression tests')).toBeDefined();
    expect(screen.getByText('Audit lease expiry copy')).toBeDefined();
    expect(screen.getByText('IN PROGRESS')).toBeDefined();
    expect(screen.getByText('PENDING')).toBeDefined();
    expect(screen.getByTitle('1 blocker(s) reported')).toBeDefined();
    expect(screen.getByText('dep:1')).toBeDefined();
    expect(screen.getByText(/1 pending/)).toBeDefined();
    expect(screen.getByText(/1 claimed/)).toBeDefined();
    expect(screen.getByText(/1 done/)).toBeDefined();
    expect(screen.getByText(/2 members/)).toBeDefined();
    expect(screen.getByText(/2 acceptance/)).toBeDefined();
    const bar = screen.getByRole('progressbar', { name: 'Board completion' });
    expect(bar.getAttribute('aria-valuenow')).toBe('33');
  });
});