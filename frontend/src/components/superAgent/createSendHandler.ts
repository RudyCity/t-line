import type { AgentChatMode } from '../agentModeSession';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { getAuthHeader, readFileAsText } from '../SuperAgentConsoleUtils';
import { parseParityCommand, runParityCommand } from './SuperAgentParityActions';
import { isCliOnlyCommand, type SlashCommand } from './SuperAgentCommands';
import { prepareMultimodalPrompt } from '../superAgentMultimodalClient';
import type { ChatSession } from '../SuperAgentHistorySidebar';
import type { SuperAgentMessage } from '../useSuperAgentSessions';
import type { ComposerAttachment, ModelPreset, SendHandler, SendOptions } from './types';

/** The zone this window renders timestamps in; Core labels "now" with it. */
const BROWSER_TIME_ZONE: string | undefined = (() => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
})();

export interface PendingSend {
  sessionId: string;
  payload: any;
  displayText: string;
  skipHistory?: boolean;
}

export interface SendHandlerDeps {
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  attachments: ComposerAttachment[];
  setAttachments: Dispatch<SetStateAction<ComposerAttachment[]>>;
  history: string[];
  setHistory: Dispatch<SetStateAction<string[]>>;
  setHistoryIndex: Dispatch<SetStateAction<number>>;
  handleAbort: () => void;
  getSlashCommands: () => SlashCommand[];
  workspace: string;
  setMessages: Dispatch<SetStateAction<SuperAgentMessage[]>>;
  setShowBrainExplorer: Dispatch<SetStateAction<boolean>>;
  ws: WebSocket | null;
  acpEngine: string;
  acpModel: string;
  agentMode: AgentChatMode;
  activePresetId: { single: string };
  presets: { single: ModelPreset[] };
  sessions: ChatSession[];
  activeSessionId: string;
  handleNewChat: () => string;
  messages: SuperAgentMessage[];
  setLoading: Dispatch<SetStateAction<boolean>>;
  setToolProgressMsg: Dispatch<SetStateAction<string>>;
  sessionReadyRef: MutableRefObject<boolean>;
  pendingSendRef: MutableRefObject<PendingSend | null>;
  isAbortedRef: MutableRefObject<boolean>;
  /** Arms the console's bounded recovery for a prompt that is now queued. */
  onPendingSendQueued?: () => void;
}

export function createSendHandler({
  input,
  setInput,
  attachments,
  setAttachments,
  history,
  setHistory,
  setHistoryIndex,
  handleAbort,
  getSlashCommands,
  workspace,
  setMessages,
  setShowBrainExplorer,
  ws,
  acpEngine,
  acpModel,
  agentMode,
  activePresetId,
  presets,
  sessions,
  activeSessionId,
  handleNewChat,
  messages,
  setLoading,
  setToolProgressMsg,
  sessionReadyRef,
  pendingSendRef,
  isAbortedRef,
  onPendingSendQueued,
}: SendHandlerDeps): SendHandler {
  return async function handleSend(customPrompt?: string, options?: SendOptions) {
    const prompt = (customPrompt !== undefined ? customPrompt : input).trim();
    if (!prompt && attachments.length === 0) return;

    if (prompt === '/abort') {
      setInput('');
      handleAbort();
      return;
    }

    isAbortedRef.current = false;

    // Check if it's a slash command first!
    if (prompt.startsWith('/')) {
      const parts = prompt.split(/\s+/);
      const cmdName = parts[0];
      const cmdArgs = prompt.slice(cmdName.length).trim();
      const match = getSlashCommands().find(c => c.command.toLowerCase() === cmdName.toLowerCase());
      if (parseParityCommand(prompt)) {
        setInput('');
        const output = await runParityCommand(prompt, workspace, getAuthHeader);
        setMessages(prev => [...prev, { role: 'system', text: output }]);
        return;
      }
      if ((cmdName.toLowerCase() === '/brain' || cmdName.toLowerCase() === '/scratch') && !cmdArgs) {
        setInput('');
        setShowBrainExplorer(true);
        return;
      }
      if (cmdName.toLowerCase() === '/brain' || cmdName.toLowerCase() === '/scratch') {
        setInput('');
        setMessages(prev => [...prev, {
          role:'system', text:'Brain subcommands are CLI-only in the desktop console. Use the SuperAgent CLI, or open Brain Explorer for native task, storage, and credential controls. No command was executed.'
        }]);
        return;
      }
      if (isCliOnlyCommand(cmdName)) {
        setInput('');
        setMessages(prev => [...prev, {
          role: 'system',
          text: `${cmdName} exists in SuperAgent CLI source, but T-Line does not yet provide a native desktop action for it. Open a SuperAgent CLI terminal to run it. Nothing was dispatched.`
        }]);
        return;
      }
      if (match) {
        setInput('');
        setAttachments([]);
        if (match.action) {
          match.action(cmdArgs);
        }
        return;
      }
    }

    if (!ws || ws.readyState !== WebSocket.OPEN) return;

    // Superagent environment requires configured active preset
    if (acpEngine === 'superagent') {
      const currentActivePresetId = activePresetId[agentMode] || '';
      const activePresetObj = (presets[agentMode] || []).find(
        p => p.id?.toLowerCase() === currentActivePresetId.toLowerCase() || p.name?.toLowerCase() === currentActivePresetId.toLowerCase()
      );
      if (!currentActivePresetId || !activePresetObj) {
        setMessages(prev => [...prev, {
          role: 'system',
          text: `⚠️ Cannot send prompt: No active model preset selected for ${agentMode.toUpperCase()} mode. Please select a preset first.`
        }]);
        return;
      }
    }

    // An external, explicitly approved browser handoff must not erase a
    // partially written chat draft in the current composer.
    if (!options?.preserveDraft) setInput('');
    setLoading(true);
    setToolProgressMsg('Preparing message...');

    // Multimodal input preparation (P1 DEEP-09)
    const prepResult = await prepareMultimodalPrompt(prompt, attachments, readFileAsText);
    if (!prepResult.success) {
      setLoading(false);
      setToolProgressMsg('');
      setMessages(prev => [...prev, {
        role: 'system',
        text: `⚠️ ${prepResult.error}`,
      }]);
      return;
    }

    // Clean up previews
    attachments.forEach(att => {
      if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
    });
    setAttachments([]);

    let targetSessionId = activeSessionId;
    let isBrandNewSession = false;
    if (!targetSessionId || !sessions.some(s => s.id === targetSessionId)) {
      targetSessionId = handleNewChat();
      isBrandNewSession = true;
    }

    const { promptText, parts, cleanDisplayText } = prepResult.submission;

    setToolProgressMsg('');
    setMessages(prev => [...prev, { role: 'user', text: cleanDisplayText }]);

    // Save to history: clean text only, never raw base64 data URLs
    if (!options?.skipHistory && cleanDisplayText && !history.includes(cleanDisplayText)) {
      const newHistory = [cleanDisplayText, ...history].slice(0, 50);
      setHistory(newHistory);
      localStorage.setItem('superagent_prompt_history', JSON.stringify(newHistory));
    }
    setHistoryIndex(-1);

    const promptPayload = {
      type: 'prompt',
      text: promptText,
      sessionId: targetSessionId,
      clientMessageId: crypto.randomUUID(),
      // Core renders the per-step time context in this zone; it validates the
      // value and falls back to the host zone when the field is absent.
      browserTimeZone: BROWSER_TIME_ZONE,
      parts: parts.length > 0 ? parts : undefined,
      engine: acpEngine,
      model: acpEngine !== 'superagent' ? acpModel : undefined,
      history: messages
        .filter(m => m.role === 'user' || m.role === 'assistant')
        .slice(-10)
        .map(m => ({ role: m.role, text: m.text })),
    };

    // SESSION SEND BUG & P1 DEEP-08:
    // If handleSend creates a new session, or if socket is not bound to targetSessionId and READY,
    // do not send through an older or unready socket.
    // Queue the submission; when the socket for targetSessionId reaches READY, it will dispatch exactly once.
    const isSocketReadyForSession =
      !isBrandNewSession &&
      targetSessionId === activeSessionId &&
      sessionReadyRef.current &&
      ws &&
      ws.readyState === WebSocket.OPEN;

    if (isSocketReadyForSession) {
      ws.send(JSON.stringify(promptPayload));
    } else {
      pendingSendRef.current = {
        sessionId: targetSessionId,
        payload: promptPayload,
        displayText: cleanDisplayText,
        skipHistory: options?.skipHistory,
      };
      setToolProgressMsg('Waiting for agent session to become ready...');
      // The prompt now depends on a READY frame that may never arrive; let the
      // console bound that wait and recover instead of queueing forever.
      onPendingSendQueued?.();
    }
  };
}
