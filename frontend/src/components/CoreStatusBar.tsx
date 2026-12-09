import type { CoreStatus } from '../services/coreStatus';

export interface CoreStatusBarProps {
  status: CoreStatus | null;
  starting: boolean;
  onStart: () => void;
  onRefresh: () => void;
}

/** Calm semantic tones; every one resolves through the active canvas theme. */
const PHASE_TONE: Record<string, string> = {
  absent: 'var(--color-warning)',
  starting: 'var(--color-info)',
  degraded: 'var(--color-warning)',
  error: 'var(--color-danger)',
  unconfigured: 'var(--color-danger)',
  stopped: 'var(--color-danger)',
};

/**
 * One readiness surface for the assistant, replacing the three inconsistent
 * signals (system message, reconnect banner, silent spinner). Hidden while the
 * Core is ready: a usable composer is the signal.
 */
export function CoreStatusBar({ status, starting, onStart, onRefresh }: CoreStatusBarProps) {
  if (!status || status.phase === 'ready') return null;

  const tone = PHASE_TONE[status.phase] ?? 'var(--color-warning)';
  const canStart = status.phase === 'absent' && status.autoStartAllowed;
  const retryHint = status.phase === 'starting' && status.nextRetryInMs
    ? ` · next retry in ${Math.max(1, Math.round(status.nextRetryInMs / 1000))}s`
    : '';

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-xs"
      style={{
        borderBottom: '1px solid var(--border-color)',
        background: `color-mix(in srgb, ${tone} 10%, transparent)`,
      }}
    >
      <span
        aria-hidden
        className="inline-block flex-shrink-0 rounded-full"
        style={{ width: 6, height: 6, background: tone }}
      />
      <span className="flex-1 min-w-[220px]" style={{ color: 'var(--text-main)' }}>
        {status.message}{retryHint}
      </span>
      {canStart && (
        <button
          type="button"
          onClick={onStart}
          disabled={starting}
          aria-label="Start the SuperAgent Core"
          aria-busy={starting}
          className="rounded-md border px-2.5 py-1 transition-transform active:scale-[0.975] disabled:opacity-40"
          style={{ borderColor: 'var(--border-color)', color: 'var(--text-main)' }}
        >
          {starting ? 'Starting…' : 'Start Core'}
        </button>
      )}
      <button
        type="button"
        onClick={onRefresh}
        aria-label="Re-check Core status"
        className="rounded-md border px-2.5 py-1 transition-transform active:scale-[0.975]"
        style={{ borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}
      >
        Re-check
      </button>
    </div>
  );
}
