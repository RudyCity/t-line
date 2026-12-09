import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Brain, Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import { SuperAgentToolItem } from './SuperAgentToolItem';
import { ChatChart, parseChartSpec } from './superAgent/ChatChart';
import { ChatCard } from './superAgent/ChatCard';
import { parseCardSpec } from './superAgent/cardSpec';
import { ChatMermaid, ChatSequence, ChatSvg, parseFlowchart, parseSequenceDiagram, sanitizeSvg } from './superAgent/ChatDiagram';
import { ChatImage } from './superAgent/ChatImage';
import { AdvisorResultCard, AdvisorResultCardProps } from './SuperAgentInteractiveCards';
import { ContextMenu } from './ui/ContextMenu';
import { useContextMenu } from './ui/useContextMenu';
import { buildMessageContextMenuItems, messageMenuTitle, type MessageRole } from './ui/messageContextMenu';

export interface ConsoleMessage {
  role: 'user' | 'assistant' | 'system' | 'tool' | 'thought' | 'connection';
  text: string;
  /** Epoch ms of the send; rendered as the prompt bubble's datetime. */
  timestamp?: number;
  toolName?: string;
  args?: any;
  result?: any;
}

function tryParseAdvisorPayload(text: string): AdvisorResultCardProps | null {
  if (!text) return null;

  // Check if text starts or contains clear advisor markers
  const isAdvisorText = /\[?(Execution Advisor|Advisor Result|Advisor|Advice|Advisor Warning|Advisor Block)\]?/i.test(text);
  if (!isAdvisorText) return null;

  let verdict: 'PASS' | 'WARN' | 'BLOCK' | 'SUGGESTION' | 'INFO' = 'INFO';
  if (/PASS|APPROVED|SUCCESS/i.test(text)) verdict = 'PASS';
  else if (/WARN|CAUTION/i.test(text)) verdict = 'WARN';
  else if (/BLOCK|FAIL|ERROR|DENIED|HALT/i.test(text)) verdict = 'BLOCK';
  else if (/SUGGESTION|RECOMMEND/i.test(text)) verdict = 'SUGGESTION';

  // Extract confidence if present
  let confidence: number | undefined = undefined;
  const confMatch = text.match(/confidence:?\s*([\d.]+)/i);
  if (confMatch) {
    const parsed = parseFloat(confMatch[1]);
    if (!isNaN(parsed)) confidence = parsed;
  }

  // Parse suggestions
  const suggestions: string[] = [];
  const lines = text.split('\n');
  let summary = '';
  let reasoning = '';
  let inReasoning = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^[•\-\*]\s+/.test(trimmed)) {
      suggestions.push(trimmed.replace(/^[•\-\*]\s+/, ''));
    } else if (/^reasoning:?/i.test(trimmed)) {
      inReasoning = true;
    } else if (inReasoning) {
      reasoning += line + '\n';
    } else if (!summary && trimmed && !/^\[?(Execution Advisor|Advisor Result|Advisor)\]?/i.test(trimmed)) {
      summary = trimmed;
    }
  }

  if (!summary) {
    summary = text.replace(/^\[?(Execution Advisor|Advisor Result|Advisor)\]?:?\s*/i, '').slice(0, 150);
  }

  return {
    title: 'Real-Time Execution Advisor',
    verdict,
    confidence,
    summary,
    suggestions,
    reasoning: reasoning.trim() || undefined,
    rawText: text,
  };
}

function renderInlineMarkdown(
  text: string,
  onOpenFile?: (filePath: string, fileName?: string) => void
): React.ReactNode {
  if (!text) return null;

  const tokens: React.ReactNode[] = [];
  let remaining = text;
  let keyIdx = 0;

  while (remaining.length > 0) {
    // 0. Image: ![alt](url) — remote URLs preview inline, local paths open the file tab.
    const imageMatch = remaining.match(/^!\[([^\]]*)\]\(([^)\s]+)\)/);
    if (imageMatch) {
      tokens.push(
        <ChatImage
          key={keyIdx++}
          alt={imageMatch[1]}
          url={imageMatch[2]}
          onOpenFile={onOpenFile}
        />
      );
      remaining = remaining.slice(imageMatch[0].length);
      continue;
    }

    // 1. Inline code: `code`
    const codeMatch = remaining.match(/^`([^`]+)`/);
    if (codeMatch) {
      tokens.push(
        <code
          key={keyIdx++}
          className="font-mono bg-[var(--bg-card)] text-[var(--color-primary)] px-1 py-0.5 rounded text-[11px] border border-[var(--border-color)]"
        >
          {codeMatch[1]}
        </code>
      );
      remaining = remaining.slice(codeMatch[0].length);
      continue;
    }

    // 2. Bold text: **bold** or __bold__
    const boldMatch = remaining.match(/^(\*\*|__)(.*?)\1/);
    if (boldMatch) {
      tokens.push(
        <strong key={keyIdx++} className="font-semibold text-[var(--text-main)]">
          {renderInlineMarkdown(boldMatch[2], onOpenFile)}
        </strong>
      );
      remaining = remaining.slice(boldMatch[0].length);
      continue;
    }

    // 3. Italic text: *italic* or _italic_
    const italicMatch = remaining.match(/^(\*|_)(.*?)\1/);
    if (italicMatch) {
      tokens.push(
        <em key={keyIdx++} className="italic text-[var(--text-muted)]">
          {renderInlineMarkdown(italicMatch[2], onOpenFile)}
        </em>
      );
      remaining = remaining.slice(italicMatch[0].length);
      continue;
    }

    // 4. Link: [text](url)
    const linkMatch = remaining.match(/^\[([^\]]+)\]\(([^)]+)\)/);
    if (linkMatch) {
      const linkText = linkMatch[1];
      const rawUrl = linkMatch[2];

      const isFileLink = rawUrl.startsWith('file:///') ||
        rawUrl.startsWith('file://') ||
        /^(?:[a-zA-Z]:[\\\/]|\.{1,2}[\\\/]|\/)/.test(rawUrl);

      if (isFileLink && onOpenFile) {
        let filePath = rawUrl;
        if (filePath.startsWith('file:///')) {
          filePath = decodeURIComponent(filePath.slice(8));
        } else if (filePath.startsWith('file://')) {
          filePath = decodeURIComponent(filePath.slice(7));
        } else {
          filePath = decodeURIComponent(filePath);
        }

        // Handle Windows leading slash e.g. /D:/path -> D:/path
        if (/^\/[a-zA-Z]:/.test(filePath)) {
          filePath = filePath.slice(1);
        }

        let targetLine: number | undefined;
        const lineHashMatch = filePath.match(/#L(\d+)(?:-L\d+)?$/i);
        if (lineHashMatch) {
          targetLine = parseInt(lineHashMatch[1], 10);
          filePath = filePath.replace(/#L\d+(?:-L\d+)?$/i, '');
        } else {
          const colonMatch = filePath.match(/:(\d+)$/);
          if (colonMatch) {
            targetLine = parseInt(colonMatch[1], 10);
            filePath = filePath.replace(/:\d+$/, '');
          }
        }

        tokens.push(
          <a
            key={keyIdx++}
            href={rawUrl}
            onClick={(e) => {
              e.preventDefault();
              onOpenFile(filePath, linkText);
              if (targetLine) {
                setTimeout(() => {
                  window.dispatchEvent(
                    new CustomEvent('tline-focus-editor-line', {
                      detail: { filePath, line: targetLine }
                    })
                  );
                }, 150);
              }
            }}
            className="text-[var(--color-primary)] hover:text-[var(--color-primary-hover)] underline font-medium transition-colors cursor-pointer"
            title={`Open ${filePath}${targetLine ? ` at line ${targetLine}` : ''}`}
          >
            {linkText}
          </a>
        );
      } else {
        tokens.push(
          <a
            key={keyIdx++}
            href={rawUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--color-primary)] hover:text-[var(--color-primary-hover)] underline font-medium transition-colors"
          >
            {linkText}
          </a>
        );
      }
      remaining = remaining.slice(linkMatch[0].length);
      continue;
    }

    // Next plain character/word up to next special char (` * _ [ !)
    const nextSpecial = remaining.search(/[`*_\[!]/);
    if (nextSpecial === -1) {
      tokens.push(remaining);
      break;
    } else if (nextSpecial === 0) {
      tokens.push(remaining[0]);
      remaining = remaining.slice(1);
    } else {
      tokens.push(remaining.slice(0, nextSpecial));
      remaining = remaining.slice(nextSpecial);
    }
  }

  return tokens.length === 1 ? tokens[0] : <React.Fragment>{tokens}</React.Fragment>;
}

export function renderMessageContent(
  text: string,
  onOpenFile?: (filePath: string, fileName?: string) => void
) {
  if (!text) return null;

  const rawLines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < rawLines.length) {
    const line = rawLines[i];
    const trimmed = line.trim();

    // 1. [SYS] System Noise Line
    if (trimmed.startsWith('[SYS]')) {
      blocks.push(
        <div key={i} className="text-[10px] text-[var(--text-muted)] font-mono tracking-tight leading-normal my-0.5 opacity-80">
          {line}
        </div>
      );
      i++;
      continue;
    }

    // 2. Fenced Code Block: ```lang ... ```
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < rawLines.length && !rawLines[i].trim().startsWith('```')) {
        codeLines.push(rawLines[i]);
        i++;
      }
      if (i < rawLines.length) i++;
      const codeText = codeLines.join('\n');

      // ```chart / ```card / ```mermaid / ```svg fences carry structured payloads.
      const langLower = lang.toLowerCase();
      const chartSpec = langLower === 'chart' ? parseChartSpec(codeText) : null;
      if (chartSpec) {
        blocks.push(<ChatChart key={`chart-${i}`} spec={chartSpec} />);
        continue;
      }
      const cardSpec = langLower === 'card' ? parseCardSpec(codeText) : null;
      if (cardSpec) {
        blocks.push(<ChatCard key={`card-${i}`} spec={cardSpec} />);
        continue;
      }
      const graph = langLower === 'mermaid' || langLower === 'flowchart' ? parseFlowchart(codeText) : null;
      if (graph) {
        blocks.push(<ChatMermaid key={`diagram-${i}`} graph={graph} />);
        continue;
      }
      const sequence = langLower === 'mermaid' || langLower === 'sequence' ? parseSequenceDiagram(codeText) : null;
      if (sequence) {
        blocks.push(<ChatSequence key={`sequence-${i}`} graph={sequence} />);
        continue;
      }
      const svgMarkup = langLower === 'svg' ? sanitizeSvg(codeText) : null;
      if (svgMarkup) {
        blocks.push(<ChatSvg key={`svg-${i}`} markup={svgMarkup} />);
        continue;
      }

      blocks.push(
        <div key={`code-${i}`} className="my-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] overflow-hidden font-mono text-xs ">
          <div className="flex items-center justify-between px-3 py-1 bg-[var(--panel-header-bg)] border-b border-[var(--border-color)] text-[10px] text-[var(--text-muted)]">
            <span className="font-semibold text-[var(--color-primary)] uppercase tracking-wider">{lang || 'code'}</span>
            <button
              onClick={() => navigator.clipboard.writeText(codeText)}
              className="hover:text-[var(--text-main)] transition text-[10px] px-2 py-0.5 rounded bg-[var(--bg-sidebar)] hover:bg-[var(--surface-overlay-hover)] font-sans border border-[var(--border-color)]"
            >
              Copy
            </button>
          </div>
          <pre className="p-3 overflow-x-auto text-[var(--text-main)] text-[11px] leading-relaxed font-mono whitespace-pre custom-scrollbar">
            {codeText}
          </pre>
        </div>
      );
      continue;
    }

    // 3. Markdown Table: line starts and ends with | or contains |
    if (trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length > 2) {
      const tableLines: string[] = [];
      while (i < rawLines.length && rawLines[i].trim().startsWith('|') && rawLines[i].trim().endsWith('|')) {
        tableLines.push(rawLines[i].trim());
        i++;
      }

      if (tableLines.length >= 2) {
        const parseRow = (r: string) => r.slice(1, -1).split('|').map(c => c.trim());
        const headers = parseRow(tableLines[0]);
        const dataRows = tableLines.slice(2).map(parseRow);

        blocks.push(
          <div key={`table-${i}`} className="my-2.5 overflow-x-auto rounded-lg border border-[var(--border-color)] ">
            <table className="w-full text-left text-xs border-collapse font-sans">
              <thead className="bg-[var(--panel-header-bg)] border-b border-[var(--border-color)] text-[var(--text-main)]">
                <tr>
                  {headers.map((h, hIdx) => (
                    <th key={hIdx} className="px-3 py-2 border-r border-[var(--border-color)] last:border-r-0 font-semibold text-[var(--color-primary)] text-[11px]">
                      {renderInlineMarkdown(h, onOpenFile)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color)] bg-[var(--bg-sidebar)]">
                {dataRows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-[var(--surface-overlay-hover)] transition-colors even:bg-[var(--surface-overlay)]">
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="px-3 py-2 border-r border-[var(--border-color)]/60 last:border-r-0 text-[var(--text-main)] text-[11px] leading-snug">
                        {renderInlineMarkdown(cell, onOpenFile)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }
    }

    // 4. Headings: #, ##, ###, ####
    if (trimmed.startsWith('#')) {
      const match = trimmed.match(/^(#{1,4})\s+(.+)/);
      if (match) {
        const level = match[1].length;
        const headingText = match[2];
        i++;
        if (level === 1) {
          blocks.push(
            <h1 key={`h1-${i}`} className="text-sm font-bold text-[var(--color-primary)] mt-3 mb-1.5 pb-1 border-b border-[var(--border-color)] tracking-wide">
              {renderInlineMarkdown(headingText, onOpenFile)}
            </h1>
          );
        } else if (level === 2) {
          blocks.push(
            <h2 key={`h2-${i}`} className="text-xs font-bold text-[var(--color-primary)] mt-2.5 mb-1 pb-0.5 border-b border-[var(--border-color)]/60">
              {renderInlineMarkdown(headingText, onOpenFile)}
            </h2>
          );
        } else if (level === 3) {
          blocks.push(
            <h3 key={`h3-${i}`} className="text-xs font-semibold text-[var(--text-main)] mt-2 mb-1">
              {renderInlineMarkdown(headingText, onOpenFile)}
            </h3>
          );
        } else {
          blocks.push(
            <h4 key={`h4-${i}`} className="text-[11px] font-semibold text-[var(--text-muted)] mt-1.5 mb-0.5">
              {renderInlineMarkdown(headingText, onOpenFile)}
            </h4>
          );
        }
        continue;
      }
    }

    // 5. Horizontal Rule: ---, ***, ___
    if (trimmed === '---' || trimmed === '***' || trimmed === '___') {
      blocks.push(<hr key={`hr-${i}`} className="my-3 border-t border-[var(--border-color)]" />);
      i++;
      continue;
    }

    // 6. Blockquote: > quote (r-ui v3.5.0 Law 11: Crisp uniform border with soft tint)
    if (trimmed.startsWith('>')) {
      const quoteText = trimmed.replace(/^>\s*/, '');
      blocks.push(
        <blockquote key={`quote-${i}`} className="my-2 flex items-start gap-2.5 border border-[var(--color-primary)]/25 bg-[var(--color-primary-glow)] px-3 py-2 rounded-lg text-[var(--text-main)] italic text-[11px]">
          <div className="w-0.5 self-stretch rounded-full bg-[var(--color-primary)] shrink-0 opacity-80" />
          <div className="flex-1">{renderInlineMarkdown(quoteText, onOpenFile)}</div>
        </blockquote>
      );
      i++;
      continue;
    }

    // 7. Unordered / Ordered List Item: - item, * item, 1. item
    const listMatch = trimmed.match(/^([-*+]|\d+\.)\s+(.+)/);
    if (listMatch) {
      const prefix = listMatch[1];
      const itemText = listMatch[2];
      blocks.push(
        <div key={`list-${i}`} className="flex items-start gap-2 my-0.5 pl-2 text-[var(--text-main)] text-xs">
          <span className="text-[var(--color-primary)] font-mono text-[11px] shrink-0 font-semibold">{prefix}</span>
          <span className="flex-1 leading-normal">{renderInlineMarkdown(itemText, onOpenFile)}</span>
        </div>
      );
      i++;
      continue;
    }

    // 8. Normal Paragraph Line
    if (trimmed === '') {
      blocks.push(<div key={`empty-${i}`} className="h-1.5" />);
    } else {
      blocks.push(
        <div key={`p-${i}`} className="leading-relaxed text-[var(--text-main)] text-xs my-0.5">
          {renderInlineMarkdown(line, onOpenFile)}
        </div>
      );
    }
    i++;
  }

  return <div className="space-y-0.5 font-sans select-text">{blocks}</div>;
}

function useMessageContextMenu(role: MessageRole) {
  const { contextMenu, openContextMenu, closeContextMenu } = useContextMenu<string>();

  const handleMessageContextMenu = useCallback(
    (event: React.MouseEvent, text: string) => openContextMenu(event, text),
    [openContextMenu]
  );

  const messageContextMenu = contextMenu ? (
    <ContextMenu
      x={contextMenu.x}
      y={contextMenu.y}
      title={messageMenuTitle(role)}
      items={buildMessageContextMenuItems(role, contextMenu.payload)}
      onClose={closeContextMenu}
    />
  ) : null;

  return { handleMessageContextMenu, messageContextMenu };
}

/** Local clock label for a sent prompt; today shows HH:mm, older rows add the day. */
function formatPromptTimestamp(timestamp?: number): { label: string; title: string; iso: string } | null {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) return null;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const isToday = date.toDateString() === new Date().toDateString();
  const day = date.toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
  return {
    label: isToday ? `${hh}:${mm}` : `${day} ${hh}:${mm}`,
    title: date.toLocaleString(),
    iso: date.toISOString(),
  };
}

/**
 * The operator's own prompt. One bubble shape is shared by the transcript
 * (sticky turn anchor) and the standalone message list so both read the same.
 */
export const SuperAgentUserPrompt: React.FC<{
  text: string;
  timestamp?: number;
  sticky?: boolean;
  onOpenFile?: (filePath: string, fileName?: string) => void;
}> = ({ text, timestamp, sticky = false, onOpenFile }) => {
  const [copied, setCopied] = useState(false);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { handleMessageContextMenu, messageContextMenu } = useMessageContextMenu('user');
  const sentAt = formatPromptTimestamp(timestamp);

  useEffect(() => () => {
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopied(true);
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    resetTimerRef.current = setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className={`sa-user-turn${sticky ? ' sa-user-turn--sticky' : ' sa-user-turn--inline'}`}
      onContextMenu={event => handleMessageContextMenu(event, text)}
    >
      <div className="sa-user-message">
        <div className="sa-user-message-body">
          {renderMessageContent(text, onOpenFile)}
        </div>
        <div className="sa-user-message-footer">
          <button
            type="button"
            onClick={handleCopy}
            className="sa-user-message-copy"
            aria-label={copied ? 'Prompt copied' : 'Copy prompt'}
            title={copied ? 'Copied to clipboard' : 'Copy prompt'}
            data-copied={copied ? 'true' : 'false'}
          >
            {copied ? <Check aria-hidden="true" size={12} /> : <Copy aria-hidden="true" size={12} />}
          </button>
          {sentAt && (
            <time className="sa-user-message-time" dateTime={sentAt.iso} title={sentAt.title}>
              {sentAt.label}
            </time>
          )}
        </div>
      </div>
      {messageContextMenu}
    </div>
  );
};

export const SuperAgentMessageItem: React.FC<{
  msg: ConsoleMessage;
  index: number;
  onOpenFile?: (filePath: string, fileName?: string) => void;
}> = ({ msg, index, onOpenFile }) => {
  const menuRole: MessageRole =
    msg.role === 'system' || msg.role === 'connection' ? 'system' : 'assistant';
  const { handleMessageContextMenu, messageContextMenu } = useMessageContextMenu(menuRole);

  // Check if message is an Execution Advisor result
  const advisorProps = tryParseAdvisorPayload(msg.text);
  if (advisorProps) {
    return <AdvisorResultCard key={index} {...advisorProps} />;
  }

  if (msg.role === 'connection') {
    const isError = /error|failed|unreachable|refused/i.test(msg.text);
    const isRestart = /restart|respawn|auto-start|starting/i.test(msg.text);
    const isReady = /ready|connected|up|available/i.test(msg.text);

    let dotClass = 'bg-sky-400 animate-pulse';
    let textClass = 'text-sky-400';
    let icon = '⟳';
    if (isError) { dotClass = 'bg-rose-500 animate-pulse'; textClass = 'text-rose-400'; icon = '✕'; }
    else if (isReady) { dotClass = 'bg-emerald-400'; textClass = 'text-emerald-400'; icon = '✓'; }
    else if (isRestart) { dotClass = 'bg-amber-400 animate-ping'; textClass = 'text-amber-400'; icon = '↺'; }

    return (
      <div
        key={index}
        className="flex items-center justify-start py-0.5 select-text"
        onContextMenu={event => handleMessageContextMenu(event, msg.text)}
      >
        <div className={`text-[11px] font-mono tracking-tight flex items-center gap-2 select-text ${textClass}`}>
          <span className={`w-1.5 h-1.5 rounded-full inline-block shrink-0 ${dotClass}`}></span>
          <span className="opacity-60 text-[10px]">{icon}</span>
          <span className="break-all whitespace-pre-wrap select-text opacity-90">{msg.text}</span>
        </div>
        {messageContextMenu}
      </div>
    );
  }

  if (msg.role === 'system') {
    const isError = /error|failed|econnrefused|exception|stopped|denied|cannot|invalid/i.test(msg.text);
    return (
      <div
        key={index}
        className="flex items-center justify-start py-1 select-text"
        onContextMenu={event => handleMessageContextMenu(event, msg.text)}
      >
        <div className={`text-[11px] font-mono tracking-tight text-left flex items-center justify-start gap-2 select-text ${
          isError ? 'text-rose-400' : 'text-[var(--text-muted)]'
        }`}>
          <span className={`w-1.5 h-1.5 rounded-full inline-block shrink-0 ${
            isError ? 'bg-rose-500 animate-pulse' : 'bg-[var(--color-primary)]'
          }`}></span>
          <span className="break-all whitespace-pre-wrap select-text">{msg.text}</span>
        </div>
        {messageContextMenu}
      </div>
    );
  }

  if (msg.role === 'tool') {
    return <SuperAgentToolItem key={index} msg={msg} />;
  }

  if (msg.role === 'user') {
    return <SuperAgentUserPrompt key={index} text={msg.text} timestamp={msg.timestamp} onOpenFile={onOpenFile} />;
  }

  if (msg.role === 'thought') {
    return (
      <div key={index} className="w-full">
        <ThoughtAccordionItem text={msg.text} onOpenFile={onOpenFile} />
      </div>
    );
  }

  return (
    <div
      key={index}
      className="sa-assistant-message py-2 px-1 w-full transition-all select-text bg-transparent border-none"
      onContextMenu={event => handleMessageContextMenu(event, msg.text)}
    >
      <div className="flex items-center gap-2 mb-1">
        <span className="text-[10px] uppercase tracking-wider font-bold font-mono text-emerald-500">
          Assistant
        </span>
      </div>

      <div className="text-xs leading-relaxed text-[var(--text-main)] font-sans">
        {renderMessageContent(msg.text, onOpenFile)}
      </div>
      {messageContextMenu}
    </div>
  );
};

export const ThoughtAccordionItem: React.FC<{
  text: string;
  defaultOpen?: boolean;
  onOpenFile?: (filePath: string, fileName?: string) => void;
}> = ({ text, defaultOpen = true, onOpenFile }) => {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const { handleMessageContextMenu, messageContextMenu } = useMessageContextMenu('thought');
  const charCount = text ? text.length : 0;
  const preview = text ? text.split('\n')[0].slice(0, 60) : 'Thinking...';

  return (
    <div
      className="sa-thought-accordion my-1.5 rounded-md border border-[var(--color-primary)]/20 bg-[var(--color-primary)]/5 overflow-hidden transition-all text-xs font-mono"
      onContextMenu={event => handleMessageContextMenu(event, text)}
    >
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="w-full flex items-center justify-between px-3 py-1.5 text-left text-[11px] text-[var(--color-primary)] hover:bg-[var(--color-primary)]/10 transition-colors select-none cursor-pointer"
        aria-expanded={isOpen}
      >
        <div className="flex items-center gap-1.5 font-bold tracking-wider uppercase">
          <Brain size={12} className="opacity-80" />
          <span>Thought Process</span>
          <span className="text-[10px] opacity-60 font-normal lowercase tracking-normal">
            ({charCount} chars)
          </span>
        </div>
        <div className="flex items-center gap-1 text-[var(--text-muted)] text-[10px]">
          {!isOpen && <span className="truncate max-w-[200px] italic opacity-75">{preview}...</span>}
          {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </div>
      </button>

      {isOpen && (
        <div className="px-3 py-2 text-xs leading-relaxed text-[var(--text-muted)] italic border-t border-[var(--color-primary)]/20 bg-[var(--color-primary)]/5">
          {renderMessageContent(text, onOpenFile)}
        </div>
      )}
      {messageContextMenu}
    </div>
  );
};
