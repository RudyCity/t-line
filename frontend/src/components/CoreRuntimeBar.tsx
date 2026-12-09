import type { CoreStatus } from '../services/coreStatus';
import type { CoreReconnectNotice } from '../services/coreReconnectNotice';

export interface CoreRuntimeBarProps {
  status: CoreStatus | null;
  notice: CoreReconnectNotice | null;
  starting: boolean;
  /** The bridge socket is open, so a resume frame can actually be delivered. */
  canSend: boolean;
  onStart: () => void;
  onRefreshStatus: () => void;
  onCheckConnection: () => void;
  onResume: () => void;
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

const buttonClass =
  'rounded-md border px-2.5 py-1 transition-transform active:scale-[0.975] disabled:opacity-40';

/**
 * The one readiness surface above the transcript, for both the Core process and
 * the bound session. It used to be two stacked bars - a process status bar and a
 * reconnect banner - that repeated the same failure and split the repair actions.
 * A process the assistant cannot use wins the message (starting the Core is the
 * only useful repair then); otherwise a session notice does; otherwise the
 * process status does. Every applicable action stays reachable from this bar.
 */
export function CoreRuntimeBar({
  status,
  notice,
  starting,
  canSend,
  onStart,
  onRefreshStatus,
  onCheckConnection,
  onResume,
}: CoreRuntimeBarProps) {
  const sessionNotice = notice && notice.phase !== 'connected' ? notice : null;
  if (!sessionNotice && (!status || status.phase === 'ready')) return null;

  const processUnusable =
    status !== null && (status.phase === 'absent' || status.phase === 'unconfigured' || status.phase === 'stopped');
  const tone = processUnusable || sessionNotice ? 'var(--color-warning)' : PHASE_TONE[status!.phase] ?? 'var(--color-warning)';
  const canStart = status?.phase === 'absent' && status.autoStartAllowed;
  const retryHint = status?.phase === 'starting' && status.nextRetryInMs
    ? ` · next retry in ${Math.max(1, Math.round(status.nextRetryInMs / 1000))}s`
    : '';
  const message = processUnusable || !sessionNotice ? status?.message ?? '' : sessionNotice.message;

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
        {message}{retryHint}
      </span>
      {canStart && (
        <button
          type="button"
          onClick={onStart}
          disabled={starting}
          aria-label="Start the SuperAgent Core"
          aria-busy={starting}
          className={buttonClass}
          style={{ borderColor: 'var(--border-color)', color: 'var(--text-main)' }}
        >
          {starting ? 'Starting…' : 'Start Core'}
        </button>
      )}
      {sessionNotice ? (
        <>
          {sessionNotice.phase === 'explicit_resume_required' && (
            <button
              type="button"
              onClick={onResume}
              disabled={!canSend}
              aria-label="Resume saved session after worker crash"
              className={`${buttonClass} font-semibold`}
              style={{ borderColor: 'color-mix(in srgb, var(--color-warning) 50%, var(--border-color))' }}
            >
              Resume saved session
            </button>
          )}
          {sessionNotice.phase === 'review_required' && (
            <span style={{ color: 'var(--color-warning)' }}>
              Inspect saved chat and tool results before submitting again.
            </span>
          )}
          <button
            type="button"
            onClick={onCheckConnection}
            aria-label="Check Core connection"
            className={buttonClass}
            style={{ borderColor: 'var(--border-color)', color: 'var(--text-main)' }}
          >
            Check connection
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={onRefreshStatus}
          aria-label="Re-check Core status"
          className={buttonClass}
          style={{ borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}
        >
          Re-check
        </button>
      )}
    </div>
  );
}
