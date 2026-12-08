import { useEffect, useRef, useState } from 'react';
import { Activity, ChevronDown, ChevronUp, MessageSquareText,
  Layers3, RefreshCw, AlertTriangle, GitBranch } from 'lucide-react';
import { AgentExecutionTimeline } from './AgentExecutionTimeline';
import type { ConsoleMessage } from './SuperAgentMessageItem';
import type { SubAgentItem } from './SubAgentTerminalModal';
import type { PendingPermission } from './SuperAgentInteractiveCards';
import { AssistantTurnQueue } from './AssistantTurnQueue';
import { AssistantTaskDraftPanel, type AssistantTaskHandoff } from './AssistantTaskDraftPanel';
import { assistantTurnTotals, loadAssistantTurns } from './AssistantTurnApi';
import { getAssistantDrafts, getAssistantTaskEvents,
  cancelAssistantDraft, reconcileAssistantTask,
  type AssistantDraftTask, type AssistantTaskTransitionEvent } from './AssistantTaskDraftApi';
import { getAuthHeader } from './SuperAgentConsoleUtils';
import { getCoreAgentTimeline, type CoreAgentTimelineEvent } from './CoreAgentTimelineApi';
import { streamCoreAgentTimeline } from './CoreAgentTimelineStream';

type ActivityView = 'chat' | 'tasks' | 'timeline';
type ActivitySummary = {
  chatRunning: number; chatPending: number; chatRecoverable: number;
  taskActive: number; taskCompleted: number; taskAttention: number;
};
const empty: ActivitySummary = {
  chatRunning: 0, chatPending: 0, chatRecoverable: 0,
  taskActive: 0, taskCompleted: 0, taskAttention: 0,
};
const activeTaskStatuses = new Set(['queued', 'planning', 'running', 'awaiting_approval']);
const attentionTaskStatuses = new Set(['failed', 'interrupted', 'reconcile_required']);
export function summarizeBackgroundTasks(tasks: readonly AssistantDraftTask[], unverified: readonly string[]) {
  const unknown = new Set(unverified);
  return {
    taskActive: tasks.filter(t => activeTaskStatuses.has(t.status) && !unknown.has(t.taskId)).length,
    taskCompleted: tasks.filter(t => t.status === 'completed').length,
    taskAttention: tasks.filter(t => unknown.has(t.taskId) || attentionTaskStatuses.has(t.status)).length,
  };
}

/** One desktop activity surface. Chat turns and detached tasks keep their OWN
 * session-scoped APIs and permission/recovery policies. Never merge execution. */
export function AssistantActivityCenter({ workspace, sessionId, handoff, onDraftCreated,
  messages = [], subagents = [], pendingPermission = null, onPermissionDecision,
  connected = true, approvalJump = 0, approvalSubmitting = false, approvalFeedback = '',
  defaultOpen = false, sidebarMode = false }: {
  workspace: string; sessionId: string; handoff?: AssistantTaskHandoff | null;
  onDraftCreated?: (submitted: string) => void;
  messages?: readonly ConsoleMessage[]; subagents?: readonly SubAgentItem[];
  pendingPermission?: PendingPermission | null;
  onPermissionDecision?: (decision: boolean | 'session' | 'always') => void;
  connected?: boolean; approvalJump?: number;
  approvalSubmitting?: boolean; approvalFeedback?: string;
  defaultOpen?: boolean; sidebarMode?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [view, setView] = useState<ActivityView>('chat');
  const [summary, setSummary] = useState<ActivitySummary>(empty);
  const [drafts, setDrafts] = useState<AssistantDraftTask[]>([]);
  const [unverifiedIds, setUnverifiedIds] = useState<string[]>([]);
  const [taskEvents, setTaskEvents] = useState<AssistantTaskTransitionEvent[]>([]);
  const eventCursor = useRef(0);
  const [journalError, setJournalError] = useState('');
  const [coreEvents, setCoreEvents] = useState<CoreAgentTimelineEvent[]>([]);
  const coreCursor = useRef(0);
  const [coreError, setCoreError] = useState('');
  const [coreGap, setCoreGap] = useState(false);
  const [timelineTransport, setTimelineTransport] = useState<'connecting'|'streaming'|'fallback'>('connecting');
  const [errors, setErrors] = useState({ chat: '', tasks: '' });
  const [revision, setRevision] = useState(0);
  const [taskControlBusy, setTaskControlBusy] = useState(false);
  const [taskControlMessage, setTaskControlMessage] = useState('');

  useEffect(() => {
    setOpen(defaultOpen); setView('chat'); setSummary(empty); setDrafts([]); setUnverifiedIds([]);
    eventCursor.current = 0; setTaskEvents([]); setJournalError('');
    coreCursor.current = 0; setCoreEvents([]); setCoreError(''); setCoreGap(false);
    setErrors({ chat: '', tasks: '' });
  }, [workspace, sessionId, defaultOpen]);

  useEffect(() => {
    if (!handoff || handoff.workspace !== workspace || handoff.sessionId !== sessionId) return;
    setOpen(true); setView('tasks');
  }, [handoff, workspace, sessionId]);

  useEffect(() => {
    if (!pendingPermission || !workspace || !sessionId) return;
    setOpen(true); setView('timeline');
  }, [pendingPermission?.permissionId, approvalJump, workspace, sessionId]);

  useEffect(() => {
    if (!workspace || !sessionId) return;
    const controller = new AbortController();
    let disposed = false;
    let generation = 0;
    const refresh = async () => {
      const current = ++generation;
      const [chat, tasks] = await Promise.allSettled([
        loadAssistantTurns(workspace, sessionId, getAuthHeader, controller.signal),
        getAssistantDrafts(workspace, sessionId, getAuthHeader, controller.signal),
      ]);
      if (disposed || current !== generation) return;
      if (tasks.status === 'fulfilled') {
        setDrafts(tasks.value.tasks);
        setUnverifiedIds(tasks.value.unverifiedTaskIds || []);
      }
      setSummary(prev => ({
        ...prev,
        ...(chat.status === 'fulfilled' ? (() => {
          const totals = assistantTurnTotals(chat.value);
          return { chatRunning: totals.running, chatPending: totals.pending,
            chatRecoverable: totals.recoverable };
        })() : {}),
        ...(tasks.status === 'fulfilled'
          ? summarizeBackgroundTasks(tasks.value.tasks, tasks.value.unverifiedTaskIds || [])
          : {}),
      }));
      setErrors({
        chat: chat.status === 'rejected' ? 'Chat queue status unavailable' : '',
        tasks: tasks.status === 'rejected' ? 'Background task status unavailable' : '',
      });
    };
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 5000);
    const onVisible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      disposed = true; controller.abort(); window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [workspace, sessionId, revision]);

  // Replay actual Core task-state transitions only while the timeline is visible.
  useEffect(() => {
    if (!open || view !== 'timeline' || !workspace || !sessionId) return;
    const controller = new AbortController();
    let active = true;
    let pending = false;
    const refreshEvents = async () => {
      if (pending || !active || document.hidden) return;
      pending = true;
      try {
        // Bounded pagination: 400 recorded transitions per refresh, last 600 retained in UI.
        for (let pageIndex = 0; pageIndex < 4; pageIndex++) {
          const snapshot = await getAssistantTaskEvents(workspace, sessionId,
            eventCursor.current, getAuthHeader, controller.signal);
          if (!active || controller.signal.aborted) return;
          if (snapshot.events.length === 0) break;
          eventCursor.current = snapshot.nextCursor;
          setTaskEvents(previous => [...previous, ...snapshot.events].slice(-600));
          if (snapshot.events.length < 100) break;
        }
        setJournalError('');
      } catch (cause) {
        if (active && !controller.signal.aborted)
          setJournalError(cause instanceof Error ? cause.message : 'Task event history unavailable');
      } finally { pending = false; }
    };
    void refreshEvents();
    const timer = window.setInterval(() => { void refreshEvents(); }, 5000);
    const onVisible = () => { if (!document.hidden) void refreshEvents(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false; controller.abort(); window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [open, view, workspace, sessionId]);

  useEffect(() => {
    if (!open || view !== 'timeline' || !workspace || !sessionId) return;
    const controller = new AbortController();
    let active = true;
    let busy = false;
    let streaming = false;
    let connecting = false;
    let retryMs = 1000;
    let retry: number | undefined;
    const append = (events: CoreAgentTimelineEvent[]) => {
      if (!active || !events.length) return;
      setCoreEvents(previous => {
        const seen = new Set(previous.map(event => event.seq));
        return [...previous, ...events.filter(event => !seen.has(event.seq))]
          .sort((a, b) => a.seq - b.seq).slice(-400);
      });
    };
    const fetchEvents = async () => {
      if (!active || busy || streaming || document.hidden) return;
      busy = true;
      try {
        for (let i = 0; i < 4; i++) {
          const page = await getCoreAgentTimeline(workspace, sessionId, coreCursor.current,
            getAuthHeader, controller.signal);
          if (!active || controller.signal.aborted) return;
          if (page.gap) setCoreGap(true);
          if (!page.events.length) break;
          coreCursor.current = page.nextCursor;
          append(page.events);
          if (page.events.length < 100) break;
        }
        setCoreError('');
      } catch (e) {
        if (active && !controller.signal.aborted)
          setCoreError(e instanceof Error ? e.message : 'Core execution history unavailable');
      } finally { busy = false; }
    };
    const connect = async () => {
      if (!active || connecting || streaming || document.hidden) return;
      connecting = true;
      await fetchEvents(); // Replay gap before attempting live delivery.
      if (!active || controller.signal.aborted) return;
      try {
        setTimelineTransport('connecting');
        streaming = true;
        await streamCoreAgentTimeline(workspace, sessionId, coreCursor.current,
          getAuthHeader, controller.signal, event => {
            if (!active || event.seq <= coreCursor.current) return;
            if (event.seq > coreCursor.current + 1) setCoreGap(true);
            coreCursor.current = event.seq;
            append([event]);
            setCoreError('');
            setTimelineTransport('streaming');
            retryMs = 1000;
          }, () => { if (active) setCoreGap(true); },
          () => { if (active) setTimelineTransport('streaming'); });
      } catch (cause) {
        if (active && !controller.signal.aborted)
          setCoreError(cause instanceof Error ? cause.message : 'Core stream disconnected');
      } finally {
        streaming = false;
        connecting = false;
        if (active && !controller.signal.aborted) {
          setTimelineTransport('fallback');
          retry = window.setTimeout(() => { void connect(); }, retryMs);
          retryMs = Math.min(15000, retryMs * 2);
        }
      }
    };
    void connect();
    // Poll only when streaming is not available, and never re-execute tool actions.
    const interval = window.setInterval(() => {
      if (!streaming && !connecting && !document.hidden) void fetchEvents();
    }, 5000);
    const visible = () => {
      if (!document.hidden && !streaming && !connecting) {
        if (retry !== undefined) window.clearTimeout(retry);
        void connect();
      }
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      active = false; controller.abort(); window.clearInterval(interval);
      if (retry !== undefined) window.clearTimeout(retry);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [open, view, workspace, sessionId]);

  const requestTaskControl = async (task: AssistantDraftTask, action: 'cancel'|'reconcile') => {
    if (taskControlBusy || !workspace || !sessionId) return;
    if (action === 'cancel' && !['queued','running','planning'].includes(task.status)) return;
    if (action === 'reconcile' && !(task.status === 'interrupted' ||
        unverifiedIds.includes(task.taskId))) return;
    if (!window.confirm(action === 'cancel'
        ? 'Request cancellation? A running worker may still be finishing; this does not roll back side effects.'
        : 'Mark this orphaned/interrupted worker for reconciliation? No operations will be replayed.')) return;
    setTaskControlBusy(true);
    try {
      const result = await (action === 'cancel'
        ? cancelAssistantDraft(workspace, sessionId, task.taskId, task.revision, getAuthHeader)
        : reconcileAssistantTask(workspace, sessionId, task.taskId, task.revision, getAuthHeader));
      if (result.success !== true) throw Error('Core did not confirm request');
      setTaskControlMessage(action === 'cancel'
        ? 'Cancellation requested; await verified exit state.' : 'Reconciliation recorded without replay.');
      setRevision(previous => previous + 1);
    } catch (e) {
      setTaskControlMessage(e instanceof Error ? e.message : 'Task control failed');
      setRevision(previous => previous + 1);
    } finally { setTaskControlBusy(false); }
  };
  const currentCount = summary.chatRunning + summary.taskActive;
  const reviewCount = summary.chatRecoverable + summary.taskAttention + (pendingPermission ? 1 : 0);
  const available = Boolean(workspace && sessionId);
  const delayed = Boolean(errors.chat || errors.tasks);
  return (
    <section aria-label="Assistant Activity Center"
      className={sidebarMode
        ? "flex flex-col h-full bg-[var(--bg-sidebar)] font-sans text-[var(--text-main)] overflow-hidden"
        : "shrink-0 border-t border-[var(--border-color)] bg-[var(--bg-card)] font-sans text-[var(--text-main)]"
      }>
      {sidebarMode ? (
        <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-color)] bg-[var(--bg-card)] shrink-0 gap-2">
          <div role="tablist" aria-label="Activity sources" className="flex items-center gap-1 bg-[var(--bg-main)] p-0.5 rounded-md border border-[var(--border-color)] text-xs">
            <button type="button" id="activity-tab-timeline" role="tab" aria-selected={view === 'timeline'}
              aria-controls="activity-panel-timeline" onClick={() => setView('timeline')}
              aria-label="Agent timeline"
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded transition text-xs font-medium cursor-pointer ${
                view === 'timeline'
                  ? 'bg-[var(--bg-card-hover)] text-[var(--text-main)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
              }`}>
              <GitBranch size={13} aria-hidden="true"/>
              <span>Timeline</span>
              {pendingPermission && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" title="1 approval" />}
            </button>
            <button type="button" id="activity-tab-tasks" role="tab" aria-selected={view === 'tasks'}
              aria-controls="activity-panel-tasks" onClick={() => setView('tasks')}
              aria-label="Background tasks"
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded transition text-xs font-medium cursor-pointer ${
                view === 'tasks'
                  ? 'bg-[var(--bg-card-hover)] text-[var(--text-main)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
              }`}>
              <Layers3 size={13} aria-hidden="true"/>
              <span>Tasks</span>
              {(summary.taskActive + summary.taskAttention) > 0 && (
                <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-[var(--color-info)]/10 text-[var(--color-info)] font-mono">
                  {summary.taskActive + summary.taskAttention}
                </span>
              )}
            </button>
            <button type="button" id="activity-tab-chat" role="tab" aria-selected={view === 'chat'}
              aria-controls="activity-panel-chat" onClick={() => setView('chat')}
              aria-label="Chat queue"
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded transition text-xs font-medium cursor-pointer ${
                view === 'chat'
                  ? 'bg-[var(--bg-card-hover)] text-[var(--text-main)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
              }`}>
              <MessageSquareText size={13} aria-hidden="true"/>
              <span>Queue</span>
              {(summary.chatRunning + summary.chatPending) > 0 && (
                <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-[var(--color-info)]/10 text-[var(--color-info)] font-mono">
                  {summary.chatRunning + summary.chatPending}
                </span>
              )}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            {delayed && <AlertTriangle size={13} className="text-amber-400 shrink-0" aria-label="Activity status delayed"/>}
            <button type="button" onClick={() => setRevision(value => value + 1)}
              aria-label="Refresh Activity Center" title="Refresh activity data"
              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--bg-card-hover)] transition cursor-pointer">
              <RefreshCw size={13}/>
            </button>
          </div>
          <button type="button" aria-expanded={open} aria-controls="assistant-activity-content"
            aria-label="Toggle Activity Center" onClick={() => setOpen(value => !value)}
            className="sr-only">Toggle Activity Center</button>
        </div>
      ) : (
        <div className="flex items-center gap-2 px-3 sm:px-4 py-2 border-b border-[var(--border-color)]/60 shrink-0">
          <button type="button" aria-expanded={open} aria-controls="assistant-activity-content"
            aria-label="Toggle Activity Center" onClick={() => setOpen(value => !value)}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left hover:opacity-85 focus-visible:outline-2 focus-visible:outline-[var(--color-primary)]">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--color-primary-glow)] text-[var(--color-primary)]">
              <Activity size={15} aria-hidden="true"/>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-semibold">Activity Center</span>
              <span className="block truncate text-[10px] text-[var(--text-muted)]">
                Chat · tasks · agent timeline · {pendingPermission ? 'Approval waiting' :
                summary.chatPending + ' queued chat · ' + summary.taskCompleted + ' tasks completed'}
              </span>
            </span>
            {currentCount > 0 && <span className="rounded-full bg-[var(--color-primary-glow)] px-2 py-0.5 text-[10px] font-medium text-[var(--color-primary)]">
              {currentCount} active
            </span>}
            {reviewCount > 0 && <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-400">
              {reviewCount} review
            </span>}
            {delayed && <AlertTriangle size={14} className="text-amber-400" aria-label="Activity status delayed"/>}
            {open ? <ChevronDown size={15} className="text-[var(--text-muted)]"/> :
              <ChevronUp size={15} className="text-[var(--text-muted)]"/>}
          </button>
          <button type="button" onClick={() => setRevision(value => value + 1)}
            aria-label="Refresh Activity Center" title="Refresh activity counts"
            className="shrink-0 rounded-lg border border-[var(--border-color)] p-1.5 text-[var(--text-muted)] hover:text-[var(--text-main)] focus-visible:outline-2 focus-visible:outline-[var(--color-primary)]">
            <RefreshCw size={13}/>
          </button>
        </div>
      )}
      <div id="assistant-activity-content" hidden={!open}
        className={sidebarMode ? "flex-1 flex flex-col min-h-0 overflow-y-auto" : "border-t border-[var(--border-color)]"}>
        {!sidebarMode && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-color)] px-3 sm:px-4 py-2 shrink-0 bg-[var(--bg-card)] sticky top-0 z-10">
            <div role="tablist" aria-label="Activity sources" className="flex min-w-0 flex-wrap gap-1.5">
              <button type="button" id="activity-tab-chat" role="tab" aria-selected={view === 'chat'}
                aria-controls="activity-panel-chat" onClick={() => setView('chat')}
                className={'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs ' +
                  (view === 'chat' ? 'border-[var(--color-primary)] bg-[var(--color-primary-glow)] text-[var(--color-primary)]'
                    : 'border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)]')}>
                <MessageSquareText size={14} aria-hidden="true"/> Chat queue
                <span className="opacity-70">{summary.chatRunning + summary.chatPending}</span>
              </button>
              <button type="button" id="activity-tab-tasks" role="tab" aria-selected={view === 'tasks'}
                aria-controls="activity-panel-tasks" onClick={() => setView('tasks')}
                className={'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs ' +
                  (view === 'tasks' ? 'border-[var(--color-primary)] bg-[var(--color-primary-glow)] text-[var(--color-primary)]'
                    : 'border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)]')}>
                <Layers3 size={14} aria-hidden="true"/> Background tasks
                <span className="opacity-70">{summary.taskActive + summary.taskAttention}</span>
              </button>
              <button type="button" id="activity-tab-timeline" role="tab" aria-selected={view === 'timeline'}
                aria-controls="activity-panel-timeline" onClick={() => setView('timeline')}
                className={'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs ' +
                  (view === 'timeline' ? 'border-[var(--color-primary)] bg-[var(--color-primary-glow)] text-[var(--color-primary)]'
                    : 'border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)]')}>
                <GitBranch size={14} aria-hidden="true"/> Agent timeline
                {pendingPermission && <span className="rounded-full bg-amber-500/10 px-1.5 text-amber-400">1 approval</span>}
              </button>
            </div>
            <span className="text-[10px] text-[var(--text-muted)]">This chat session only</span>
          </div>
        )}
          {delayed && <p role="status" className="px-3 sm:px-4 py-1.5 text-[11px] text-amber-400">
            {[errors.chat, errors.tasks].filter(Boolean).join(' · ')}. Last known counts shown.
          </p>}
          {!available ? <p className="px-4 py-3 text-xs text-[var(--text-muted)]">
            Select a workspace and chat session to view activity.
          </p> : (
            <>
              {/* Retain both views while open: switching tabs cannot discard an unsaved draft. */}
              <div role="tabpanel" id="activity-panel-chat" aria-labelledby="activity-tab-chat"
                hidden={view !== 'chat'} className={sidebarMode ? "flex-1 min-h-0 overflow-y-auto" : undefined}>
                <AssistantTurnQueue workspace={workspace} sessionId={sessionId}
                  visible={open && view === 'chat'} embedded/>
              </div>
              <div role="tabpanel" id="activity-panel-tasks" aria-labelledby="activity-tab-tasks"
                hidden={view !== 'tasks'} className={sidebarMode ? "flex-1 min-h-0 overflow-y-auto" : undefined}>
                <AssistantTaskDraftPanel workspace={workspace} sessionId={sessionId}
                  visible={open && view === 'tasks'}
                  handoff={handoff} onDraftCreated={submitted => {
                    onDraftCreated?.(submitted);
                    setRevision(value => value + 1);
                  }} embedded/>
              </div>
              <div role="tabpanel" id="activity-panel-timeline" aria-labelledby="activity-tab-timeline"
                hidden={view !== 'timeline'} className={sidebarMode ? "flex-1 min-h-0 overflow-y-auto" : undefined}>
                {journalError && <p role="status" className="px-4 pt-2 text-xs text-amber-400">
                  Core task history unavailable · {journalError}. Showing available snapshots.
                </p>}
                {coreError && <p role="status" className="px-4 pt-2 text-xs text-amber-400">
                  Core execution history unavailable · {coreError}. Showing available live actions.
                </p>}
                {coreGap && <p role="status" className="px-4 pt-2 text-xs text-amber-400">
                  Older Core execution events were pruned. Recorded sequence may have gaps.
                </p>}
                <p role="status" className="px-4 pt-2 text-[10px] text-[var(--text-muted)]">
                  Timeline delivery: {timelineTransport === 'streaming' ? 'Live stream' :
                    timelineTransport === 'fallback' ? 'Polling fallback' : 'Connecting'}
                </p>
                {taskControlMessage && <p role="status" className="px-4 pt-2 text-xs text-[var(--text-muted)]">
                  {taskControlMessage}
                </p>}
                <AgentExecutionTimeline messages={messages} subagents={subagents} drafts={drafts}
                  onTaskControl={(task, action) => { void requestTaskControl(task, action); }}
                  taskControlBusy={taskControlBusy} onOpenTaskPanel={() => setView('tasks')}
                  coreEvents={coreEvents} taskEvents={taskEvents} unverifiedTaskIds={unverifiedIds} pendingPermission={pendingPermission}
                  approvalSubmitting={approvalSubmitting} approvalFeedback={approvalFeedback}
                  onPermissionDecision={onPermissionDecision} connected={connected}/>
              </div>
            </>
          )}
      </div>
    </section>
  );
}
