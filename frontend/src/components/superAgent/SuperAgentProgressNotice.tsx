import React from 'react';
import { RefreshCw } from 'lucide-react';

interface SuperAgentProgressNoticeProps {
  message: string;
  /** Whole seconds since the run started; shows a stopwatch while it is set. */
  elapsedSeconds?: number;
}

const formatElapsed = (seconds: number): string => {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
};

/**
 * Transient agent-runtime progress such as "Queued...", "Thinking..." or
 * "Waiting for agent session to become ready...".
 *
 * Deliberately plain: one small spinner, one muted line and, while a run is
 * live, one tabular stopwatch. No card, border or accent tile. It still
 * inherits the active theme, so it never pins a palette that fights Clean
 * Light, Warm Sepia or a custom accent.
 */
export const SuperAgentProgressNotice: React.FC<SuperAgentProgressNoticeProps> = ({
  message,
  elapsedSeconds,
}) => (
  <div
    className="sa-progress-notice motion-transient"
    role="status"
    aria-live="polite"
    aria-atomic="true"
    aria-label={message ? undefined : 'SuperAgent is working'}
  >
    <RefreshCw size={12} className="sa-progress-notice-icon animate-spin" aria-hidden="true" />
    {message && <span className="sa-progress-notice-text">{message}</span>}
    {typeof elapsedSeconds === 'number' && (
      <span className="sa-progress-notice-elapsed" aria-hidden="true">
        {formatElapsed(elapsedSeconds)}
      </span>
    )}
  </div>
);

export default SuperAgentProgressNotice;
