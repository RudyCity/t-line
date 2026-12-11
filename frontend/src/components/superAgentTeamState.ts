/**
 * T-Line team board protocol: strictly read-only and capability-negotiated.
 *
 * The Core owns the shared goal/task board and scopes the response to the
 * workspace the desktop bridge already authenticated, so this client never
 * chooses a workspace or a board. A disabled coordination layer or a workspace
 * without a board is an EMPTY board (`team: null`), never an error: the panel
 * renders an empty state instead of failing or toasting.
 */

export interface TeamBoardGoal {
  objective: string;
  acceptance: string[];
  revision: number;
}

export interface TeamBoard {
  id: string;
  status: string;
  goal: TeamBoardGoal;
}

export interface TeamBoardMember {
  agentId: string;
  role: string;
  status: string;
  currentTaskId: string | null;
}

export interface TeamBoardTask {
  id: string;
  title: string;
  status: string;
  assignee: string | null;
  leaseExpiresAt: number | null;
  dependsOn: string[];
  blockers: number;
}

export interface TeamBoardCounts {
  total: number;
  pending: number;
  claimed: number;
  done: number;
}

export interface TeamStatePayload {
  team: TeamBoard | null;
  members: TeamBoardMember[];
  tasks: TeamBoardTask[];
  counts: TeamBoardCounts;
}

export interface TeamStateResult {
  state: TeamStatePayload;
  negotiated: true;
}

/** Capability id the Core appends for the read-only board. */
export const TEAM_STATE_CAPABILITY_ID = 'team_state';

/**
 * An older Core does not advertise `team_state`; the panel must stay hidden
 * rather than poll a route that does not exist. Appended actions never bump
 * `schemaVersion`, so the gate is the action id, not the contract generation.
 */
export function hasTeamStateCapability(manifest: any): boolean {
  return manifest?.server === 'superagent' && manifest?.schemaVersion === 1 &&
    Array.isArray(manifest.httpActions) && manifest.httpActions.some((action: any) =>
      action?.id === TEAM_STATE_CAPABILITY_ID && action?.method === 'GET' && action?.access === 'read');
}

function isObject(value: any): boolean {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validTask(task: any): boolean {
  return isObject(task) && typeof task.id === 'string' && task.id.length > 0 &&
    typeof task.title === 'string' && typeof task.status === 'string' &&
    (task.assignee === null || typeof task.assignee === 'string') &&
    (task.leaseExpiresAt === null || Number.isFinite(task.leaseExpiresAt)) &&
    Array.isArray(task.dependsOn) && task.dependsOn.every((id: any) => typeof id === 'string') &&
    Number.isSafeInteger(task.blockers) && task.blockers >= 0;
}

function validCounts(counts: any, tasks: TeamBoardTask[]): boolean {
  if (!isObject(counts)) return false;
  const keys = ['total', 'pending', 'claimed', 'done'] as const;
  if (!keys.every(key => Number.isSafeInteger(counts[key]) && counts[key] >= 0)) return false;
  // The Core derives `total` from the task array; reject a self-contradicting
  // payload instead of rendering a progress bar that cannot be trusted.
  return counts.total === tasks.length;
}

/** Accepts both the populated and the empty board (`team: null`). */
export function validTeamState(value: any): value is TeamStatePayload {
  if (!isObject(value) || !Array.isArray(value.members) || !Array.isArray(value.tasks)) return false;
  if (!validCounts(value.counts, value.tasks)) return false;
  if (!value.tasks.every(validTask)) return false;
  if (!value.members.every((member: any) => isObject(member) &&
    typeof member.agentId === 'string' && typeof member.status === 'string')) return false;
  if (value.team === null) return true;
  return isObject(value.team) && typeof value.team.id === 'string' &&
    typeof value.team.status === 'string' && isObject(value.team.goal) &&
    typeof value.team.goal.objective === 'string' && Array.isArray(value.team.goal.acceptance);
}

export function emptyTeamState(): TeamStatePayload {
  return { team: null, members: [], tasks: [], counts: { total: 0, pending: 0, claimed: 0, done: 0 } };
}

/**
 * Negotiate the capability once, then read the board. Same bounded-polling
 * contract as the task monitor: no socket, no cursor, no mutation.
 */
export async function fetchTeamState(
  workspace: string,
  auth: () => Record<string, string>,
  opts: { negotiated?: boolean; signal?: AbortSignal; sessionId?: string } = {},
  request: typeof fetch = fetch,
): Promise<TeamStateResult> {
  if (!workspace) throw new Error('Select a workspace before opening the team board.');
  const headers = auth();
  const base = '/api/superagent/parity/';
  const suffix = '?workspace=' + encodeURIComponent(workspace);
  // The Core scopes the board to the requesting chat session when given its
  // id (the same id the chat runs under), so two chats on one workspace each
  // see their own board. An absent or malformed id is simply not forwarded;
  // the bridge and Core remain the validating gatekeepers.
  const sessionId = opts.sessionId?.trim();
  const teamSuffix = sessionId && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(sessionId)
    ? suffix + '&sessionId=' + encodeURIComponent(sessionId)
    : suffix;
  if (!opts.negotiated) {
    const handshake = await request(base + 'capabilities' + suffix, { headers, signal: opts.signal });
    if (!handshake.ok) throw new Error('SuperAgent team capability unavailable (HTTP ' + handshake.status + ').');
    if (!hasTeamStateCapability(await handshake.json())) {
      throw new Error('Current SuperAgent server does not advertise a team board API.');
    }
  }
  const response = await request(base + 'team.state' + teamSuffix, { headers, signal: opts.signal });
  if (!response.ok) throw new Error('Team board read failed (HTTP ' + response.status + ').');
  const state = await response.json();
  if (!validTeamState(state)) throw new Error('Invalid team board response.');
  return { state, negotiated: true };
}

/**
 * Display order: work that can still move first, terminal work last. `review`
 * and `blocked` sit above `claimed` because they need the lead's attention.
 */
const TASK_STATUS_ORDER: Record<string, number> = {
  in_progress: 0,
  claimed: 1,
  blocked: 2,
  review: 3,
  pending: 4,
  done: 5,
  cancelled: 6,
};

export function teamTaskStatusRank(status: string): number {
  return TASK_STATUS_ORDER[status] ?? 7;
}

export function sortTeamTasks(tasks: TeamBoardTask[]): TeamBoardTask[] {
  return [...tasks].sort((left, right) =>
    teamTaskStatusRank(left.status) - teamTaskStatusRank(right.status) ||
    left.id.localeCompare(right.id));
}

/** Statuses that still represent live work on the board. */
export function isLiveTeamTask(task: TeamBoardTask): boolean {
  return task.status === 'in_progress' || task.status === 'claimed' || task.status === 'blocked' || task.status === 'review';
}

/** Completion ratio for the goal progress bar; 0 when the board is empty. */
export function teamBoardProgress(counts: TeamBoardCounts): number {
  if (!counts.total) return 0;
  return Math.max(0, Math.min(100, Math.round((counts.done / counts.total) * 100)));
}

/**
 * Seconds left on a claim lease. A lease already past its deadline returns 0,
 * not a negative number, so the countdown never renders `-3s`.
 */
export function leaseSecondsRemaining(leaseExpiresAt: number | null, now: number): number | null {
  if (leaseExpiresAt === null || !Number.isFinite(leaseExpiresAt)) return null;
  return Math.max(0, Math.ceil((leaseExpiresAt - now) / 1000));
}

/** Compact countdown label, or null when the task holds no claim lease. */
export function formatLeaseRemaining(leaseExpiresAt: number | null, now: number): string | null {
  const seconds = leaseSecondsRemaining(leaseExpiresAt, now);
  if (seconds === null) return null;
  if (seconds === 0) return 'lease expired';
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (minutes >= 60) return 'lease ' + Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm';
  if (minutes > 0) return 'lease ' + minutes + 'm ' + String(remainder).padStart(2, '0') + 's';
  return 'lease ' + seconds + 's';
}

/** Blocker count across the board, used for the collapsed header hint. */
export function totalTeamBlockers(tasks: TeamBoardTask[]): number {
  return tasks.reduce((sum, task) => sum + (Number.isFinite(task.blockers) ? task.blockers : 0), 0);
}
