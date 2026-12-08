import React from 'react';
import { RefreshCw } from 'lucide-react';

interface SuperAgentProgressNoticeProps {
  message: string;
}

/**
 * Transient agent-runtime progress such as "Queued...", "Thinking..." or
 * "Waiting for agent session to become ready...".
 *
 * Deliberately plain: one small spinner and one muted line on the canvas, with
 * no card, border or accent tile. It still inherits the active theme, so it
 * never pins a palette that fights Clean Light, Warm Sepia or a custom accent.
 */
export const SuperAgentProgressNotice: React.FC<SuperAgentProgressNoticeProps> = ({ message }) => (
  <div className="sa-progress-notice" role="status" aria-live="polite" aria-atomic="true">
    <RefreshCw size={12} className="sa-progress-notice-icon animate-spin" aria-hidden="true" />
    <span className="sa-progress-notice-text">{message}</span>
  </div>
);

export default SuperAgentProgressNotice;
