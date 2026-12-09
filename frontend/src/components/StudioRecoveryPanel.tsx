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
    <details aria-label="Studio project recovery" className="border-b border-[var(--border-color)] bg-[var(--bg-sidebar)] px-4 py-3">
      <summary className="flex cursor-pointer items-center gap-2 text-[11px] font-semibold text-[var(--text-main)]">
        <History size={13} className="text-[var(--text-muted)]" />
        Revision history
        <span className="ml-auto font-mono text-[10px] font-normal text-[var(--text-muted)]">
          {checkpoints.length + (checkpoints.length === 1 ? ' checkpoint' : ' checkpoints')}
        </span>
        <span className="font-mono text-[10px] font-normal text-cyan-300/80">now r{revision}</span>
      </summary>

      <div className="mt-1">
        {loading && (
          <p className="inline-flex items-center gap-2 py-2 text-[10px] text-[var(--text-muted)]" role="status">
            <Loader2 className="animate-spin" size={11} /> Loading checkpoints…
          </p>
        )}
        {error && <p role="alert" className="py-2 text-[10px] text-red-400">{error}</p>}
        {!loading && !error && !checkpoints.length && (
          <p className="py-2 text-[10px] text-[var(--text-muted)]">No checkpoints yet.</p>
        )}

        {checkpoints.length > 0 && (
          <div className="mt-1 divide-y divide-[var(--border-color)]">
            {checkpoints.map((item, index) => (
              <div key={item.revision} className="flex items-center gap-2 py-1.5" title={formatWhen(item.updatedAt)}>
                <span className="w-8 shrink-0 font-mono text-[11px] text-[var(--text-muted)]">r{item.revision}</span>
                <span className="min-w-0 flex-1 truncate text-[10px] text-[var(--text-muted)]">
                  {behindLabel(revision, item.revision)}
                </span>
                {index === 0 && (
                  <span className="text-[9px] uppercase tracking-wider text-[var(--text-muted)]/70">latest</span>
                )}
                <button
                  type="button"
                  disabled={busy || loading}
                  onClick={() => onRestore(item.revision)}
                  aria-label={'Restore Studio revision ' + item.revision}
                  title={'Restore revision ' + item.revision + ' as a new revision'}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-overlay-hover)] hover:text-[var(--text-main)] disabled:opacity-40"
                >
                  <RotateCcw size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        {!loading && checkpoints.length > 0 && (
          <p className="mt-1 text-[10px] text-[var(--text-muted)]">Restore saves a new revision · Ctrl+Z undoes it</p>
        )}
      </div>
    </details>
  );
}
