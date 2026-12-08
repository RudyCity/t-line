import React from 'react';
import { RefreshCw } from 'lucide-react';

interface SuperAgentProgressNoticeProps {
  message: string;
}

/**
 * Transient agent-runtime progress such as "Queued...", "Thinking..." or
 * "Waiting for agent session to become ready...".
 *
 * The old strip hardcoded an amber alert palette, which clashed with Clean
 * Light, Warm Sepia and every calibrated accent. This one derives its accent
 * from the active theme, so it reads as part of the console in every canvas.
 */
export const SuperAgentProgressNotice: React.FC<SuperAgentProgressNoticeProps> = ({ message }) => (
  <div className="sa-progress-notice" role="status" aria-live="polite" aria-atomic="true">
    <span className="sa-progress-notice-icon" aria-hidden="true">
      <RefreshCw size={13} className="animate-spin" />
    </span>
    <span className="sa-progress-notice-text">{message}</span>
  </div>
);

export default SuperAgentProgressNotice;
