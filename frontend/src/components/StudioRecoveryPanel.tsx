import { useEffect, useMemo, useState } from 'react';
import { History, RotateCcw, Loader2 } from 'lucide-react';
import { studioApi, type StudioRevisionSnapshot } from '../services/studioApi';

interface Props {
  workspacePath: string;
  projectId: string;
  revision: number;
  busy: boolean;
  onRestore: (revision: number) => void;
}

function formatWhen(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function behindLabel(currentRevision: number, checkpointRevision: number): string {
  const behind = Math.max(1, currentRevision - checkpointRevision);
  return behind === 1 ? '1 edit behind' : behind + ' edits behind';
}

/** Immutable server checkpoints, not a browser-local draft. The project
 * remains saved after a crash even when no editor session is running. */
export function StudioRecoveryPanel({ workspacePath, projectId, revision, busy, onRestore }: Props) {
  const [history, setHistory] = useState<StudioRevisionSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true);
    setHistory([]);
    setError('');
    void studioApi.history(workspacePath, projectId).then(result => {
      if (active) setHistory(result.snapshots);
    }).catch(cause => {
      if (active) setError(cause instanceof Error ? cause.message : String(cause));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [workspacePath, projectId, revision]);

  // The Core returns newest-first, but the manager never relies on that order.
  const checkpoints = useMemo(
    () => [...history].sort((left, right) => right.revision - left.revision),
    [history]
  );

  return (
    <details aria-label="Studio project recovery" className="border-b border-[var(--border-color)] bg-[var(--bg-sidebar)] px-4 py-4">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-xs font-semibold">
        <History size={14} /> Revision history
        <span className="rounded border border-[var(--border-color)] px-2 py-1 text-[10px] font-normal">
          {checkpoints.length + (checkpoints.length === 1 ? ' checkpoint' : ' checkpoints')}
        </span>
        <span className="rounded border border-cyan-800/60 bg-cyan-950/40 px-2 py-1 font-mono text-[10px] font-normal text-cyan-300">
          now r{revision}
        </span>
        <span className="ml-auto text-[10px] font-normal text-[var(--text-muted)]">Restore = new revision</span>
      </summary>

      <div className="mt-3 grid gap-2.5">
        <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
          Every saved edit appends an immutable checkpoint. Restoring one commits that content as
          revision {revision + 1}; the current revision is archived first, so nothing is deleted.
        </p>

        {loading && (
          <span className="inline-flex items-center gap-2 text-xs" role="status">
            <Loader2 className="animate-spin" size={12} /> Loading checkpoints…
          </span>
        )}
        {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
        {!loading && !error && !checkpoints.length && (
          <p className="text-xs text-[var(--text-muted)]">
            No checkpoints yet. The first one appears after the next saved edit.
          </p>
        )}

        {checkpoints.map((item, index) => (
          <div
            key={item.revision}
            className="flex items-center justify-between gap-3 rounded border border-[var(--border-color)] p-3"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded border border-[var(--border-color)] bg-[var(--bg-card)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-main)]">
                  r{item.revision}
                </span>
                {index === 0 && (
                  <span className="rounded border border-[var(--color-primary)]/40 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[var(--color-primary)]">
                    latest
                  </span>
                )}
                <span className="truncate text-[11px] text-[var(--text-muted)]">
                  {behindLabel(revision, item.revision)}
                </span>
              </div>
              <p className="mt-1 font-mono text-[10px] text-[var(--text-muted)]">{formatWhen(item.updatedAt)}</p>
            </div>
            <button
              type="button"
              disabled={busy || loading}
              onClick={() => onRestore(item.revision)}
              aria-label={'Restore Studio revision ' + item.revision}
              title={'Restore revision ' + item.revision + ' as a new revision'}
              className="inline-flex shrink-0 items-center gap-1.5 rounded border border-[var(--border-color)] px-2.5 py-1.5 text-xs hover:bg-[var(--surface-overlay-hover)] disabled:opacity-40"
            >
              <RotateCcw size={12} /> Restore
            </button>
          </div>
        ))}

        {!loading && checkpoints.length > 0 && (
          <p className="text-[10px] leading-relaxed text-[var(--text-muted)]">
            Newest first; the runtime prunes the oldest checkpoints. Undo (Ctrl+Z) reverts a restore while this tab is open.
          </p>
        )}
      </div>
    </details>
  );
}
