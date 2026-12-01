import React, { useEffect, useRef, useState } from 'react';
import type { AgentChatMode } from '../agentModeSession';
import { RefreshCw, Sparkles, ArrowDown } from 'lucide-react';
import { QuestionCard, PlanCard, TokenUsageCard, PendingPermission, PendingQuestion, TokenUsageData } from '../SuperAgentInteractiveCards';
import { SessionIdBadge } from '../SessionIdBadge';
import { SuperAgentGroupedMessages } from '../SuperAgentGroupedMessages';
import { isSystemNoiseMsg, type SuperAgentMessage } from '../useSuperAgentSessions';
import type { ModelPreset } from './types';

export interface SuperAgentConsoleChatThreadProps {
  messages: SuperAgentMessage[];
  activeSessionId: string;
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreMessages: () => Promise<void>;
  toolProgressMsg: string;
  pendingPermission: PendingPermission | null;
  setShowSidebar: React.Dispatch<React.SetStateAction<boolean>>;
  handleSelectRightSidebarTab: (tab: 'activity' | 'monitor') => void;
  setApprovalJump: React.Dispatch<React.SetStateAction<number>>;
  tokenUsage: TokenUsageData;
  presets: { single: ModelPreset[] };
  activePresetId: { single: string };
  agentMode: AgentChatMode;
  pendingQuestion: PendingQuestion | null;
  selectedQuestionAnswers: string[];
  setSelectedQuestionAnswers: React.Dispatch<React.SetStateAction<string[]>>;
  customQuestionInput: string;
  setCustomQuestionInput: React.Dispatch<React.SetStateAction<string>>;
  handleQuestionSubmit: () => void;
  pendingPlanApproval: boolean;
  handlePlanApproval: (action: 'approve' | 'reject') => void;
  onOpenFile?: (filePath: string, fileName?: string) => void;
}

export function SuperAgentConsoleChatThread({
  messages,
  activeSessionId,
  loading,
  hasMore,
  loadingMore,
  loadMoreMessages,
  toolProgressMsg,
  pendingPermission,
  setShowSidebar,
  handleSelectRightSidebarTab,
  setApprovalJump,
  tokenUsage,
  presets,
  activePresetId,
  agentMode,
  pendingQuestion,
  selectedQuestionAnswers,
  setSelectedQuestionAnswers,
  customQuestionInput,
  setCustomQuestionInput,
  handleQuestionSubmit,
  pendingPlanApproval,
  handlePlanApproval,
  onOpenFile,
}: SuperAgentConsoleChatThreadProps) {
  const chatEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const isPrependingRef = useRef<boolean>(false);
  const isSessionSwitchRef = useRef<boolean>(true);
  const prevSessionIdRef = useRef<string>(activeSessionId);
  const isUserScrolledUpRef = useRef<boolean>(false);
  const [showScrollBottomBtn, setShowScrollBottomBtn] = useState<boolean>(false);

  const handleLoadMoreMessagesWithScroll = () => {
    if (!hasMore || loadingMore) return;
    const el = messagesContainerRef.current;
    if (!el) return;
    const prevScrollHeight = el.scrollHeight;
    const prevScrollTop = el.scrollTop;
    isPrependingRef.current = true;
    loadMoreMessages().then(() => {
      requestAnimationFrame(() => {
        if (el) {
          const newScrollHeight = el.scrollHeight;
          el.scrollTop = newScrollHeight - prevScrollHeight + prevScrollTop;
        }
      });
    });
  };

  useEffect(() => {
    if (activeSessionId !== prevSessionIdRef.current) {
      prevSessionIdRef.current = activeSessionId;
      isSessionSwitchRef.current = true;
      isUserScrolledUpRef.current = false;
      setShowScrollBottomBtn(false);
    }
  }, [activeSessionId]);

  useEffect(() => {
    if (isPrependingRef.current) {
      isPrependingRef.current = false;
      return;
    }
    // On initial load or switching session: jump instantly without dizzying smooth scroll animation
    if (isSessionSwitchRef.current) {
      isSessionSwitchRef.current = false;
      chatEndRef.current?.scrollIntoView({ behavior: 'instant' as ScrollBehavior });
      return;
    }
    // If user scrolled up to read history, don't interrupt them unless user sent a message or session loading
    if (isUserScrolledUpRef.current && !loading) {
      return;
    }
    const behavior = loading ? 'auto' : 'smooth';
    chatEndRef.current?.scrollIntoView({ behavior });
  }, [messages, pendingPermission, pendingQuestion, pendingPlanApproval, toolProgressMsg, loading]);

  return (
    <>
            <div
              ref={messagesContainerRef}
              className="sa-chat-thread flex-1 overflow-y-auto p-4 space-y-3 font-mono text-xs leading-relaxed w-full"
              onScroll={(e) => {
                const el = e.currentTarget;
                if (el.scrollTop < 80 && hasMore && !loadingMore) {
                  handleLoadMoreMessagesWithScroll();
                }
                const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
                const scrolledUp = distanceToBottom > 150;
                isUserScrolledUpRef.current = scrolledUp;
                setShowScrollBottomBtn(scrolledUp);
              }}
            >
            {/* Infinite scroll: loading older messages indicator */}
            {hasMore ? (
              <div className="flex items-center justify-center py-2 gap-2 text-[var(--text-muted)] text-xs select-none">
                {loadingMore ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-[var(--color-primary)]" />
                    <span>Loading older messages...</span>
                  </>
                ) : (
                  <button
                    onClick={handleLoadMoreMessagesWithScroll}
                    className="text-[var(--color-primary)] hover:text-[var(--color-primary-hover)] transition-colors px-3 py-1 rounded border border-[var(--border-color)] hover:border-[var(--color-primary)] bg-[var(--bg-card)] text-[11px]"
                  >
                    ↑ Load older messages
                  </button>
                )}
              </div>
            ) : messages.length > 0 ? (
              <div className="flex items-center justify-center py-2 gap-2 text-[var(--text-muted)]/70 text-[10px] font-sans select-none">
                <span className="w-1 h-1 rounded-full bg-[var(--border-color)]" />
                <span>Beginning of conversation history</span>
                <span className="w-1 h-1 rounded-full bg-[var(--border-color)]" />
              </div>
            ) : null}
            {/* Session ID Badge with Copy Button */}
            {messages.length > 0 && (
              <SessionIdBadge sessionId={activeSessionId} />
            )}

            <SuperAgentGroupedMessages
              messages={messages}
              isSystemNoiseMsg={isSystemNoiseMsg}
              isStreaming={loading}
              onOpenFile={onOpenFile}
            />

            {/* Live Progress Tool Message */}
            {toolProgressMsg && (
              <div className="p-2 rounded bg-amber-950/30 border border-amber-900/50 text-amber-300 font-mono text-xs animate-pulse flex items-center gap-2">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-400" />
                <span>{toolProgressMsg}</span>
              </div>
            )}

            {/* Approval action belongs to the session-scoped Agent Timeline, not an unrelated tool log. */}
            {pendingPermission && (
              <button type="button" onClick={() => {
                setShowSidebar(true);
                handleSelectRightSidebarTab('activity');
                setApprovalJump(value => value + 1);
              }}
                className="w-full rounded-xl border border-amber-500/45 bg-amber-500/10 px-4 py-3 text-left text-xs text-amber-400 hover:bg-amber-500/15 cursor-pointer"
                title="Open Activity Center on Right Sidebar">
                <span className="font-semibold">Action needs approval</span>
                <span className="ml-2">Review the tool, changes and options in Activity Center → Agent timeline (Right Sidebar).</span>
              </button>
            )}

            {/* Token Usage & Cost Card (B5) */}
            <TokenUsageCard
              tokenUsage={tokenUsage}
              modelName={
                (presets[agentMode] || []).find(
                  p => p.id?.toLowerCase() === (activePresetId[agentMode] || '').toLowerCase() ||
                       p.name?.toLowerCase() === (activePresetId[agentMode] || '').toLowerCase()
                )?.name
              }
            />

            {/* Interactive Question Card */}
            {pendingQuestion && (
              <QuestionCard
                pendingQuestion={pendingQuestion}
                selectedQuestionAnswers={selectedQuestionAnswers}
                setSelectedQuestionAnswers={setSelectedQuestionAnswers}
                customQuestionInput={customQuestionInput}
                setCustomQuestionInput={setCustomQuestionInput}
                handleQuestionSubmit={handleQuestionSubmit}
              />
            )}

            {/* Interactive Plan Approval Card */}
            {pendingPlanApproval && (
              <PlanCard
                pendingPlanApproval={pendingPlanApproval}
                handlePlanApproval={handlePlanApproval}
              />
            )}

            {/* Simple Thinking Indicator */}
            {loading && (
              <div className="flex items-center gap-2 text-[var(--text-muted)] text-xs font-sans pl-1 py-1">
                <Sparkles className="w-3.5 h-3.5 text-[var(--color-primary)] animate-pulse" />
                <span>SuperAgent is thinking...</span>
                <span className="flex gap-0.5 items-center">
                  <span className="w-1 h-1 bg-[var(--text-muted)] rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                  <span className="w-1 h-1 bg-[var(--text-muted)] rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                  <span className="w-1 h-1 bg-[var(--text-muted)] rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                </span>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>
          {/* Floating Jump-to-Bottom button */}
          {showScrollBottomBtn && (
            <button
              onClick={() => {
                isUserScrolledUpRef.current = false;
                setShowScrollBottomBtn(false);
                chatEndRef.current?.scrollIntoView({ behavior: 'instant' as ScrollBehavior });
              }}
              className="absolute bottom-16 right-6 z-30 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--color-primary)] text-white  text-xs font-sans hover:opacity-90 transition-all select-none cursor-pointer"
              title="Jump to latest message"
            >
              <ArrowDown className="w-3.5 h-3.5" />
              <span>Ke Bawah</span>
            </button>
          )}
    </>
  );
}
