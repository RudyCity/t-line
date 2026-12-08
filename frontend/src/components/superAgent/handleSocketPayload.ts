import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { addRule, loadRules, matchesRule, patternFromPermission } from '../../utils/permissionRules';
import { parseCoreReconnectNotice, type CoreReconnectNotice } from '../../services/coreReconnectNotice';
import { extractLifecycleWarnings } from '../../services/sessionLifecycleContract';
import type { SubAgentItem } from '../SubAgentTerminalModal';
import type { PendingPermission } from '../SuperAgentInteractiveCards';
import type { SuperAgentMessage } from '../useSuperAgentSessions';
import type { PendingSend } from './createSendHandler';

export interface SocketPayloadDeps {
  workspace: string;
  activeSessionIdRef: MutableRefObject<string>;
  wsUrl: string;
  socket: WebSocket;
  approvalInFlight: MutableRefObject<string | null>;
  alwaysRuleForAck: MutableRefObject<{ permissionId: string; rule: ReturnType<typeof patternFromPermission> } | null>;
  isAbortedRef: MutableRefObject<boolean>;
  sessionReadyRef: MutableRefObject<boolean>;
  sessionRegisteredRef: MutableRefObject<boolean>;
  surfacedLifecycleWarningsRef: MutableRefObject<Map<string, Set<string>>>;
  pendingSendRef: MutableRefObject<PendingSend | null>;
  activeWsUrlRef: MutableRefObject<string>;
  setApprovalDispatch: Dispatch<SetStateAction<'idle' | 'submitting' | 'unknown' | 'rejected'>>;
  setApprovalFeedback: Dispatch<SetStateAction<string>>;
  setPendingPermission: Dispatch<SetStateAction<PendingPermission | null>>;
  setCoreReconnectNotice: Dispatch<SetStateAction<CoreReconnectNotice | null>>;
  setMessages: Dispatch<SetStateAction<SuperAgentMessage[]>>;
  setToolProgressMsg: Dispatch<SetStateAction<string>>;
  setTimelineSubagents: Dispatch<SetStateAction<SubAgentItem[]>>;
  /**
   * Called once when Core rejects a session because another workspace owns the
   * ID. The console must open a new chat here; retrying the same pair cannot
   * succeed while the owner still holds the binding.
   */
  onSessionBindingConflict?: (sessionId: string, boundWorkspace?: string) => void;
}

/**
 * Handles the socket frames the console must inspect before the shared agent
 * event reducer runs. Returns true when the frame was consumed by a
 * console-specific branch (acknowledgements, lifecycle, scoping, saved rules).
 */
export function handleSocketPayload(payload: any, deps: SocketPayloadDeps): boolean {
  const {
    workspace,
    activeSessionIdRef,
    wsUrl,
    socket,
    approvalInFlight,
    alwaysRuleForAck,
    isAbortedRef,
    sessionReadyRef,
    sessionRegisteredRef,
    surfacedLifecycleWarningsRef,
    pendingSendRef,
    activeWsUrlRef,
    setApprovalDispatch,
    setApprovalFeedback,
    setPendingPermission,
    setCoreReconnectNotice,
    setMessages,
    setToolProgressMsg,
    setTimelineSubagents,
  } = deps;

  if (payload?.type === 'permission_decision_ack') {
    if (payload.sessionId !== activeSessionIdRef.current ||
        payload.permissionId !== approvalInFlight.current) return true;
    approvalInFlight.current = null;
    if (payload.accepted === true) {
      setApprovalDispatch('idle'); setApprovalFeedback('Approval accepted by Core.');
      const approvedRule = alwaysRuleForAck.current;
      if (approvedRule !== null && approvedRule.permissionId === payload.permissionId) {
        addRule(workspace || '', {
          pattern: approvedRule.rule,
          description: 'Confirmed tool approval', createdAt: Date.now(),
        });
      }
      alwaysRuleForAck.current = null;
      setPendingPermission(prev => prev?.permissionId === payload.permissionId ? null : prev);
    } else {
      alwaysRuleForAck.current = null;
      setApprovalDispatch(payload.code === 'OUTCOME_UNKNOWN' ? 'unknown' : 'rejected');
      setApprovalFeedback(payload.code === 'OUTCOME_UNKNOWN'
        ? 'Core response uncertain. Check status before deciding again.'
        : 'Core rejected decision (' + String(payload.code || 'unknown') + ').');
    }
    return true;
  }
  if (payload?.type === 'core_reconnect_state') {
    const notice = parseCoreReconnectNotice(payload, activeSessionIdRef.current);
    if (notice) setCoreReconnectNotice(notice.phase === 'connected' ? null : notice);
    return true;
  }
  if (payload?.type === 'session_lifecycle') {
    if (payload.sessionId === activeSessionIdRef.current) {
      if (payload.state === 'READY') {
        sessionReadyRef.current = true;
        sessionRegisteredRef.current = true;
        const warnings = extractLifecycleWarnings(payload);
        if (warnings.length > 0) {
          const sessionWarnings = surfacedLifecycleWarningsRef.current.get(payload.sessionId) ?? new Set<string>();
          surfacedLifecycleWarningsRef.current.set(payload.sessionId, sessionWarnings);
          const newWarnings = warnings.filter((w) => !sessionWarnings.has(w));
          for (const w of newWarnings) {
            sessionWarnings.add(w);
            setMessages((prev) => [
              ...prev,
              {
                role: 'system',
                text: `⚠️ History notice: ${w}`,
              },
            ]);
          }
        }
        if (pendingSendRef.current && pendingSendRef.current.sessionId === payload.sessionId) {
          const toSend = pendingSendRef.current;
          pendingSendRef.current = null;
          socket.send(JSON.stringify(toSend.payload));
          setToolProgressMsg('');
        }
      } else if (payload.state === 'ERROR') {
        // A terminal init failure used to look exactly like a slow init: the
        // composer stayed on "Waiting for agent session to become ready..."
        // with no error and no way to retry. Surface the Core's reason once.
        sessionReadyRef.current = false;
        sessionRegisteredRef.current = false;
        const reason = typeof payload.metadata?.error === 'string' && payload.metadata.error
          ? payload.metadata.error
          : 'SuperAgent Core rejected the session';
        const code = typeof payload.metadata?.code === 'string' ? payload.metadata.code : undefined;
        const boundWorkspace = typeof payload.metadata?.boundWorkspace === 'string'
          ? payload.metadata.boundWorkspace : undefined;
        if (code === 'SESSION_BOUND_ELSEWHERE') {
          // One ID, one workspace: no reconnect can succeed. Explain the owner
          // and move this console to a fresh chat for the current workspace.
          const owner = boundWorkspace ? ` (${boundWorkspace})` : '';
          setMessages((prev) => {
            const text = `⚠️ This chat belongs to another workspace${owner}. `
              + 'A new chat was opened here; nothing was resent.';
            if (prev.some((message) => message.role === 'system' && message.text === text)) return prev;
            return [...prev, { role: 'system', text }];
          });
          deps.onSessionBindingConflict?.(payload.sessionId, boundWorkspace);
          return true;
        }
        setMessages((prev) => {
          const text = `⚠️ Agent session could not be initialised: ${reason}. Reconnecting will retry it.`;
          if (prev.some((message) => message.role === 'system' && message.text === text)) return prev;
          return [...prev, { role: 'system', text }];
        });
      } else {
        sessionReadyRef.current = false;
      }
    }
    return true;
  }

  if (payload?.sessionId && payload.sessionId !== activeSessionIdRef.current) return true;
  if (payload?.type === 'subagents_update' && Array.isArray(payload.subagents)) {
    setTimelineSubagents(prev => {
      const merged = [...prev];
      for (const sa of payload.subagents) {
        if (!sa || typeof sa.id !== 'string' || !sa.id) continue;
        const record: SubAgentItem = {
          id: sa.id, typeName: sa.typeName, role: sa.role || sa.typeName,
          status: sa.status || 'RUNNING', prompt: sa.prompt, result: sa.result,
          logs: Array.isArray(sa.logs) ? sa.logs : [],
          startedAt: sa.startedAt, completedAt: sa.completedAt, model: sa.model,
        };
        const at = merged.findIndex(agent => agent.id === sa.id);
        if (at < 0) merged.push(record);
        else merged[at] = { ...merged[at], ...record };
      }
      return merged.slice(-40);
    });
  }
  if (payload?.type === 'permission_required') {
    approvalInFlight.current = null;
    alwaysRuleForAck.current = null;
    setApprovalDispatch('idle'); setApprovalFeedback('');
  }
  // Existing explicit workspace rules. Scope auto-approval to this active socket/session.
  if (payload?.type === 'permission_required' && socket.readyState === WebSocket.OPEN &&
      activeWsUrlRef.current === wsUrl && !isAbortedRef.current) {
    const toolName = payload.toolCall?.name || payload.toolCall?.tool || payload.target || payload.action;
    const candidate = {
      permissionId: String(payload.permissionId || payload.id || `perm_${Date.now()}`),
      toolCall: payload.toolCall || (toolName ? { name: toolName, tool: toolName, args: payload.args || payload.details || {} } : undefined),
      description: payload.description || (toolName ? `Execute tool: ${toolName}` : 'Tool execution authorization requested'),
      ...(payload.target ? { target: payload.target } : {}),
    };
    const rules = loadRules(workspace || '');
    if (matchesRule(candidate, rules)) {
      socket.send(JSON.stringify({
        type: 'approve_permission',
        permissionId: candidate.permissionId,
        approval: true,
      }));
      approvalInFlight.current = candidate.permissionId;
      setPendingPermission(candidate);
      setApprovalDispatch('submitting');
      setApprovalFeedback('Saved rule matched. Awaiting Core acknowledgement.');
      return true;
    }
  }

  return false;
}
