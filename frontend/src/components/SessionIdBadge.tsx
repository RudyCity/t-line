import React, { useState } from 'react';
import { Copy, Check } from 'lucide-react';
import { CaptionItem, CaptionStrip } from './chatMeta/CaptionStrip';
import { AccessibleTooltip } from './chatMeta/AccessibleTooltip';

interface SessionIdBadgeProps {
  sessionId: string;
}

export const SessionIdBadge: React.FC<SessionIdBadgeProps> = ({ sessionId }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(sessionId);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = sessionId;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <CaptionStrip className="select-none tracking-wider">
      <AccessibleTooltip content={<span className="break-all">{sessionId}</span>}>
        <CaptionItem className="max-w-[200px] truncate">{sessionId}</CaptionItem>
      </AccessibleTooltip>
      <AccessibleTooltip content={copied ? 'Copied to clipboard' : 'Copy session ID'}>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={copied ? 'Session ID copied' : 'Copy session ID'}
          className={`shrink-0 rounded-sm transition-colors duration-[180ms] ease-[cubic-bezier(0.16,1,0.3,1)] hover:text-[var(--color-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)] motion-reduce:transition-none ${
            copied ? 'text-[var(--color-success)]' : 'text-[var(--text-muted)]'
          }`}
        >
          {copied ? (
            <Check aria-hidden="true" className="w-3 h-3" />
          ) : (
            <Copy aria-hidden="true" className="w-3 h-3" />
          )}
        </button>
      </AccessibleTooltip>
    </CaptionStrip>
  );
};

export default SessionIdBadge;
