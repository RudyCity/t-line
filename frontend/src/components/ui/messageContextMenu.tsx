import { Copy, Quote } from 'lucide-react';
import { announceCopied, copyTextToClipboard } from '../../utils/clipboard';
import type { ContextMenuItem } from './ContextMenu';

export type MessageRole = 'user' | 'assistant' | 'system' | 'thought';

const COPY_LABEL: Record<MessageRole, string> = {
  user: 'Copy prompt',
  assistant: 'Copy message',
  system: 'Copy message',
  thought: 'Copy thought',
};

const MENU_TITLE: Record<MessageRole, string> = {
  user: 'You',
  assistant: 'Assistant',
  system: 'System',
  thought: 'Thought',
};

export function messageMenuTitle(role: MessageRole): string {
  return MENU_TITLE[role];
}

/**
 * Put a quoted block in the chat composer without threading new props through
 * the whole console tree; the composer listens for this event.
 */
export function quoteInComposer(text: string): void {
  window.dispatchEvent(new CustomEvent('tline-composer-quote', { detail: { text } }));
}

export function buildMessageContextMenuItems(role: MessageRole, text: string): ContextMenuItem[] {
  return [
    {
      id: 'copy-message',
      label: COPY_LABEL[role],
      icon: <Copy size={13} />,
      shortcut: 'Ctrl+C',
      disabled: text.trim().length === 0,
      onSelect: () => {
        void copyTextToClipboard(text).then(copied => {
          if (copied) announceCopied();
        });
      },
    },
    {
      id: 'quote-in-composer',
      label: 'Quote in composer',
      icon: <Quote size={13} />,
      disabled: text.trim().length === 0,
      onSelect: () => quoteInComposer(text),
    },
  ];
}
