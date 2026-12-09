import { useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from 'react';
import { type PendingPermission, PendingQuestion, TokenUsageData } from '../SuperAgentInteractiveCards';
import { listCoreApprovals } from '../CoreApprovalStatusApi';
import { getAuthHeader } from '../SuperAgentConsoleUtils';
import { addRule, patternFromPermission } from '../../utils/permissionRules';

export interface ApprovalActionsDeps {
  ws: WebSocket | null;
  wsRef: RefObject<WebSocket | null>;
  workspace: string;
  activeSessionId: string;
}

export interface ApprovalActions {
  pendingPermission: PendingPermission | null;
  setPendingPermission: Dispatch<SetStateAction<PendingPermission | null>>;
  approvalDispatch: 'idle' | 'submitting' | 'unknown' | 'rejected';
  setApprovalDispatch: Dispatch<SetStateAction<'idle' | 'submitting' | 'unknown' | 'rejected'>>;
  approvalFeedback: string;
  setApprovalFeedback: Dispatch<SetStateAction<string>>;
  approvalInFlight: MutableRefObject<string | null>;
  alwaysRuleForAck: MutableRefObject<{ permissionId: string; rule: ReturnType<typeof patternFromPermission> } | null>;
  pendingQuestion: PendingQuestion | null;
  setPendingQuestion: Dispatch<SetStateAction<PendingQuestion | null>>;
  selectedQuestionAnswers: string[];
  setSelectedQuestionAnswers: Dispatch<SetStateAction<string[]>>;
  customQuestionInput: string;
  setCustomQuestionInput: Dispatch<SetStateAction<string>>;
  pendingPlanApproval: boolean;
  setPendingPlanApproval: Dispatch<SetStateAction<boolean>>;
  toolProgressMsg: string;
  setToolProgressMsg: Dispatch<SetStateAction<string>>;
  tokenUsage: TokenUsageData;
  setTokenUsage: Dispatch<SetStateAction<TokenUsageData>>;
  handlePermissionDecision: (approval: boolean | 'session' | 'always') => void;
  handleQuestionSubmit: () => void;
  handlePlanApproval: (action: 'approve' | 'reject') => void;
}

export function useApprovalActions({
  ws,
  wsRef,
  workspace,
  activeSessionId,
}: ApprovalActionsDeps): ApprovalActions {
  // Interactive agent states
  const [pendingPermission, setPendingPermission] = useState<PendingPermission | null>(null);
  const [approvalDispatch, setApprovalDispatch] = useState<'idle' | 'submitting' | 'unknown' | 'rejected'>('idle');
  const [approvalFeedback, setApprovalFeedback] = useState('');
  const approvalInFlight = useRef<string | null>(null);
  const alwaysRuleForAck = useRef<{ permissionId: string; rule: ReturnType<typeof patternFromPermission> } | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<PendingQuestion | null>(null);
  const [selectedQuestionAnswers, setSelectedQuestionAnswers] = useState<string[]>([]);
  const [customQuestionInput, setCustomQuestionInput] = useState('');
  const [pendingPlanApproval, setPendingPlanApproval] = useState<boolean>(false);
  const [toolProgressMsg, setToolProgressMsg] = useState<string>('');
  const [tokenUsage, setTokenUsage] = useState<TokenUsageData>({ promptTokens: 0, completionTokens: 0, totalCostUsd: 0 });

  useEffect(() => {
    if (!pendingPermission || !workspace || !activeSessionId) return;
    const controller = new AbortController();
    const reconcile = async () => {
      try {
        const states = await listCoreApprovals(workspace, activeSessionId, getAuthHeader, controller.signal);
        if (controller.signal.aborted) return;
        const matching = states.find(item => item.permissionId === pendingPermission.permissionId);
        if (matching && matching.state !== 'pending') {
          const approvedRule = alwaysRuleForAck.current;
          if (approvedRule && approvedRule.permissionId === matching.permissionId &&
              (matching.state === 'approved' || matching.state === 'approved_session')) {
            addRule(workspace, { pattern: approvedRule.rule,
              description: 'Confirmed tool approval', createdAt: Date.now() });
          }
          approvalInFlight.current = null;
          alwaysRuleForAck.current = null;
          setPendingPermission(current => current?.permissionId === matching.permissionId ? null : current);
          setApprovalDispatch('idle');
          setApprovalFeedback('Core approval state: ' + matching.state.replace(/_/g, ' '));
        } else if (matching?.state === 'pending' && approvalInFlight.current === null) {
          setApprovalDispatch(current => current === 'unknown' || current === 'rejected' ? 'idle' : current);
          setApprovalFeedback('Core confirms the request is still pending. You may decide explicitly.');
        }
      } catch { /* Offline/older Core: retain unresolved decision; never replay. */ }
    };
    void reconcile();
    // A decision is authoritative through the bridge ack or a prompt-expiry
    // event. One delayed reconcile replaces the previous 5s poll: it can only
    // recover a lost ack, and it never keeps asking Core about a decision the
    // operator has not made.
    const timer = window.setTimeout(() => {
      if (!document.hidden && approvalInFlight.current) void reconcile();
    }, 8000);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [pendingPermission?.permissionId, workspace, activeSessionId]);

  // A prompt can settle without an ack (TTL expiry or abort). Once the card is
  // gone nothing may stay "submitting": that decision is no longer actionable.
  useEffect(() => {
    if (pendingPermission) return;
    approvalInFlight.current = null;
    alwaysRuleForAck.current = null;
    setApprovalDispatch('idle');
  }, [pendingPermission?.permissionId]);

  const handlePermissionDecision = (approval: boolean | 'session' | 'always') => {
    if (!pendingPermission || approvalDispatch !== 'idle' || approvalInFlight.current ||
        !ws || ws.readyState !== WebSocket.OPEN ||
        wsRef.current !== ws || !activeSessionId) return;
    if (approval !== 'always') alwaysRuleForAck.current = null;
    if (approval === 'always') {
      alwaysRuleForAck.current = {
        permissionId: pendingPermission.permissionId,
        rule: patternFromPermission(pendingPermission),
      };
    }
    const currentPermissionId = pendingPermission.permissionId;
    approvalInFlight.current = currentPermissionId;
    setApprovalDispatch('submitting');
    setApprovalFeedback('Decision sent · waiting for Core acknowledgement.');

    // Safety watchdog: recover UI if Core/ACP never returns an acknowledgement
    window.setTimeout(() => {
      if (approvalInFlight.current === currentPermissionId) {
        approvalInFlight.current = null;
        alwaysRuleForAck.current = null;
        setApprovalDispatch('idle');
        setApprovalFeedback('No Core acknowledgement received within timeout. Status reset.');
      }
    }, 12000);

    try {
      ws.send(JSON.stringify({
        type: 'approve_permission', permissionId: currentPermissionId,
        approval: approval === 'always' ? true : approval,
      }));
    } catch {
      approvalInFlight.current = null;
      alwaysRuleForAck.current = null;
      setApprovalDispatch('unknown');
      setApprovalFeedback('Dispatch uncertain. Reconcile with Core before another decision.');
    }
  };

  const handleQuestionSubmit = () => {
    if (!pendingQuestion || !ws) return;
    const answer = pendingQuestion.options && pendingQuestion.options.length > 0
      ? (pendingQuestion.isMultiSelect ? selectedQuestionAnswers : (selectedQuestionAnswers[0] || customQuestionInput))
      : customQuestionInput;

    ws.send(JSON.stringify({
      type: 'answer_question',
      questionId: pendingQuestion.questionId,
      answer
    }));
    setPendingQuestion(null);
    setSelectedQuestionAnswers([]);
    setCustomQuestionInput('');
  };

  const handlePlanApproval = (action: 'approve' | 'reject') => {
    // Guard: only allow if the plan card is actually visible and pending
    if (!pendingPlanApproval || !ws) return;
    ws.send(JSON.stringify({ type: 'approve_plan', action }));
    setPendingPlanApproval(false);
  };

  return {
    pendingPermission,
    setPendingPermission,
    approvalDispatch,
    setApprovalDispatch,
    approvalFeedback,
    setApprovalFeedback,
    approvalInFlight,
    alwaysRuleForAck,
    pendingQuestion,
    setPendingQuestion,
    selectedQuestionAnswers,
    setSelectedQuestionAnswers,
    customQuestionInput,
    setCustomQuestionInput,
    pendingPlanApproval,
    setPendingPlanApproval,
    toolProgressMsg,
    setToolProgressMsg,
    tokenUsage,
    setTokenUsage,
    handlePermissionDecision,
    handleQuestionSubmit,
    handlePlanApproval,
  };
}
