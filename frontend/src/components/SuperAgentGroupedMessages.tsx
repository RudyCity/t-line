import React, { memo, useMemo, useState, useEffect } from 'react';
import { ChevronRight, ChevronDown, Cpu, ListTree } from 'lucide-react';
import { ConsoleMessage, SuperAgentMessageItem, SuperAgentUserPrompt } from './SuperAgentMessageItem';
import { dedupeRedundantThoughts } from './superAgentStreamDedupe';
import { extractEditedFiles } from './superAgent/editedFiles';
import { EditedFilesCard } from './superAgent/EditedFilesCard';

// Memoized wrappers (optimization #8): message objects keep stable identity
// across streaming updates (dedupe preserves references and upstream updates
// create new arrays/objects), so shallow prop comparison bails out for
// unchanged items instead of re-rendering the whole list on every update.
const MemoizedMessageItem = memo(SuperAgentMessageItem);
const MemoizedUserPrompt = memo(SuperAgentUserPrompt);
const MemoizedEditedFilesCard = memo(EditedFilesCard);

interface SuperAgentGroupedMessagesProps {
  messages: ConsoleMessage[];
  isSystemNoiseMsg: (msg: ConsoleMessage) => boolean;
  isStreaming?: boolean;
  onOpenFile?: (filePath: string, fileName?: string) => void;
  onOpenDiff?: (filePath: string) => void;
}

export interface TurnBlock {
  type: 'assistant' | 'process';
  messages: ConsoleMessage[];
}

export interface MessageTurn {
  id: string;
  userMsg?: ConsoleMessage;
  blocks: TurnBlock[];
}

export function groupMessagesIntoTurns(
  messages: ConsoleMessage[],
  isSystemNoiseMsg: (msg: ConsoleMessage) => boolean
): MessageTurn[] {
  const filtered = dedupeRedundantThoughts(messages.filter(m => !isSystemNoiseMsg(m)));
  const turns: MessageTurn[] = [];

  let currentTurn: MessageTurn = {
    id: 'turn-0',
    blocks: []
  };

  filtered.forEach((msg, idx) => {
    if (msg.role === 'user') {
      if (currentTurn.userMsg || currentTurn.blocks.length > 0) {
        turns.push(currentTurn);
      }
      currentTurn = {
        id: `turn-${idx}`,
        userMsg: msg,
        blocks: []
      };
    } else if (msg.role === 'assistant') {
      const lastBlock = currentTurn.blocks[currentTurn.blocks.length - 1];
      if (lastBlock && lastBlock.type === 'assistant') {
        lastBlock.messages.push(msg);
      } else {
        currentTurn.blocks.push({
          type: 'assistant',
          messages: [msg]
        });
      }
    } else if (msg.role === 'thought' || msg.role === 'tool' || msg.role === 'system' || msg.role === 'connection') {
      const lastBlock = currentTurn.blocks[currentTurn.blocks.length - 1];
      if (lastBlock && lastBlock.type === 'process') {
        lastBlock.messages.push(msg);
      } else {
        currentTurn.blocks.push({
          type: 'process',
          messages: [msg]
        });
      }
    }
  });

  if (currentTurn.userMsg || currentTurn.blocks.length > 0) {
    turns.push(currentTurn);
  }

  return turns;
}

function CollapsibleProcessBlock({
  msgs,
  isLastTurn,
  isStreaming,
  onOpenFile
}: {
  msgs: ConsoleMessage[];
  isLastTurn: boolean;
  isStreaming?: boolean;
  onOpenFile?: (filePath: string, fileName?: string) => void;
}) {
  const [expanded, setExpanded] = useState<boolean>(() =>
    !(localStorage.getItem('tline-theme') || '').startsWith('calm-')
  );
  const userToggledRef = React.useRef<boolean>(false);
  const prevStreamingRef = React.useRef<boolean | undefined>(isStreaming);
  // Collapse already-mounted process blocks when the user switches into Calm mode.
  useEffect(() => {
    const onThemeChanged = (event: Event) => {
      const next = (event as CustomEvent<{ theme: string }>).detail?.theme;
      if (next?.startsWith('calm-') && !userToggledRef.current) setExpanded(false);
    };
    window.addEventListener('tline-theme-change', onThemeChanged);
    return () => window.removeEventListener('tline-theme-change', onThemeChanged);
  }, []);

  useEffect(() => {
    if (isLastTurn && isStreaming && !userToggledRef.current && !(localStorage.getItem('tline-theme') || '').startsWith('calm-')) {
      setExpanded(true);
    }
    prevStreamingRef.current = isStreaming;
  }, [msgs.length, isLastTurn, isStreaming]);

  if (msgs.length === 0) return null;

  const toolCount = msgs.filter(m => m.role === 'tool').length;
  const thoughtCount = msgs.filter(m => m.role === 'thought').length;

  const summaryLabel = [
    thoughtCount > 0 ? `${thoughtCount} thought${thoughtCount > 1 ? 's' : ''}` : '',
    toolCount > 0 ? `${toolCount} tool step${toolCount > 1 ? 's' : ''}` : ''
  ].filter(Boolean).join(' • ') || `${msgs.length} process step${msgs.length > 1 ? 's' : ''}`;

  const handleToggle = () => {
    userToggledRef.current = true;
    setExpanded(prev => !prev);
  };

  return (
    <div className="my-1.5 font-mono text-xs w-full select-text">
      {/* Collapsible Header */}
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={expanded}
        className="w-full text-left flex items-center gap-2 py-1 px-1.5 rounded hover:bg-[var(--surface-overlay-hover)] cursor-pointer transition-colors text-[var(--text-muted)] hover:text-[var(--text-main)] select-none group"
      >
        <span className="shrink-0 text-[var(--color-primary)]">
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover:text-[var(--text-main)]" />
          )}
        </span>
        <ListTree className="w-3.5 h-3.5 text-[var(--color-primary)] shrink-0" />
        <span className="font-sans font-medium text-[11px] text-[var(--text-muted)]">
          Process steps ({summaryLabel})
        </span>
        {isLastTurn && isStreaming && (
          <span className="motion-transient ml-auto flex items-center gap-1 text-[10px] text-[var(--color-primary)] animate-pulse font-mono">
            <Cpu className="w-3 h-3 animate-spin" />
            <span>Running...</span>
          </span>
        )}
      </button>

      {/* Expandable Process Body */}
      {expanded && (
        <div className="mt-1 ml-3 pl-3 border-l border-[var(--color-primary)]/25 space-y-1 my-1">
          {msgs.map((msg, idx) => (
            <MemoizedMessageItem key={idx} msg={msg} index={idx} onOpenFile={onOpenFile} />
          ))}
        </div>
      )}
    </div>
  );
}

const MemoizedCollapsibleProcessBlock = memo(CollapsibleProcessBlock);

export const SuperAgentGroupedMessages: React.FC<SuperAgentGroupedMessagesProps> = ({
  messages,
  isSystemNoiseMsg,
  isStreaming,
  onOpenFile,
  onOpenDiff
}) => {
  const turns = useMemo(
    () => groupMessagesIntoTurns(messages, isSystemNoiseMsg),
    [messages, isSystemNoiseMsg]
  );
  const editedFilesByTurn = useMemo(
    () => turns.map(turn => extractEditedFiles(turn.blocks.flatMap(block => block.messages))),
    [turns]
  );

  return (
    <div className="space-y-6">
      {turns.map((turn, turnIdx) => {
        const isLastTurn = turnIdx === turns.length - 1;
        const editedFiles = editedFilesByTurn[turnIdx] ?? [];
        return (
          <div key={turn.id || turnIdx} className="relative space-y-2">
            {/* Pinned user prompt: the turn anchor stays visible while the reply scrolls. */}
            {turn.userMsg && (
              <MemoizedUserPrompt
                text={turn.userMsg.text}
                timestamp={turn.userMsg.timestamp}
                sticky
                onOpenFile={onOpenFile}
              />
            )}

            {/* Turn blocks in exact chronological usage order */}
            {turn.blocks.map((block, blockIdx) => {
              if (block.type === 'process') {
                return (
                  <MemoizedCollapsibleProcessBlock
                    key={`proc-${blockIdx}`}
                    msgs={block.messages}
                    isLastTurn={isLastTurn}
                    isStreaming={isStreaming && isLastTurn}
                    onOpenFile={onOpenFile}
                  />
                );
              }

              return block.messages.map((astMsg, astIdx) => (
                <MemoizedMessageItem
                  key={`ast-${blockIdx}-${astIdx}`}
                  msg={astMsg}
                  index={turnIdx * 100 + blockIdx * 10 + astIdx}
                  onOpenFile={onOpenFile}
                />
              ));
            })}

            {editedFiles.length > 0 && (
              <MemoizedEditedFilesCard files={editedFiles} onOpenDiff={onOpenDiff} />
            )}
          </div>
        );
      })}
    </div>
  );
};
