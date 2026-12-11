import { describe, it, expect, vi } from 'vitest';
import {
  emptyTeamState,
  fetchTeamState,
  formatLeaseRemaining,
  hasTeamStateCapability,
  isLiveTeamTask,
  leaseSecondsRemaining,
  sortTeamTasks,
  teamBoardProgress,
  teamTaskStatusRank,
  totalTeamBlockers,
  validTeamState,
  type TeamBoardTask,
} from '../superAgentTeamState';
import { CORE_CAPTURED_PAYLOAD } from './fixtures/coreTeamStatePayload';

const manifest = {
  server: 'superagent',
  schemaVersion: 1,
  commands: [],
  httpActions: [
    { id: 'tasks.snapshot', method: 'GET', path: '/api/tline/inspect/tasks.snapshot', access: 'read' },
    { id: 'team_state', method: 'GET', path: '/api/team/state', access: 'read' },
  ],
};

const board = {
  team: { id: 'team-1', status: 'open', goal: { objective: 'Ship it', acceptance: ['green build'], revision: 3 } },
  members: [{ agentId: 'sub-1', role: 'coder', status: 'active', currentTaskId: 't1' }],
  tasks: [
    { id: 't1', title: 'Wire panel', status: 'claimed', assignee: 'sub-1', leaseExpiresAt: 9_000, dependsOn: [], blockers: 2 },
    { id: 't2', title: 'Write tests', status: 'done', assignee: 'sub-2', leaseExpiresAt: null, dependsOn: ['t1'], blockers: 0 },
  ],
  counts: { total: 2, pending: 0, claimed: 1, done: 1 },
};

const response = (data: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => data,
}) as unknown as Response;

function task(overrides: Partial<TeamBoardTask>): TeamBoardTask {
  return {
    id: 't1',
    title: 'Work',
    status: 'pending',
    assignee: null,
    leaseExpiresAt: null,
    dependsOn: [],
    blockers: 0,
    ...overrides,
  };
}

describe('team state capability negotiation', () => {
  it('accepts the Core manifest that advertises team_state as a read action', () => {
    expect(hasTeamStateCapability(manifest)).toBe(true);
  });

  it('rejects an older Core that never appended team_state', () => {
    const older = { ...manifest, httpActions: [manifest.httpActions[0]] };
    expect(hasTeamStateCapability(older)).toBe(false);
  });

  it('rejects a non-read or wrong-method team_state entry', () => {
    expect(hasTeamStateCapability({ ...manifest, httpActions: [{ id: 'team_state', method: 'POST', access: 'read' }] })).toBe(false);
    expect(hasTeamStateCapability({ ...manifest, httpActions: [{ id: 'team_state', method: 'GET', access: 'workspace-operator' }] })).toBe(false);
  });

  it('rejects a different server or contract generation', () => {
    expect(hasTeamStateCapability({ ...manifest, server: 'other' })).toBe(false);
    expect(hasTeamStateCapability({ ...manifest, schemaVersion: 2 })).toBe(false);
    expect(hasTeamStateCapability(null)).toBe(false);
  });
});

describe('team state payload validation', () => {
  it('accepts a populated board', () => {
    expect(validTeamState(board)).toBe(true);
  });

  it('accepts the empty board the Core returns when coordination is off', () => {
    expect(validTeamState(emptyTeamState())).toBe(true);
  });

  it('rejects a payload whose counts contradict its tasks', () => {
    expect(validTeamState({ ...board, counts: { total: 3, pending: 0, claimed: 1, done: 1 } })).toBe(false);
  });

  it('rejects malformed task, member and team shapes', () => {
    const badTask = { ...board, tasks: [{ ...board.tasks[0], blockers: -1 }] };
    expect(validTeamState(badTask)).toBe(false);
    const badMember = { ...board, members: [{ agentId: 'sub-1' }] };
    expect(validTeamState(badMember)).toBe(false);
    const badTeam = { ...board, team: { id: 7, status: 'open', goal: { objective: 'x', acceptance: [] } } };
    expect(validTeamState(badTeam)).toBe(false);
    expect(validTeamState([])).toBe(false);
    expect(validTeamState(null)).toBe(false);
  });
});

describe('team state fetch protocol', () => {
  it('negotiates the capability once and then reads the board', async () => {
    const calls: string[] = [];
    const request = vi.fn(async (url: any) => {
      calls.push(String(url));
      return response(String(url).includes('/capabilities') ? manifest : board);
    }) as unknown as typeof fetch;

    const first = await fetchTeamState('D:/work', () => ({ Authorization: 'Bearer t' }), {}, request);
    expect(first.state.team?.goal.objective).toBe('Ship it');
    expect(calls).toEqual([
      '/api/superagent/parity/capabilities?workspace=D%3A%2Fwork',
      '/api/superagent/parity/team.state?workspace=D%3A%2Fwork',
    ]);

    calls.length = 0;
    await fetchTeamState('D:/work', () => ({ Authorization: 'Bearer t' }), { negotiated: true }, request);
    expect(calls).toEqual(['/api/superagent/parity/team.state?workspace=D%3A%2Fwork']);
  });

  it('forwards a valid session id on the board read only', async () => {
    const calls: string[] = [];
    const request = vi.fn(async (url: any) => {
      calls.push(String(url));
      return response(board);
    }) as unknown as typeof fetch;

    await fetchTeamState('D:/work', () => ({ Authorization: 'Bearer t' }), { negotiated: true, sessionId: 'sess-chat-1' }, request);
    expect(calls).toEqual(['/api/superagent/parity/team.state?workspace=D%3A%2Fwork&sessionId=sess-chat-1']);

    calls.length = 0;
    await fetchTeamState('D:/work', () => ({ Authorization: 'Bearer t' }), { negotiated: true, sessionId: 'bad session' }, request);
    expect(calls).toEqual(['/api/superagent/parity/team.state?workspace=D%3A%2Fwork']);
  });

  it('refuses to read a Core that does not advertise the board', async () => {
    const request = vi.fn(async () => response({ ...manifest, httpActions: [] })) as unknown as typeof fetch;
    await expect(fetchTeamState('D:/work', () => ({}), {}, request)).rejects.toThrow(/does not advertise/);
  });

  it('surfaces the workspace rejection status and an invalid payload', async () => {
    const reject = vi.fn(async () => response({ success: false }, 403)) as unknown as typeof fetch;
    await expect(fetchTeamState('D:/work', () => ({}), { negotiated: true }, reject)).rejects.toThrow(/403/);

    const invalid = vi.fn(async () => response({ team: 'nope' })) as unknown as typeof fetch;
    await expect(fetchTeamState('D:/work', () => ({}), { negotiated: true }, invalid)).rejects.toThrow(/Invalid team board/);
  });

  it('requires a workspace before any request', async () => {
    const request = vi.fn(async () => response(board)) as unknown as typeof fetch;
    await expect(fetchTeamState('', () => ({}), {}, request)).rejects.toThrow(/Select a workspace/);
    expect(request).not.toHaveBeenCalled();
  });
});

describe('team board ordering and counters', () => {
  it('orders live work before terminal work', () => {
    const ordered = sortTeamTasks([
      task({ id: 'done', status: 'done' }),
      task({ id: 'review', status: 'review' }),
      task({ id: 'run', status: 'in_progress' }),
      task({ id: 'blocked', status: 'blocked' }),
      task({ id: 'pending', status: 'pending' }),
    ]).map(entry => entry.id);
    expect(ordered).toEqual(['run', 'blocked', 'review', 'pending', 'done']);
  });

  it('breaks ties by id and ranks unknown statuses last', () => {
    const ordered = sortTeamTasks([
      task({ id: 'b', status: 'claimed' }),
      task({ id: 'a', status: 'claimed' }),
      task({ id: 'z', status: 'mystery' }),
    ]).map(entry => entry.id);
    expect(ordered).toEqual(['a', 'b', 'z']);
    expect(teamTaskStatusRank('mystery')).toBeGreaterThan(teamTaskStatusRank('done'));
  });

  it('treats claimed, in_progress, blocked and review as live work', () => {
    expect(isLiveTeamTask(task({ status: 'claimed' }))).toBe(true);
    expect(isLiveTeamTask(task({ status: 'in_progress' }))).toBe(true);
    expect(isLiveTeamTask(task({ status: 'blocked' }))).toBe(true);
    expect(isLiveTeamTask(task({ status: 'review' }))).toBe(true);
    expect(isLiveTeamTask(task({ status: 'pending' }))).toBe(false);
    expect(isLiveTeamTask(task({ status: 'done' }))).toBe(false);
  });

  it('computes completion percentage and never divides by zero', () => {
    expect(teamBoardProgress({ total: 0, pending: 0, claimed: 0, done: 0 })).toBe(0);
    expect(teamBoardProgress({ total: 4, pending: 1, claimed: 2, done: 1 })).toBe(25);
    expect(teamBoardProgress({ total: 3, pending: 0, claimed: 0, done: 3 })).toBe(100);
  });

  it('sums reported blockers', () => {
    expect(totalTeamBlockers([task({ blockers: 1 }), task({ blockers: 2 })])).toBe(3);
    expect(totalTeamBlockers([])).toBe(0);
  });
});

describe('claim lease countdown', () => {
  it('returns null when the task holds no lease', () => {
    expect(leaseSecondsRemaining(null, 1_000)).toBeNull();
    expect(formatLeaseRemaining(null, 1_000)).toBeNull();
  });

  it('never reports negative time for an expired lease', () => {
    expect(leaseSecondsRemaining(1_000, 5_000)).toBe(0);
    expect(formatLeaseRemaining(1_000, 5_000)).toBe('lease expired');
  });

  it('formats seconds, minutes and hours', () => {
    expect(formatLeaseRemaining(31_000, 1_000)).toBe('lease 30s');
    expect(formatLeaseRemaining(91_000, 1_000)).toBe('lease 1m 30s');
    expect(formatLeaseRemaining(3_601_000, 1_000)).toBe('lease 1h 0m');
  });

  it('rounds a partial second up so a live lease never reads as expired', () => {
    expect(leaseSecondsRemaining(1_500, 1_000)).toBe(1);
  });
});

describe('contract conformance with the real Core builder', () => {
  it('accepts a payload captured from buildTeamStatePayload', () => {
    expect(validTeamState(CORE_CAPTURED_PAYLOAD)).toBe(true);
  });

  it('derives exactly what the panel renders from that payload', () => {
    expect(teamBoardProgress(CORE_CAPTURED_PAYLOAD.counts)).toBe(33);
    expect(totalTeamBlockers(CORE_CAPTURED_PAYLOAD.tasks)).toBe(1);
    expect(sortTeamTasks(CORE_CAPTURED_PAYLOAD.tasks).map(entry => entry.id)).toEqual(['t1', 't2', 't3']);
    expect(formatLeaseRemaining(CORE_CAPTURED_PAYLOAD.tasks[0].leaseExpiresAt, 1_800_000_000_000)).toBe('lease 10m 00s');
  });

  it('rejects the payload a renamed field would produce', () => {
    const { blockers, ...withoutBlockers } = CORE_CAPTURED_PAYLOAD.tasks[0];
    expect(blockers).toBe(1);
    expect(validTeamState({
      ...CORE_CAPTURED_PAYLOAD,
      tasks: [withoutBlockers],
      counts: { total: 1, pending: 0, claimed: 1, done: 0 },
    })).toBe(false);
  });
});