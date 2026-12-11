import React, { useState, useEffect, useRef } from 'react';

import { type CoreReconnectNotice } from '../services/coreReconnectNotice';
import { TurnRecord } from './chatTurnStatusReducer';
import { getRuntimeSearchParams } from '../utils/runtimeQuery';
import { getBrowserTimeZone } from '../utils/browserTimeZone';
import { getAuthToken } from '../utils/tokenStorage';
import { bridgeReconnectDelay, shouldResetBridgeRetryBudget } from '../services/bridgeReconnectPolicy';
import { useCoreStatus } from './superAgent/useCoreStatus';
import LiveBrowserCard from './browser/LiveBrowserCard';
import { SuperAgentBrainExplorer } from './SuperAgentBrainExplorer';
import { SuperAgentInputContainer } from './SuperAgentInputContainer';
import { useSuperAgentSessions } from './useSuperAgentSessions';
import { useSidebarResize } from './useSidebarResize';
import { getAuthHeader, handleAgentEventPayload, fetchCliPromptHistory } from './SuperAgentConsoleUtils';
import { CoreEventIdDedupe, readCoreEventId } from './coreEventIdDedupe';
import { type AssistantTaskHandoff } from './AssistantTaskDraftPanel';
import { type SubAgentItem } from './SubAgentTerminalModal';
import { ActiveTasksBar, ChecklistTaskItem } from './ActiveTasksBar';
import { getAssistantDrafts, getAssistantTaskStats, type AssistantDraftTask, type AssistantTaskStats } from './AssistantTaskDraftApi';
import { type ProcessItem, type RecentChangeItem } from './SuperAgentSidebar';
import { type SlashCommand } from './superAgent/SuperAgentCommands';
import { canPollChecklist, reconcileSubagentSnapshot, selectSessionScopedAgents } from './superAgentMonitorState';
import { resolveAgentChatModeSwitch, type AgentChatMode, type LegacyAgentChatMode } from './agentModeSession';
import { buildSlashCommands } from './superAgent/slashCommands';
import { createSendHandler, type PendingSend } from './superAgent/createSendHandler';
import { usePendingSendRecovery } from './superAgent/usePendingSendRecovery';
import { createComposerHandlers } from './superAgent/createComposerHandlers';
import { useComposerEffects } from './superAgent/useComposerEffects';
import { useApprovalActions } from './superAgent/useApprovalActions';
import { useSessionComposerDraft } from './superAgent/useSessionComposerDraft';
import { useSuperAgentConfig } from './superAgent/useSuperAgentConfig';
import { useHandoffDispatch } from './superAgent/useHandoffDispatch';
import { handleSocketPayload } from './superAgent/handleSocketPayload';
import type { ComposerAttachment, SuperAgentConsoleProps } from './superAgent/types';
import { SuperAgentConsoleToolbar } from './superAgent/SuperAgentConsoleToolbar';
import { SuperAgentConsoleChatThread } from './superAgent/SuperAgentConsoleChatThread';
import { ConsoleRuntimeHeader } from './superAgent/ConsoleRuntimeHeader';
import { ConsoleHistoryPanel } from './superAgent/ConsoleHistoryPanel';
import { SuperAgentConsoleRightSidebar } from './superAgent/SuperAgentConsoleRightSidebar';
import { SuperAgentConsoleOverlays } from './superAgent/SuperAgentConsoleOverlays';
import { SuperAgentPanelResizer } from './superAgent/SuperAgentPanelResizer';
import { useConsolePanelLayout } from './superAgent/useConsolePanelLayout';

export function SuperAgentConsole({
  activeWorkspacePath,
  workspaces = [],
  onOpenSettings: _onOpenSettings,
  onLoadingChange,
  onOpenFile,
  onOpenDiffTab,
  onOpenStudio,
  browserHandoff,
  onBrowserHandoffConsumed,
  pdfHandoff,
  onPdfHandoffConsumed,
}: SuperAgentConsoleProps) {
  // Workspace & Config state
  const [workspace, setWorkspace] = useState(() => activeWorkspacePath || localStorage.getItem('currentWorkspace') || '');

  // Session & Chat History management
  const [showHistorySidebar, setShowHistorySidebar] = useState<boolean>(true);
  const [showBrainExplorer, setShowBrainExplorer] = useState(false);
  const [showOrchestrationModal, setShowOrchestrationModal] = useState(false);
  // A live turn owns the transcript: background session syncs must not replace
  // messages that are still streaming.
  const isTurnActiveRef = useRef<boolean>(false);
  const {
    sessions,
    activeSessionId,
    messages,
    setMessages,
    hasMore,
    loadingMore,
    loadMoreMessages,
    hasMoreSessions,
    loadingMoreSessions,
    loadMoreSessions,
    handleSelectSession,
    handleNewChat,
    handleDeleteSession,
    handleRenameSession,
    pinnedSessionIds,
    handleTogglePinSession
  } = useSuperAgentSessions(workspace, isTurnActiveRef);

  const [input, setInput] = useSessionComposerDraft(workspace, activeSessionId);
  const [delegateHandoff, setDelegateHandoff] = useState<AssistantTaskHandoff | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    isTurnActiveRef.current = loading;
  }, [loading]);
  const [ws, setWs] = useState<WebSocket | null>(null);
  const {
    status: coreStatus,
    starting: coreStarting,
    startCore,
    refresh: refreshCoreStatus,
  } = useCoreStatus(ws);
  const [browserBridgeReady, setBrowserBridgeReady] = useState(false);
  const [coreReconnectNotice, setCoreReconnectNotice] = useState<CoreReconnectNotice | null>(null);
  const handledBrowserHandoffRef = useRef<string>('');
  const handledPdfHandoffRef = useRef<string>('');

  const [agentMode, setAgentMode] = useState<AgentChatMode>('single');
  // ACP execution engine plus server-owned presets/providers configuration.
  const {
    acpEngine,
    acpModel,
    registeredEngines,
    customArgs,
    setCustomArgs,
    connectTrigger,
    setConnectTrigger,
    presets,
    activePresetId,
    providers,
    activeProviderId,
    showSettingsModal,
    setShowSettingsModal,
    settingsModalTab,
    handleSaveProvider,
    handleDeleteProvider,
    handleSetActiveProvider,
    handleSaveCustomPreset,
    handleDeleteCustomPreset,
    handleOpenSettingsModal,
    handlePresetChange,
    getMainModelLabel,
    handleAcpModelChange,
    handleAcpEngineSelect,
  } = useSuperAgentConfig({ agentMode, setMessages, ws, sessionId: activeSessionId });
  // The retired multi-agent mode is normalized away, so a legacy request keeps
  // the current session instead of opening a new one.
  const selectAgentMode: React.Dispatch<React.SetStateAction<LegacyAgentChatMode>> = update => {
    const nextMode = typeof update === 'function' ? update(agentMode) : update;
    const selection = resolveAgentChatModeSwitch(agentMode, nextMode);
    if (!selection.createSession) return;
    handleNewChat();
    setAgentMode(selection.mode);
  };
  const isAbortedRef = useRef<boolean>(false);

  // Notify parent of AI agent loading state
  useEffect(() => {
    onLoadingChange?.(loading);
  }, [loading, onLoadingChange]);

  // Sync workspace prop when activeWorkspacePath changes
  useEffect(() => {
    if (activeWorkspacePath && activeWorkspacePath !== workspace) {
      setWorkspace(activeWorkspacePath);
    }
  }, [activeWorkspacePath]);

  // Sidebar Monitor & Subagent Terminal states
  const [subagentList, setSubagentList] = useState<SubAgentItem[]>([]);
  // Session-scoped activity only: the sidebar list also contains workspace-wide instances.
  const [timelineSubagents, setTimelineSubagents] = useState<SubAgentItem[]>([]);
  const [approvalJump, setApprovalJump] = useState(0);
  const [procList, setProcList] = useState<ProcessItem[]>([]);
  const [recentChangeList, setRecentChangeList] = useState<RecentChangeItem[]>([]);
  const [bgTaskList, setBgTaskList] = useState<any[]>([]);
  const [backgroundTasks, setBackgroundTasks] = useState<AssistantDraftTask[]>([]);
  const [backgroundTaskStats, setBackgroundTaskStats] = useState<AssistantTaskStats | null>(null);
  const [browserInstanceList, setBrowserInstanceList] = useState<any[]>([]);
  const [checklistTasks, setChecklistTasks] = useState<ChecklistTaskItem[]>([]);
  // Session-scoped monitor state: never carry a previous chat's agents,
  // processes or checklist into the new chat's TASKS widget.
  useEffect(() => {
    setTimelineSubagents([]);
    setSubagentList([]);
    setProcList([]);
    setBgTaskList([]);
    setChecklistTasks([]);
    setBackgroundTasks([]);
    setBackgroundTaskStats(null);
  }, [workspace, activeSessionId]);

  // Core background tasks pinned above the input; poll like the Activity tab,
  // but never let a stale response repopulate a different session.
  useEffect(() => {
    if (!workspace || !activeSessionId) return;
    const controller = new AbortController();
    const refreshBackgroundTasks = async () => {
      try {
        const [drafts, stats] = await Promise.all([
          getAssistantDrafts(workspace, activeSessionId, getAuthHeader, controller.signal, { limit: 20 }),
          getAssistantTaskStats(workspace, activeSessionId, getAuthHeader, controller.signal),
        ]);
        if (controller.signal.aborted) return;
        setBackgroundTasks(drafts.tasks ?? []);
        setBackgroundTaskStats(stats.stats ?? null);
      } catch {
        // Keep the last known tasks; the Activity tab surfaces journal errors.
      }
    };
    void refreshBackgroundTasks();
    const timer = window.setInterval(() => { if (!document.hidden) void refreshBackgroundTasks(); }, 5000);
    const onVisible = () => { if (!document.hidden) void refreshBackgroundTasks(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [workspace, activeSessionId]);
  const [selectedSubagent, setSelectedSubagent] = useState<SubAgentItem | null>(null);
  const [showSidebar, setShowSidebar] = useState<boolean>(() =>
    !(localStorage.getItem('tline-theme') || 'default').startsWith('calm-')
  );
  useEffect(() => {
    const onThemeChanged = (event: Event) => {
      const next = (event as CustomEvent<{ theme: string }>).detail?.theme;
      if (next?.startsWith('calm-')) setShowSidebar(false);
    };
    window.addEventListener('tline-theme-change', onThemeChanged);
    return () => window.removeEventListener('tline-theme-change', onThemeChanged);
  }, []);
  const [rightSidebarTab, setRightSidebarTab] = useState<'activity' | 'monitor'>(() => {
    const saved = localStorage.getItem('tline-right-sidebar-tab');
    return saved === 'monitor' ? 'monitor' : 'activity';
  });

  const handleSelectRightSidebarTab = (tab: 'activity' | 'monitor') => {
    setRightSidebarTab(tab);
    localStorage.setItem('tline-right-sidebar-tab', tab);
  };

  const [isLoadingMonitor, setIsLoadingMonitor] = useState<boolean>(false);

  // Resizable Sidebars state & drag handlers
  const mainConsoleRef = useRef<HTMLDivElement>(null);
  const { historyWidth, monitorWidth, isResizingLeft, isResizingRight, startResizingLeft, startResizingRight } = useSidebarResize(mainConsoleRef);
  // A panel that would squeeze the transcript becomes an overlay on a narrow canvas.
  const consoleLayout = useConsolePanelLayout(mainConsoleRef, {
    monitor: () => setShowSidebar(false),
    history: () => setShowHistorySidebar(false),
  });

  const fetchMonitorData = async () => {
    if (!workspace) return;
    // A poll started for one chat must never repopulate another chat's state
    // when its response lands after the user switched sessions.
    const requestSessionId = activeSessionId;
    const isStaleRequest = () => requestSessionId !== activeSessionIdRef.current;
    setIsLoadingMonitor(true);
    try {
      const workspaceId = btoa(workspace);
      const gitRes = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/git/status`, {
        headers: getAuthHeader()
      });
      if (gitRes.ok) {
        const changes = await gitRes.json();
        if (isStaleRequest()) return;
        if (Array.isArray(changes)) {
          setRecentChangeList(changes.map((c: any) => ({
            path: typeof c === 'string' ? c : (c.path || c.file || ''),
            type: typeof c === 'string' ? 'modified' : (c.type || c.status || 'modified'),
            staged: c.staged
          })));
        }
      }

      const instRes = await fetch('/api/superagent/instances', {
        headers: getAuthHeader()
      });
      if (instRes.ok) {
        const instData = await instRes.json();
        if (isStaleRequest()) return;
        const rawAgents = [
          ...(Array.isArray(instData.subagents) ? instData.subagents : []),
          ...(Array.isArray(instData.superagents) ? instData.superagents : [])
        ];

        // The registry snapshot is authoritative: prune agents it no longer
        // reports instead of merging them forever.
        setSubagentList(prev => reconcileSubagentSnapshot(prev, rawAgents));
        setTimelineSubagents(prev => {
          // A Core that reports per-instance session ownership is authoritative;
          // a legacy Core only lets this chat refresh agents it already observed.
          const { agents } = selectSessionScopedAgents(
            rawAgents,
            activeSessionId,
            new Set(prev.map(agent => agent.id)),
          );
          return reconcileSubagentSnapshot(prev, agents);
        });

        if (Array.isArray(instData.procs)) {
          setProcList(instData.procs);
        }
        if (Array.isArray(instData.bgTasks)) {
          setBgTaskList(instData.bgTasks);
        }
        if (Array.isArray(instData.browserInstances)) {
          setBrowserInstanceList(instData.browserInstances);
        }
      }

      // Older Core falls back to a workspace/same-workspace checklist for an
      // unresolved session, so only ask once this session is ready. The helper
      // keeps that gate as defence-in-depth; newer Core fails closed instead.
      if (!canPollChecklist(activeSessionId, sessionRegisteredRef.current)) {
        setChecklistTasks([]);
      } else {
        const tasksUrl = `/api/superagent/tasks?workspace=${encodeURIComponent(workspace)}&sessionId=${encodeURIComponent(activeSessionId)}`;
        const tasksRes = await fetch(tasksUrl, {
          headers: getAuthHeader()
        });
        if (tasksRes.ok) {
          const tasksData = await tasksRes.json();
          if (isStaleRequest()) return;
          if (Array.isArray(tasksData.tasks)) {
            setChecklistTasks(tasksData.tasks);
          }
        }
      }
    } catch (e) {
      console.error('Failed to fetch monitor data:', e);
    } finally {
      setIsLoadingMonitor(false);
    }
  };

  useEffect(() => {
    fetchMonitorData();
    const interval = setInterval(fetchMonitorData, 6000);
    return () => clearInterval(interval);
  }, [workspace, activeSessionId, connectTrigger]);

  // Enhanced Input States
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [suggestions, setSuggestions] = useState<SlashCommand[]>([]);
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const [installedSkills, setInstalledSkills] = useState<Array<{ name: string; description: string }>>([]);
  const [history, setHistory] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('superagent_prompt_history');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const consoleContainerRef = useRef<HTMLDivElement>(null);

  // Sync prompt history with CLI history file
  useEffect(() => {
    fetchCliPromptHistory().then(cliHistory => {
      if (cliHistory && cliHistory.length > 0) {
        setHistory(prev => {
          const merged = Array.from(new Set([...cliHistory.slice().reverse(), ...prev])).slice(0, 100);
          try {
            localStorage.setItem('superagent_prompt_history', JSON.stringify(merged));
          } catch (e) {}
          return merged;
        });
      }
    });
  }, [connectTrigger]);

  // Fetch installed skills from SuperAgent for slash command autocomplete
  useEffect(() => {
    const fetchSkills = async () => {
      try {
        const res = await fetch('/api/superagent/skills', { headers: getAuthHeader() });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.skills)) {
            setInstalledSkills(data.skills);
          }
        }
      } catch {}
    };
    fetchSkills();
  }, [connectTrigger]);
  // Attachment States & Helpers
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Automatically update workspace when activeWorkspacePath prop changes
  useEffect(() => {
    if (activeWorkspacePath && activeWorkspacePath !== workspace) {
      setWorkspace(activeWorkspacePath);
      localStorage.setItem('currentWorkspace', activeWorkspacePath);
      setConnectTrigger(prev => prev + 1);
    }
  }, [activeWorkspacePath]);

  const activeSessionIdRef = useRef(activeSessionId);
  const activeWsUrlRef = useRef<string>('');
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttemptsRef = useRef<number>(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const turnRecordsRef = useRef<Map<string, TurnRecord>>(new Map());
  const sessionReadyRef = useRef<boolean>(false);
  // Sticky "Core has registered this session" marker for the checklist poll:
  // lifecycle frames such as SSE_CONNECTING arrive right after READY and must
  // not close the gate, or the session's own checklist would never load.
  const sessionRegisteredRef = useRef<boolean>(false);
  useEffect(() => {
    sessionRegisteredRef.current = false;
  }, [workspace, activeSessionId]);
  const surfacedLifecycleWarningsRef = useRef<Map<string, Set<string>>>(new Map());
  const pendingSendRef = useRef<PendingSend | null>(null);
  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);
  // Approval, question and plan prompts plus their Core reconciliation watchdog.
  const {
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
  } = useApprovalActions({ ws, wsRef, workspace, activeSessionId });

  // A prompt queued while the session is not READY depends on a lifecycle frame
  // that may never arrive; the hook bounds that wait and reports the outcome.
  const { onPendingSendQueued } = usePendingSendRecovery({
    pendingSendRef,
    setLoading,
    setToolProgressMsg,
    setMessages,
    setConnectTrigger,
  });

  useEffect(() => {
    if (pendingPermission) {
      setShowSidebar(true);
      handleSelectRightSidebarTab('activity');
    }
  }, [pendingPermission?.permissionId, approvalJump]);

  useEffect(() => {
    if (delegateHandoff && delegateHandoff.workspace === workspace && delegateHandoff.sessionId === activeSessionId) {
      setShowSidebar(true);
      handleSelectRightSidebarTab('activity');
    }
  }, [delegateHandoff, workspace, activeSessionId]);
  const bindingConflictHandledRef = useRef<Set<string>>(new Set());
  // Core rejected this chat because another workspace owns the ID. Retrying the
  // same pair cannot succeed, so recover once by opening a workspace-local chat.
  const handleSessionBindingConflict = (conflictSessionId: string, boundWorkspace?: string) => {
    if (!conflictSessionId || bindingConflictHandledRef.current.has(conflictSessionId)) return;
    bindingConflictHandledRef.current.add(conflictSessionId);
    console.warn('[SuperAgent] session bound elsewhere', conflictSessionId, boundWorkspace || '(workspace unknown)');
    handleNewChat();
  };

  useEffect(() => {
    // An empty ID means the workspace's session list is still loading. Opening a
    // socket with `sessionId=` would only be rejected by the bridge.
    if (!activeSessionId) return;
    const params = getRuntimeSearchParams();
    const isWinPort = params.get('port') || window.location.port || '8080';
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    
    let host = window.location.host;
    if (host.endsWith(':5773')) {
      host = host.slice(0, -5) + ':5779';
    } else if (isWinPort && isWinPort !== window.location.port) {
      host = `${window.location.hostname}:${isWinPort}`;
    }

    // Re-read current credentials on every attempt, including sessionStorage.
    const token = getAuthToken() || '';
    const wsUrl = `${protocol}//${host}/api/superagent?workspace=${encodeURIComponent(workspace)}&agentMode=${encodeURIComponent(agentMode)}&customArgs=${encodeURIComponent(customArgs)}&sessionId=${encodeURIComponent(activeSessionId)}&browserTimeZone=${encodeURIComponent(getBrowserTimeZone() || '')}`;

    activeWsUrlRef.current = wsUrl;
    console.log('[SuperAgent] Connecting to bridge:', `${protocol}//${host}/api/superagent`, { workspace: workspace || 'Default', agentMode });
    const socket = token
      ? new WebSocket(wsUrl, ['tline-bearer', token])
      : new WebSocket(wsUrl);
    // One memory per socket: a replacement connection must render every id the
    // previous one never delivered, and Core replays from an exclusive cursor.
    const coreEventDedupe = new CoreEventIdDedupe();
    let connectedAt = 0;
    // A stalled handshake should not leave the UI permanently CONNECTING.
    const connectTimeout = window.setTimeout(() => {
      if (wsRef.current === socket && socket.readyState === WebSocket.CONNECTING) {
        console.warn('[SuperAgent WS] Handshake timed out; reconnecting.');
        try { socket.close(); } catch {}
      }
    }, 12000);

    socket.onopen = () => {
      if (wsRef.current !== socket) return;
      window.clearTimeout(connectTimeout);
      connectedAt = Date.now();
      sessionReadyRef.current = false;
      sessionRegisteredRef.current = false;
      console.log(`[SuperAgent WS] Connection established. Workspace: ${workspace || 'Default'}`);
      setBrowserBridgeReady(true);
      // Read-only status check after WS reconnect: never resubmit chat or tools.
      socket.send(JSON.stringify({ type: 'core_health_probe', sessionId: activeSessionIdRef.current }));
    };

    socket.onmessage = (event) => {
      if (wsRef.current !== socket) return; // Old socket events must not affect its replacement.
      try {
        const payload = JSON.parse(event.data);
        // A repeated Core event id is a replay. Drop it before any side effect
        // (message append, permission prompt, turn status) can run twice.
        if (!coreEventDedupe.accept(payload)) return;
        const authoritativeFrame = readCoreEventId(payload) !== undefined;
        const consumed = handleSocketPayload(payload, {
          workspace, activeSessionIdRef, wsUrl, socket,
          approvalInFlight, alwaysRuleForAck, isAbortedRef,
          sessionReadyRef, sessionRegisteredRef, surfacedLifecycleWarningsRef,
          pendingSendRef, activeWsUrlRef,
          setApprovalDispatch, setApprovalFeedback, setPendingPermission,
          setCoreReconnectNotice, setMessages, setToolProgressMsg, setTimelineSubagents,
          onSessionBindingConflict: handleSessionBindingConflict,
        });
        if (consumed) return;

        handleAgentEventPayload(
          payload, setLoading, setToolProgressMsg, setMessages, setSubagentList,
          setPendingPermission, setPendingQuestion, setSelectedQuestionAnswers,
          setCustomQuestionInput, setPendingPlanApproval, isAbortedRef, activeSessionIdRef.current,
          setTokenUsage,
          turnRecordsRef,
          { authoritativeFrame }
        );
      } catch (e) {
        setMessages(prev => [...prev, { role: 'assistant', text: event.data }]);
        setLoading(false);
      }
    };

    socket.onclose = (event) => {
      window.clearTimeout(connectTimeout);
      if (wsRef.current !== socket) return; // Prevent stale close events from reconnecting a replacement.
      sessionReadyRef.current = false;
      sessionRegisteredRef.current = false;
      console.log('[SuperAgent WS] Connection closed.', { code: event.code, clean: event.wasClean });
      setBrowserBridgeReady(false);
      if (approvalInFlight.current) {
        approvalInFlight.current = null;
        setApprovalDispatch('unknown');
        setApprovalFeedback('Connection interrupted after approval dispatch. Verifying Core status before another action.');
      }
      setLoading(false);
      setCoreReconnectNotice({
        type: 'core_reconnect_state', sessionId: activeSessionIdRef.current,
        phase: 'offline', code: 'BRIDGE_DISCONNECTED',
        message: 'Desktop bridge disconnected. Connection checks will retry; pending prompts and tools are not resent.',
        automaticChatReplayAllowed: false,
      });
      // Reset only after a sustained connection; rapid open/close loops
      // retain their increasing backoff.
      if (shouldResetBridgeRetryBudget(connectedAt, Date.now())) reconnectAttemptsRef.current = 0;
      const attempts = reconnectAttemptsRef.current + 1;
      reconnectAttemptsRef.current = attempts;
      // Retry indefinitely at a capped cadence; only read-only probes run.
      // No chat, tool or approval request is replayed.
      const delay = bridgeReconnectDelay(attempts);
      console.log(`[SuperAgent WS] Reconnect attempt ${attempts} in ${delay}ms`);
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        setConnectTrigger(prev => prev + 1);
      }, delay);
    };

    wsRef.current = socket;
    setWs(socket);

    return () => {
      activeWsUrlRef.current = '';
      wsRef.current = null;
      window.clearTimeout(connectTimeout);
      // React may create a new socket with the same URL before this one
      // closes. Suppress teardown events so they cannot close the new one.
      socket.onclose = null;
      socket.onmessage = null;
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (socket.readyState === WebSocket.CONNECTING) {
        socket.onopen = () => {
          try { socket.close(); } catch {}
        };
      } else {
        try { socket.close(); } catch {}
      }
    };
  }, [workspace, agentMode, customArgs, activeSessionId, connectTrigger]);

  // Slash action closures read the command list through this render-scoped
  // reference; the sender and the command builder depend on each other.
  const slashCommandsRef = useRef<SlashCommand[]>([]);

  const handleSend = createSendHandler({
    input,
    setInput,
    attachments,
    setAttachments,
    history,
    setHistory,
    setHistoryIndex,
    handleAbort,
    getSlashCommands: () => slashCommandsRef.current,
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
  });
  // One-shot browser/PDF handoffs ride the existing authorized chat channel.
  useHandoffDispatch({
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
  });
  const slashCommands = buildSlashCommands({
    ws,
    workspace,
    agentMode,
    customArgs,
    setMessages,
    selectAgentMode,
    setCustomArgs,
    setWorkspace,
    setConnectTrigger,
    handleSend,
    handleAbort,
    onOpenStudio,
    handleAcpModelChange,
    acpEngine,
    acpModel,
    registeredEngines,
    installedSkills,
    setShowBrainExplorer,
  });
  slashCommandsRef.current = slashCommands;
  const {
    handleFileChange,
    removeAttachment,
    adjustHeight,
    handleKeyDown,
    handleSelectSuggestion,
  } = createComposerHandlers({
    input,
    setInput,
    setAttachments,
    textareaRef,
    showSuggestions,
    suggestions,
    suggestionIndex,
    setSuggestionIndex,
    setShowSuggestions,
    history,
    historyIndex,
    setHistoryIndex,
    handleSend,
    loading,
    handleAbort,
  });

  useComposerEffects({
    consoleContainerRef,
    setShowSuggestions,
    input,
    setSuggestions,
    setSuggestionIndex,
    slashCommands,
    workspace,
    agentMode,
    adjustHeight,
  });
  function handleAbort() {
    isAbortedRef.current = true;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'abort' }));
    }
    setLoading(false);
    setToolProgressMsg('');
    setPendingPermission(null);
    setPendingQuestion(null);
    setPendingPlanApproval(false);
    setSubagentList(prev => prev.map(sa => sa.status === 'RUNNING' ? { ...sa, status: 'CANCELLED', logs: [...(sa.logs || []), `[${new Date().toLocaleTimeString()}] Subagent cancelled by user abort.`] } : sa));
    setMessages(prev => [...prev, { role: 'system', text: '⏹️ Agent execution stopped by user.' }]);
  };

  const [compacting, setCompacting] = useState(false);

  /**
   * Manual context compaction. Core owns the strategy and the history database;
   * the desktop only asks it to compact the active session and reports the
   * resulting metadata. Mirrors the CLI `/compact` command.
   */
  const handleCompactContext = async () => {
    if (compacting) return;
    setCompacting(true);
    try {
      const params = new URLSearchParams();
      if (workspace) params.set('workspace', workspace);
      if (activeSessionId) params.set('sessionId', activeSessionId);
      const response = await fetch(`/api/superagent/context/compact?${params.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify({}),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'Context compaction failed');
      const before = typeof data.messagesBefore === 'number' ? data.messagesBefore : null;
      const after = typeof data.messagesAfter === 'number' ? data.messagesAfter : null;
      const strategy = typeof data.strategy === 'string' ? data.strategy : 'compacted';
      setMessages(prev => [...prev, {
        role: 'system',
        text: before !== null && after !== null
          ? `🗜️ Context compacted (${strategy}): ${before} → ${after} messages.`
          : `🗜️ Context compacted (${strategy}).`,
      }]);
    } catch (err) {
      setMessages(prev => [...prev, {
        role: 'system',
        text: `⚠️ Context compaction failed: ${err instanceof Error ? err.message : String(err)}`,
      }]);
    } finally {
      setCompacting(false);
    }
  };

  const handleSelectSessionWrapped = (id: string) => {
    isAbortedRef.current = true;
    setLoading(false); setToolProgressMsg(''); setPendingPermission(null);
    setPendingQuestion(null); setPendingPlanApproval(false);
    handleSelectSession(id);
  };

  const handleNewChatWrapped = () => {
    isAbortedRef.current = true;
    setLoading(false); setToolProgressMsg(''); setPendingPermission(null);
    setPendingQuestion(null); setPendingPlanApproval(false);
    handleNewChat();
  };
  const handleSelectProc = (proc: any) => {
    const saItem: SubAgentItem = {
      id: proc.id || `proc-${proc.pid}`,
      typeName: 'Process',
      role: `Process #${proc.pid} — ${proc.name || proc.commandLine || 'Command'}`,
      status: proc.hasExited ? 'COMPLETED' : (proc.status === 'running' ? 'RUNNING' : proc.status),
      prompt: proc.commandLine || proc.name,
      logs: proc.logs || [],
    };
    setSelectedSubagent(saItem);
  };
  return (
    <div className="calm-chat-workspace flex flex-col h-full w-full bg-[var(--bg-main)] text-[var(--text-main)] overflow-hidden font-sans" data-sa-layout={consoleLayout}>
      <SuperAgentConsoleToolbar
        showHistorySidebar={showHistorySidebar}
        setShowHistorySidebar={setShowHistorySidebar}
        workspace={workspace}
        acpEngine={acpEngine}
        acpModel={acpModel}
        handleAcpEngineSelect={handleAcpEngineSelect}
        handleAcpModelChange={handleAcpModelChange}
        showBrainExplorer={showBrainExplorer}
        setShowBrainExplorer={setShowBrainExplorer}
        setShowOrchestrationModal={setShowOrchestrationModal}
        showSidebar={showSidebar}
        setShowSidebar={setShowSidebar}
        rightSidebarTab={rightSidebarTab}
        handleSelectRightSidebarTab={handleSelectRightSidebarTab}
        pendingPermission={pendingPermission}
        workspaces={workspaces}
        setWorkspace={setWorkspace}
        customArgs={customArgs}
        setCustomArgs={setCustomArgs}
        setConnectTrigger={setConnectTrigger}
        setMessages={setMessages}
        handleOpenSettingsModal={handleOpenSettingsModal}
      />
      <ConsoleRuntimeHeader
        coreStatus={coreStatus}
        coreStarting={coreStarting}
        startCore={startCore}
        refreshCoreStatus={refreshCoreStatus}
        reconnectNotice={coreReconnectNotice}
        activeSessionId={activeSessionId}
        ws={ws}
        bumpConnectTrigger={() => setConnectTrigger(n => n + 1)}
      />
      {/* Live browser: mirrors or natively hosts the embedded real browser tab */}
      <LiveBrowserCard />

      <div className="flex-1 flex overflow-hidden relative w-full" ref={mainConsoleRef}>
          {showBrainExplorer && (
            <div className="absolute right-0 inset-y-0 z-40 w-full max-w-[760px]">
              <SuperAgentBrainExplorer activeSessionId={activeSessionId} onClose={() => setShowBrainExplorer(false)} />
            </div>
          )}
          {/* Left Resizable Chat History Sidebar */}
          <ConsoleHistoryPanel
            visible={showHistorySidebar}
            width={historyWidth}
            onResizeStart={startResizingLeft}
            sidebar={{
              sessions,
              activeSessionId,
              pinnedSessionIds,
              onTogglePinSession: handleTogglePinSession,
              onSelectSession: handleSelectSessionWrapped,
              onNewChat: handleNewChatWrapped,
              onDeleteSession: handleDeleteSession,
              onRenameSession: handleRenameSession,
              hasMoreSessions,
              loadingMoreSessions,
              onLoadMoreSessions: loadMoreSessions,
              isProcessing: loading,
            }}
          />
          <div className="flex-1 flex flex-col h-full overflow-hidden w-full min-w-0 relative">
            <SuperAgentConsoleChatThread
              messages={messages}
              activeSessionId={activeSessionId}
              loading={loading}
              hasMore={hasMore}
              loadingMore={loadingMore}
              loadMoreMessages={loadMoreMessages}
              toolProgressMsg={toolProgressMsg}
              pendingPermission={pendingPermission}
              setShowSidebar={setShowSidebar}
              handleSelectRightSidebarTab={handleSelectRightSidebarTab}
              setApprovalJump={setApprovalJump}
              tokenUsage={tokenUsage}
              presets={presets}
              activePresetId={activePresetId}
              agentMode={agentMode}
              pendingQuestion={pendingQuestion}
              selectedQuestionAnswers={selectedQuestionAnswers}
              setSelectedQuestionAnswers={setSelectedQuestionAnswers}
              customQuestionInput={customQuestionInput}
              setCustomQuestionInput={setCustomQuestionInput}
              handleQuestionSubmit={handleQuestionSubmit}
              pendingPlanApproval={pendingPlanApproval}
              handlePlanApproval={handlePlanApproval}
              onOpenFile={onOpenFile}
              onOpenDiff={onOpenDiffTab ? (filePath) => onOpenDiffTab('WORKTREE', filePath) : undefined}
            />

          {/* Active Tasks Widget — pinned above input, outside scroll area */}
          <ActiveTasksBar
            subagents={timelineSubagents}
            procs={procList}
            checklistTasks={checklistTasks}
            backgroundTasks={backgroundTasks}
            backgroundStats={backgroundTaskStats}
            onSelectBackgroundTask={() => { handleSelectRightSidebarTab('activity'); setShowSidebar(true); }}
            onSelectSubAgent={(sa) => setSelectedSubagent(sa)}
            onSelectProc={handleSelectProc}
          />

            <SuperAgentInputContainer
              input={input}
              setInput={setInput}
              handleKeyDown={handleKeyDown}
              handleSend={handleSend}
              handleAbort={handleAbort}
              onCompactContext={handleCompactContext}
              compacting={compacting}
              canDelegateAsTask={Boolean(workspace && activeSessionId &&
                sessions.some(session => session.id === activeSessionId))}
              onDelegateAsTask={() => {
                if (!input.trim() || attachments.length || !workspace || !activeSessionId ||
                    !sessions.some(session => session.id === activeSessionId)) return;
                setDelegateHandoff(previous => ({
                  id: (previous?.id ?? 0) + 1,
                  text: input, workspace, sessionId: activeSessionId,
                }));
                setShowSidebar(true);
                handleSelectRightSidebarTab('activity');
              }}
              loading={loading}
              ws={ws}
              attachments={attachments}
              removeAttachment={removeAttachment}
              fileInputRef={fileInputRef}
              handleFileChange={handleFileChange}
              textareaRef={textareaRef}
              consoleContainerRef={consoleContainerRef}
              presets={presets}
              activePresetId={activePresetId}
              agentMode={agentMode}
              handlePresetChange={handlePresetChange}
              getMainModelLabel={getMainModelLabel}
              acpEngine={acpEngine}
              acpModel={acpModel}
              onAcpModelChange={handleAcpModelChange}
              acpEngines={registeredEngines}
              showSuggestions={showSuggestions}
              suggestions={suggestions}
              suggestionIndex={suggestionIndex}
              setSuggestionIndex={setSuggestionIndex}
              handleSelectSuggestion={handleSelectSuggestion}
            />
          </div>

          {/* Right Resizer Drag Handle (Subtle Gutter) */}
          {showSidebar && (
            <SuperAgentPanelResizer side="right" onMouseDown={startResizingRight} />
          )}

          {/* Right Resizable Live Activity & Monitor Sidebar */}
          {showSidebar && (
            <SuperAgentConsoleRightSidebar
              monitorWidth={monitorWidth}
              rightSidebarTab={rightSidebarTab}
              handleSelectRightSidebarTab={handleSelectRightSidebarTab}
              pendingPermission={pendingPermission}
              subagentList={subagentList}
              procList={procList}
              setShowSidebar={setShowSidebar}
              workspace={workspace}
              activeSessionId={activeSessionId}
              messages={messages}
              timelineSubagents={timelineSubagents}
              handlePermissionDecision={handlePermissionDecision}
              approvalDispatch={approvalDispatch}
              approvalFeedback={approvalFeedback}
              ws={ws}
              approvalJump={approvalJump}
              delegateHandoff={delegateHandoff}
              setInput={setInput}
              setSelectedSubagent={setSelectedSubagent}
              handleSelectProc={handleSelectProc}
              recentChangeList={recentChangeList}
              bgTaskList={bgTaskList}
              browserInstanceList={browserInstanceList}
              fetchMonitorData={fetchMonitorData}
              isLoadingMonitor={isLoadingMonitor}
              onOpenFile={onOpenFile}
              onOpenDiffTab={onOpenDiffTab}
            />
          )}

          {/* Drag Overlay to prevent mouse event loss */}
          {(isResizingLeft || isResizingRight) && (
            <div className="fixed inset-0 z-50 cursor-col-resize bg-transparent" />
          )}
        </div>
      <SuperAgentConsoleOverlays
        selectedSubagent={selectedSubagent}
        setSelectedSubagent={setSelectedSubagent}
        subagentList={subagentList}
        procList={procList}
        showSettingsModal={showSettingsModal}
        setShowSettingsModal={setShowSettingsModal}
        workspaces={workspaces}
        workspace={workspace}
        setWorkspace={setWorkspace}
        customArgs={customArgs}
        setCustomArgs={setCustomArgs}
        setConnectTrigger={setConnectTrigger}
        showSidebar={showSidebar}
        setShowSidebar={setShowSidebar}
        fetchMonitorData={fetchMonitorData}
        isLoadingMonitor={isLoadingMonitor}
        setMessages={setMessages}
        providers={providers}
        activeProviderId={activeProviderId}
        handleSaveProvider={handleSaveProvider}
        handleDeleteProvider={handleDeleteProvider}
        handleSetActiveProvider={handleSetActiveProvider}
        presets={presets}
        activePresetId={activePresetId}
        handlePresetChange={handlePresetChange}
        handleSaveCustomPreset={handleSaveCustomPreset}
        handleDeleteCustomPreset={handleDeleteCustomPreset}
        settingsModalTab={settingsModalTab}
        showOrchestrationModal={showOrchestrationModal}
        setShowOrchestrationModal={setShowOrchestrationModal}
      />
    </div>
  );
}
