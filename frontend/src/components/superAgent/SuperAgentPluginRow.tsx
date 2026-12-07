import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, FileText, ShieldAlert, Terminal } from 'lucide-react';
import type { PluginStatus, PluginUiView } from './pluginTypes';
import { statusStyle } from './pluginTypes';
import { fetchPluginLogs, fetchPluginUiViews, runPluginAction, type AuthHeaders } from './pluginApi';
import { PluginUiViewRenderer } from './PluginUiViewRenderer';

interface SuperAgentPluginRowProps {
  plugin: PluginStatus;
  workspace?: string;
  getAuthHeader: AuthHeaders;
  onChanged: () => void;
}

type PendingAction = 'enable' | 'disable' | 'promote' | 'discard';

const ACTION_LABEL: Record<PendingAction, string> = {
  enable: 'Enable',
  disable: 'Disable',
  promote: 'Promote & enable',
  discard: 'Discard',
};

const CONFIRM_LABEL: Record<PendingAction, string> = {
  enable: 'Confirm enable',
  disable: 'Confirm disable',
  promote: 'Confirm promote',
  discard: 'Confirm discard',
};

export const SuperAgentPluginRow: React.FC<SuperAgentPluginRowProps> = ({
  plugin,
  workspace,
  getAuthHeader,
  onChanged,
}) => {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [logs, setLogs] = useState<string[]>([]);
  const [logsMatched, setLogsMatched] = useState(false);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [uiViews, setUiViews] = useState<PluginUiView[] | null>(null);
  const [uiViewsLoading, setUiViewsLoading] = useState(false);
  const [uiViewsError, setUiViewsError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<PendingAction | null>(null);
  const [busy, setBusy] = useState<PendingAction | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const confirmTimer = useRef<number | null>(null);

  useEffect(() => () => {
    if (confirmTimer.current !== null) window.clearTimeout(confirmTimer.current);
  }, []);

  const style = statusStyle(plugin.status);
  const errors = plugin.issues.filter((issue) => issue.severity === 'error');

  const run = useCallback(
    async (action: PendingAction) => {
      setBusy(action);
      setActionError(null);
      const result = await runPluginAction(plugin.id, action, getAuthHeader, workspace);
      setBusy(null);
      setConfirm(null);
      if (!result.ok) {
        setActionError(result.error || 'Action failed.');
        return;
      }
      onChanged();
    },
    [getAuthHeader, onChanged, plugin.id, workspace],
  );

  const requestAction = useCallback(
    (action: PendingAction) => {
      if (confirm !== action) {
        setConfirm(action);
        if (confirmTimer.current !== null) window.clearTimeout(confirmTimer.current);
        confirmTimer.current = window.setTimeout(() => setConfirm(null), 5000);
        return;
      }
      if (confirmTimer.current !== null) window.clearTimeout(confirmTimer.current);
      void run(action);
    },
    [confirm, run],
  );

  const toggleLogs = useCallback(async () => {
    if (logsOpen) {
      setLogsOpen(false);
      return;
    }
    setLogsOpen(true);
    if (logs.length > 0 || logsLoading) return;
    setLogsLoading(true);
    setLogsError(null);
    try {
      const payload = await fetchPluginLogs(plugin.id, getAuthHeader, workspace, 40);
      setLogs(payload.lines);
      setLogsMatched(payload.matched);
    } catch (error: any) {
      setLogsError(error?.message || String(error));
    } finally {
      setLogsLoading(false);
    }
  }, [getAuthHeader, logs.length, logsLoading, logsOpen, plugin.id, workspace]);

  const loadUiViews = useCallback(async () => {
    if (uiViewsLoading) return;
    setUiViewsLoading(true);
    setUiViewsError(null);
    try {
      setUiViews(await fetchPluginUiViews(plugin.id, getAuthHeader, workspace));
    } catch (error: any) {
      setUiViewsError(error?.message || String(error));
    } finally {
      setUiViewsLoading(false);
    }
  }, [getAuthHeader, plugin.id, uiViewsLoading, workspace]);

  const toggleDetails = useCallback(() => {
    const next = !detailsOpen;
    setDetailsOpen(next);
    if (next && uiViews === null) void loadUiViews();
  }, [detailsOpen, loadUiViews, uiViews]);

  const actions: PendingAction[] = plugin.status === 'staged'
    ? ['promote', 'discard']
    : plugin.status === 'quarantined'
      ? []
      : plugin.status === 'loaded' && plugin.active
        ? ['disable']
        : ['enable'];

  return (
    <li
      className={`rounded-lg border bg-[var(--bg-sidebar)] ${
        plugin.status === 'quarantined' ? 'border-rose-500/40' : 'border-[var(--border-color)]'
      }`}
    >
      <div className="px-3 py-2">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`} aria-hidden="true" />
            <span className="font-mono text-[11px] text-[var(--text-main)] truncate">{plugin.id}</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[var(--border-color)] text-[var(--text-muted)]">
              {plugin.trust}
            </span>
            {plugin.legacy && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[var(--border-color)] text-[var(--text-muted)]">
                legacy
              </span>
            )}
            <span className={`text-[10px] font-mono ${style.text}`}>{style.label}</span>
          </div>
          <span className="text-[10px] font-mono text-[var(--text-muted)] tabular-nums shrink-0">
            T{plugin.toolNames.length} C{plugin.commandNames.length} E{plugin.eventNames.length} P
            {plugin.promptIds.length}
          </span>
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-mono text-[var(--text-muted)]">
          <span>net {plugin.permissions.net ? 'on' : 'off'}</span>
          {plugin.permissions.exec.length > 0 && <span>exec {plugin.permissions.exec.join(',')}</span>}
          {plugin.permissions.fsWrite.length > 0 && <span>write {plugin.permissions.fsWrite.join(',')}</span>}
          {plugin.permissions.env.length > 0 && <span>env {plugin.permissions.env.join(',')}</span>}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {actions.map((action) => {
            const isDanger = action === 'discard' || action === 'disable';
            const isPrimary = !isDanger;
            const label = confirm === action ? CONFIRM_LABEL[action] : ACTION_LABEL[action];
            return (
              <button
                key={action}
                type="button"
                onClick={() => requestAction(action)}
                disabled={busy !== null}
                aria-label={`${ACTION_LABEL[action]} plugin ${plugin.id}`}
                className={`px-2 py-1 rounded-md border text-[10px] font-medium transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]/60 ${
                  isPrimary
                    ? 'border-[var(--color-primary)]/40 text-[var(--color-primary)] hover:bg-[var(--color-primary)]/15'
                    : 'border-rose-500/40 text-rose-500 hover:bg-rose-500/10'
                }`}
              >
                {busy === action ? 'Working…' : label}
              </button>
            );
          })}

          <button
            type="button"
            onClick={toggleDetails}
            aria-expanded={detailsOpen}
            aria-label={`Toggle details for ${plugin.id}`}
            className="px-2 py-1 rounded-md border border-[var(--border-color)] text-[10px] text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--surface-overlay-hover)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]/60 inline-flex items-center gap-1"
          >
            {detailsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            Details
          </button>

          <button
            type="button"
            onClick={() => void toggleLogs()}
            aria-expanded={logsOpen}
            aria-label={`Toggle logs for ${plugin.id}`}
            className="px-2 py-1 rounded-md border border-[var(--border-color)] text-[10px] text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--surface-overlay-hover)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]/60 inline-flex items-center gap-1"
          >
            <Terminal className="w-3 h-3" />
            Logs
          </button>
        </div>

        {actionError && (
          <div role="alert" className="mt-2 text-[10px] text-rose-500">
            {actionError}
          </div>
        )}

        {errors.length > 0 && (
          <div className="mt-1.5 space-y-1">
            {errors.map((issue) => (
              <div key={`${plugin.id}-${issue.code}`} className="flex items-start gap-1.5 text-[10px] text-rose-500">
                <ShieldAlert className="w-3 h-3 mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  <span className="font-mono">{issue.code}</span>: {issue.message}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {detailsOpen && (
        <div className="border-t border-[var(--border-color)] px-3 py-2 space-y-1.5 text-[10px]">
          <div className="flex items-center gap-1.5 text-[var(--text-muted)]">
            <FileText className="w-3 h-3" aria-hidden="true" />
            <span className="font-mono break-all">{plugin.sourceFile || `${plugin.dirName}/plugin.json`}</span>
          </div>
          <dl className="grid grid-cols-[64px_1fr] gap-x-2 gap-y-1 font-mono">
            <dt className="text-[var(--text-muted)]">tools</dt>
            <dd className="text-[var(--text-main)] break-all">{plugin.toolNames.join(', ') || '—'}</dd>
            <dt className="text-[var(--text-muted)]">commands</dt>
            <dd className="text-[var(--text-main)] break-all">
              {plugin.commandNames.map((name) => `/${name}`).join(', ') || '—'}
            </dd>
            <dt className="text-[var(--text-muted)]">events</dt>
            <dd className="text-[var(--text-main)] break-all">{plugin.eventNames.join(', ') || '—'}</dd>
            <dt className="text-[var(--text-muted)]">prompts</dt>
            <dd className="text-[var(--text-main)] break-all">{plugin.promptIds.join(', ') || '—'}</dd>
            <dt className="text-[var(--text-muted)]">fs</dt>
            <dd className="text-[var(--text-main)] break-all">
              read [{plugin.permissions.fsRead.join(', ')}] · write [{plugin.permissions.fsWrite.join(', ')}]
            </dd>
          </dl>
          {plugin.issues.length > 0 && (
            <ul className="space-y-0.5">
              {plugin.issues.map((issue) => (
                <li key={`${plugin.id}-detail-${issue.code}`} className={issue.severity === 'error' ? 'text-rose-500' : 'text-amber-500'}>
                  [{issue.severity}] <span className="font-mono">{issue.code}</span>: {issue.message}
                </li>
              ))}
            </ul>
          )}

          <div className="mt-2 border-t border-[var(--border-color)] pt-2 space-y-1.5">
            <div className="text-[10px] font-medium text-[var(--text-muted)]">Panels</div>
            {uiViewsLoading && (
              <div role="status" className="text-[10px] text-[var(--text-muted)]">Loading panels…</div>
            )}
            {!uiViewsLoading && uiViewsError && (
              <div role="alert" className="text-[10px] text-rose-500">
                Could not load panels: {uiViewsError}
                <button
                  type="button"
                  onClick={() => void loadUiViews()}
                  className="ml-2 underline underline-offset-2 hover:text-[var(--text-main)]"
                >
                  retry
                </button>
              </div>
            )}
            {!uiViewsLoading && !uiViewsError && uiViews !== null && uiViews.length === 0 && (
              <div className="text-[10px] text-[var(--text-muted)]">No panels declared by this plugin.</div>
            )}
            {!uiViewsLoading && !uiViewsError && uiViews !== null && uiViews.map((view) => (
              <PluginUiViewRenderer key={`${plugin.id}-${view.id}`} view={view} />
            ))}
          </div>
        </div>
      )}

      {logsOpen && (
        <div className="border-t border-[var(--border-color)] px-3 py-2">
          {logsLoading && <div role="status" className="text-[10px] text-[var(--text-muted)]">Loading logs…</div>}
          {!logsLoading && logsError && (
            <div role="alert" className="text-[10px] text-rose-500">
              Could not load logs: {logsError}
            </div>
          )}
          {!logsLoading && !logsError && logs.length === 0 && (
            <div className="text-[10px] text-[var(--text-muted)]">No log entries for this plugin yet.</div>
          )}
          {!logsLoading && !logsError && logs.length > 0 && (
            <>
              {!logsMatched && (
                <div className="mb-1 text-[10px] text-amber-500">
                  No entries mention this plugin; showing the tail.
                </div>
              )}
              <pre className="max-h-40 overflow-auto rounded border border-[var(--border-color)] bg-[var(--bg-card)] p-2 text-[10px] leading-4 text-[var(--text-muted)] font-mono whitespace-pre-wrap break-words">
                {logs.join('\n')}
              </pre>
            </>
          )}
        </div>
      )}
    </li>
  );
};
