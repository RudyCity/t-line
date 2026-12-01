/**
 * Contract fixture: a payload captured verbatim from the real Superagent Core
 * builder on 2026-12-01.
 *
 * Provenance: `buildTeamStatePayload(undefined, "D:/work/alpha")` from superagent
 * `src/serverRoutes.ts`, driven by `createTeam` + `joinTeam` + `addTasks` +
 * `claimTask` + `updateTask` (blocked and done) against an isolated
 * `SUPERAGENT_CONFIG_DIR`. Regenerate it from the Core rather than editing it by
 * hand: this is the contract, not an approximation of it. If the Core renames a
 * field or drops `counts.claimed`, the conformance test fails before a user sees
 * an empty panel.
 */
export const CORE_CAPTURED_PAYLOAD = {
  team: {
    id: 'team-1',
    status: 'open',
    goal: {
      objective: 'Ship the shared team board panel',
      acceptance: ['panel renders the live board', 'regression tests stay green'],
      revision: 1,
    },
  },
  members: [
    { agentId: 'sub-1', role: 'coder', status: 'active', currentTaskId: 't1' },
    { agentId: 'sub-2', role: 'reviewer', status: 'active', currentTaskId: 't3' },
  ],
  tasks: [
    {
      id: 't1', title: 'Wire the board panel', status: 'in_progress', assignee: 'sub-1',
      leaseExpiresAt: 1_800_000_600_000, dependsOn: [], blockers: 1,
    },
    {
      id: 't2', title: 'Write panel regression tests', status: 'pending', assignee: null,
      leaseExpiresAt: null, dependsOn: ['t1'], blockers: 0,
    },
    {
      id: 't3', title: 'Audit lease expiry copy', status: 'done', assignee: 'sub-2',
      leaseExpiresAt: null, dependsOn: [], blockers: 0,
    },
  ],
  counts: { total: 3, pending: 1, claimed: 1, done: 1 },
};
