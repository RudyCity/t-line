import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, RefreshCw, Users } from 'lucide-react';
import {
  emptyTeamState,
  fetchTeamState,
  formatLeaseRemaining,
  isLiveTeamTask,
  sortTeamTasks,
  totalTeamBlockers,
  teamBoardProgress,
  type TeamBoardTask,
  type TeamStatePayload,
} from './superAgentTeamState';
import { getAuthHeader } from './SuperAgentConsoleUtils';

const POLL_INTERVAL_MS = 5000;
const LEASE_TICK_MS = 5000;

type Props = {
  workspace: string;
  /**
   * Core session id of the owning chat. Forwarded on each read so the board
   * resolves to that chat's own session-scoped board instead of the newest
   * board on the workspace.
   */
  sessionId?: string;
  /** Opens the owning agent's transcript; the owner id is the subagent id. */
  onSelectAssignee?: (agentId: string) => void;
};

function statusTone(status: string): string {
  if (status === 'done') return 'text-[var(--color-success)]';
  if (status === 'blocked') return 'text-[var(--color-danger)]';
  if (status === 'review') return 'text-[var(--color-warning)]';
  if (status === 'in_progress' || status === 'claimed') return 'text-[var(--color-primary)]';
  return 'text-[var(--text-muted)]';
}

function statusLabel(status: string): string {
  return status.replace(/_/g, ' ').toUpperCase();
}

export function SuperAgentTeamBoard({ workspace, sessionId, onSelectAssignee }: Props) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<TeamStatePayload>(() => emptyTeamState());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState('');
  const [synced, setSynced] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    // A panel from another workspace — or another chat session on the same
    // workspace — must never show the previous board. Collapsing the panel
    // keeps its summary, which is the whole point of the collapsed header.
    setState(emptyTeamState());
    setError('');
    setUnavailable('');
    setSynced(null);
  }, [workspace, sessionId]);

  useEffect(() => {
    if (!open || !workspace) return;
    const abort = new AbortController();
    let disposed = false;
    let pending = false;
    let negotiated = false;
    setLoading(true);
    const refresh = async () => {
      if (pending || disposed || document.hidden) return;
      pending = true;
      try {
        const result = await fetchTeamState(workspace, getAuthHeader, { negotiated, signal: abort.signal, sessionId });
        if (disposed) return;
        negotiated = true;
        setState(result.state);
        setUnavailable('');
        setError('');
        setSynced(Date.now());
      } catch (cause) {
        if (disposed || abort.signal.aborted) return;
        // Re-negotiate after a Core restart; a capability refusal is not an error
        // toast on a panel the user did not ask this Core to support.
        negotiated = false;
        const message = cause instanceof Error ? cause.message : 'Team board unavailable.';
        if (message.includes('does not advertise')) setUnavailable(message);
        else setError(message);
      } finally {
        pending = false;
        if (!disposed) setLoading(false);
      }
    };
    void refresh();
    const interval = window.setInterval(() => { void refresh(); }, POLL_INTERVAL_MS);
    const visibility = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      disposed = true;
      abort.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [workspace, sessionId, open, refreshKey]);

  useEffect(() => {
    if (!open) return;
    // Lease countdowns tick locally between polls; the server timestamp is the
    // only authority, so a clock skew cannot invent time left on a claim.
    // Ticker aligns with the 5s poll so it no longer re-renders the whole
    // board every second; sync immediately on (re)open so a stale `now`
    // from while collapsed never shows a wrong lease label.
    setNow(Date.now());
    const ticker = window.setInterval(() => setNow(Date.now()), LEASE_TICK_MS);
    return () => window.clearInterval(ticker);
  }, [open]);

  const tasks = useMemo(() => sortTeamTasks(state.tasks), [state.tasks]);
  const live = useMemo(() => tasks.filter(isLiveTeamTask), [tasks]);
  const blocked = useMemo(() => totalTeamBlockers(tasks), [tasks]);
  const percent = teamBoardProgress(state.counts);

  const headerHint = state.team
    ? state.counts.done + '/' + state.counts.total + ' done' + (blocked > 0 ? ' · ' + blocked + ' blocked' : '')
    : open ? 'no board' : '(open board)';

  return (
    <div className="border-t border-[var(--border-color)] bg-[var(--bg-card)] text-[11px] font-sans">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="team-board-region"
        aria-label="Toggle team board"
        onClick={() => setOpen(value => !value)}
        className="w-full flex items-center gap-2 px-3 py-1.5 text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--bg-card-hover)] transition-colors duration-200 cursor-pointer active:scale-[0.995]"
      >
        <Users className="w-3.5 h-3.5 text-[var(--color-primary)]" />
        <span className="font-medium text-xs text-[var(--text-main)]">Team board</span>
        <span className="text-[10px] text-[var(--text-muted)] font-mono">{headerHint}</span>
        {blocked > 0 && (
          <span className="flex items-center gap-0.5 text-[10px] text-[var(--color-warning)] font-mono">
            <AlertTriangle className="w-3 h-3" />
            {blocked}
          </span>
        )}
        <span className="ml-auto text-[var(--text-muted)]">
          {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
        </span>
      </button>

      {open && (
        <div
          id="team-board-region"
          role="region"
          aria-label="Shared team board"
          className="px-3 pb-2 max-h-56 overflow-y-auto bg-[var(--bg-main)] border-t border-[var(--border-subtle)]"
        >
          <div className="flex items-center justify-between text-[var(--text-muted)] my-1 text-[10px]">
            <span aria-live="polite">
              {unavailable
                ? 'This Superagent server has no team board API.'
                : synced
                  ? 'Synced ' + new Date(synced).toLocaleTimeString() + ' · poll 5s'
                  : loading ? 'Reading board…' : 'Not synced yet'}
            </span>
            <button
              type="button"
              onClick={() => setRefreshKey(value => value + 1)}
              aria-label="Refresh team board"
              title="Re-read the board from Superagent"
              className="px-1 py-0.5 hover:text-[var(--text-main)] cursor-pointer transition-colors duration-200"
            >
              <RefreshCw className="w-3 h-3" />
            </button>
          </div>

          {error && <div className="text-[var(--color-warning)] py-1" role="status">{error}</div>}

          {state.team ? (
            <>
              <div className="flex items-baseline gap-2">
                <span className="text-[var(--text-main)] font-medium truncate flex-1" title={state.team.goal.objective}>
                  {state.team.goal.objective}
                </span>
                <span className="text-[10px] font-mono text-[var(--text-muted)] shrink-0">
                  {state.team.id} · rev {state.team.goal.revision}
                </span>
              </div>

              <div
                className="mt-1.5 h-1 rounded-full bg-[var(--border-subtle)] overflow-hidden"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                aria-label="Board completion"
              >
                <div
                  className="h-full bg-[var(--color-success)] transition-[width] duration-260 ease-[cubic-bezier(0.16,1,0.3,1)]"
                  style={{ width: percent + '%' }}
                />
              </div>

              <div className="flex items-center gap-2 mt-1 text-[10px] font-mono text-[var(--text-muted)]">
                <span className="text-[var(--color-primary)]">{state.counts.pending} pending</span>
                <span className="text-[var(--color-primary)]">{state.counts.claimed} claimed</span>
                <span className="text-[var(--color-success)]">{state.counts.done} done</span>
                <span className="ml-auto">{state.members.length} member{state.members.length === 1 ? '' : 's'}</span>
                {state.team.goal.acceptance.length > 0 && (
                  <span title={state.team.goal.acceptance.join('\n')}>
                    {state.team.goal.acceptance.length} acceptance
                  </span>
                )}
              </div>

              {tasks.length === 0 ? (
                <div className="text-[var(--text-muted)] py-1 text-[11px]">The lead has not added tasks yet.</div>
              ) : (
                <div className="mt-1">
                  {tasks.map(task => (
                    <TaskRow key={task.id} task={task} now={now} onSelectAssignee={onSelectAssignee} />
                  ))}
                </div>
              )}

              {live.length === 0 && tasks.length > 0 && (
                <div className="text-[var(--text-muted)] py-0.5 text-[10px]">No task is currently claimed.</div>
              )}
            </>
          ) : (
            <div className="text-[var(--text-muted)] py-1 text-[11px]">
              No shared team board in this workspace. The lead agent creates one with
              {' '}<code className="font-mono text-[var(--text-main)]">team_create</code>{' '}
              when team coordination is enabled in Superagent.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function TaskRow({ task, now, onSelectAssignee }: {
  task: TeamBoardTask;
  now: number;
  onSelectAssignee?: (agentId: string) => void;
}) {
  const lease = formatLeaseRemaining(task.leaseExpiresAt, now);
  const owner = task.assignee;
  return (
    <div className="py-1 border-t border-[var(--border-subtle)] flex gap-2 items-center text-[11px]">
      <span
        aria-hidden="true"
        className={
          'w-1.5 h-1.5 rounded-full shrink-0 ' +
          (task.status === 'blocked' || task.status === 'cancelled'
            ? 'bg-[var(--color-danger)]'
            : task.status === 'done'
              ? 'bg-[var(--color-success)]'
              : task.status === 'review'
                ? 'bg-[var(--color-warning)]'
                : 'bg-[var(--color-primary)]')
        }
      />
      <span className="text-[10px] font-mono text-[var(--text-muted)] shrink-0 w-14 truncate" title={task.id}>
        {task.id}
      </span>
      <span className="truncate flex-1 text-[var(--text-main)]" title={task.title}>{task.title}</span>
      {task.blockers > 0 && (
        <span
          className="text-[10px] font-mono text-[var(--color-warning)] shrink-0"
          title={task.blockers + ' blocker(s) reported'}
        >
          {task.blockers}⚠
        </span>
      )}
      {task.dependsOn.length > 0 && (
        <span className="text-[10px] font-mono text-[var(--text-muted)] shrink-0" title={'Depends on ' + task.dependsOn.join(', ')}>
          dep:{task.dependsOn.length}
        </span>
      )}
      {owner ? (
        onSelectAssignee ? (
          <button
            type="button"
            onClick={() => onSelectAssignee(owner)}
            aria-label={'Open agent ' + owner}
            className="text-[10px] font-mono text-[var(--color-primary)] hover:underline shrink-0 max-w-[9rem] truncate cursor-pointer transition-colors duration-200"
            title={'Open agent ' + owner}
          >
            {owner}
          </button>
        ) : (
          <span className="text-[10px] font-mono text-[var(--color-primary)] shrink-0 max-w-[9rem] truncate" title={owner}>
            {owner}
          </span>
        )
      ) : (
        <span className="text-[10px] font-mono text-[var(--text-muted)] shrink-0">unclaimed</span>
      )}
      {lease && (
        <span
          className="text-[10px] font-mono text-[var(--text-muted)] shrink-0 tabular-nums"
          title={'Claim lease expires at ' + new Date(task.leaseExpiresAt as number).toLocaleTimeString()}
        >
          {lease}
        </span>
      )}
      <span className={'text-[10px] font-mono shrink-0 ' + statusTone(task.status)}>{statusLabel(task.status)}</span>
    </div>
  );
}
