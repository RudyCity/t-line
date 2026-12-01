import type { AgentChatMode } from '../agentModeSession';
import { useEffect } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { isFreshBrowserHandoff } from '../browserHandoffRouting';
import type { ChatSession } from '../SuperAgentHistorySidebar';
import type { SuperAgentMessage } from '../useSuperAgentSessions';
import type { ComposerAttachment, ModelPreset, SendHandler } from './types';

export interface HandoffDispatchDeps {
  browserHandoff?: { id: string; workspacePath: string; instruction: string; createdAt: number } | null;
  onBrowserHandoffConsumed?: (id: string) => void;
  handledBrowserHandoffRef: MutableRefObject<string>;
  browserBridgeReady: boolean;
  ws: WebSocket | null;
  workspace: string;
  activeSessionId: string;
  sessions: ChatSession[];
  attachments: ComposerAttachment[];
  activePresetId: { single: string };
  presets: { single: ModelPreset[] };
  agentMode: AgentChatMode;
  handleSend: SendHandler;
  setMessages: Dispatch<SetStateAction<SuperAgentMessage[]>>;
  pdfHandoff?: { id: string; workspacePath: string; instruction: string; createdAt: number } | null;
  onPdfHandoffConsumed?: (id: string) => void;
  handledPdfHandoffRef: MutableRefObject<string>;
  loading: boolean;
}

export function useHandoffDispatch({
  browserHandoff,
  onBrowserHandoffConsumed,
  handledBrowserHandoffRef,
  browserBridgeReady,
  ws,
  workspace,
  activeSessionId,
  sessions,
  attachments,
  activePresetId,
  presets,
  agentMode,
  handleSend,
  setMessages,
  pdfHandoff,
  onPdfHandoffConsumed,
  handledPdfHandoffRef,
  loading,
}: HandoffDispatchDeps): void {
  // A verified desktop pairing may request one ordinary chat turn in the
  // existing session; never bypass MCP gateway permissions or mint a CDP claim.
  // The native check and user's confirmation happen in ManagedBrowserPanel.
  useEffect(() => {
    if (browserHandoff && handledBrowserHandoffRef.current === browserHandoff.id) return;
    if (browserHandoff && !isFreshBrowserHandoff(browserHandoff.createdAt)) {
      handledBrowserHandoffRef.current = browserHandoff.id;
      onBrowserHandoffConsumed?.(browserHandoff.id);
      setMessages(prev => [...prev, { role: 'system',
        text: 'Managed browser pairing request expired before the assistant was ready. Return to Browser and pair the tab again.' }]);
      return;
    }
    if (!browserHandoff || browserHandoff.workspacePath !== workspace ||
        !browserBridgeReady || !ws || ws.readyState !== WebSocket.OPEN ||
        !activeSessionId || !sessions.some(s => s.id === activeSessionId) ||
        attachments.length !== 0) return;
    const url = new URL(ws.url);
    if (url.searchParams.get('sessionId') !== activeSessionId ||
        url.searchParams.get('workspace') !== workspace) return;
    const selectedPresetId = activePresetId[agentMode];
    const hasPreset = (presets[agentMode] || []).some(p =>
      p.id?.toLowerCase() === selectedPresetId?.toLowerCase() ||
      p.name?.toLowerCase() === selectedPresetId?.toLowerCase());
    if (!hasPreset || handledBrowserHandoffRef.current === browserHandoff.id) return;
    handledBrowserHandoffRef.current = browserHandoff.id;
    // Clear the App's one-shot delivery before dispatch; this prevents duplicate
    // prompts if the console reconnects or rerenders. The existing session turn
    // channel has its own clientMessageId and queue semantics.
    onBrowserHandoffConsumed?.(browserHandoff.id);
    void handleSend(browserHandoff.instruction, { preserveDraft: true, skipHistory: true });
  }, [browserHandoff?.id, browserBridgeReady, ws, activeSessionId, workspace,
      agentMode, activePresetId, presets, attachments.length, sessions]);
  // PDF edits use the *existing* authorized SuperAgent chat channel.
  // This is a one-shot handoff, not a second PDF backend or direct file mutation.
  useEffect(() => {
    if (!pdfHandoff || handledPdfHandoffRef.current === pdfHandoff.id) return;
    if (Date.now() - pdfHandoff.createdAt > 120_000) {
      handledPdfHandoffRef.current = pdfHandoff.id;
      onPdfHandoffConsumed?.(pdfHandoff.id);
      setMessages(prev => [...prev, {
        role: 'system',
        text: 'PDF edit request expired before the assistant was ready. Return to the PDF tab and submit again.',
      }]);
      return;
    }
    if (pdfHandoff.workspacePath !== workspace || !ws || ws.readyState !== WebSocket.OPEN ||
        !activeSessionId || !sessions.some(s => s.id === activeSessionId) ||
        attachments.length !== 0 || loading) return;
    const boundSocket = new URL(ws.url);
    if (boundSocket.searchParams.get('sessionId') !== activeSessionId ||
        boundSocket.searchParams.get('workspace') !== workspace) return;
    const presetId = activePresetId[agentMode];
    if (!(presets[agentMode] || []).some(p => p.id?.toLowerCase() === presetId?.toLowerCase()
        || p.name?.toLowerCase() === presetId?.toLowerCase())) return;
    handledPdfHandoffRef.current = pdfHandoff.id;
    onPdfHandoffConsumed?.(pdfHandoff.id);
    void handleSend(pdfHandoff.instruction, { preserveDraft: true, skipHistory: true });
  }, [pdfHandoff?.id, workspace, ws, activeSessionId, attachments.length, loading,
      sessions, activePresetId, agentMode, presets]);
}
