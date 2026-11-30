import React, { useState, useEffect, useRef } from 'react';
import { WorkspaceInfo } from '../hooks/useTerminals';

import { QuestionCard, PlanCard, TokenUsageCard, PendingPermission, PendingQuestion, TokenUsageData } from './SuperAgentInteractiveCards';
import { getSlashCommands, getSubCommands, getCliOnlySuggestions, isCliOnlyCommand, SlashCommand } from './SuperAgentCommands';
import { parseParityCommand, runParityCommand } from './SuperAgentParityActions';
import { SuperAgentSidebar, RecentChangeItem, ProcessItem } from './SuperAgentSidebar';
import { SubAgentTerminalModal, SubAgentItem } from './SubAgentTerminalModal';
import { ActiveTasksBar, ChecklistTaskItem } from './ActiveTasksBar';
import { reconcileSubagentSnapshot } from './superAgentMonitorState';
import { SuperAgentTaskMonitor } from './SuperAgentTaskMonitor';
import { type AssistantTaskHandoff } from './AssistantTaskDraftPanel';
import { AssistantActivityCenter } from './AssistantActivityCenter';
import { listCoreApprovals } from './CoreApprovalStatusApi';
import { resolveAgentChatModeSwitch } from './agentModeSession';
import { SuperAgentBrainExplorer } from './SuperAgentBrainExplorer';
import { SuperAgentInputContainer } from './SuperAgentInputContainer';
import { SuperAgentSettingsMenu } from './SuperAgentSettingsMenu';
import { SessionIdBadge } from './SessionIdBadge';
import { isFreshBrowserHandoff } from './browserHandoffRouting';

import { SuperAgentSettingsModal } from './SuperAgentSettingsModal';
import { ProviderProfile } from './SuperAgentLoginManager';
import { SuperAgentGroupedMessages } from './SuperAgentGroupedMessages';
import { SuperAgentHistorySidebar } from './SuperAgentHistorySidebar';
import { useSuperAgentSessions, isSystemNoiseMsg } from './useSuperAgentSessions';
import { useSidebarResize } from './useSidebarResize';
import { getAuthHeader, readFileAsText, getMainModelLabel as getModelLabelUtil, handleAgentEventPayload, fetchCliPromptHistory } from './SuperAgentConsoleUtils';
import { CoreEventIdDedupe, readCoreEventId } from './coreEventIdDedupe';
import { extractLifecycleWarnings } from '../services/sessionLifecycleContract';
import { prepareMultimodalPrompt } from './superAgentMultimodalClient';
import { TurnRecord } from './chatTurnStatusReducer';
import { History, Folder, Activity, Sparkles, RefreshCw, ArrowDown, MoreVertical, Brain, Network, X, Cpu } from 'lucide-react';
import { CliBridgeOrchestrationDashboard } from './CliBridgeOrchestrationDashboard';
import { getRuntimeSearchParams } from '../utils/runtimeQuery';
import { getAuthToken } from '../utils/tokenStorage';
import { bridgeReconnectDelay, shouldResetBridgeRetryBudget } from '../services/bridgeReconnectPolicy';
import { parseCoreReconnectNotice, type CoreReconnectNotice } from '../services/coreReconnectNotice';
import { CoreReconnectBanner } from './CoreReconnectBanner';
import LiveBrowserCard from './browser/LiveBrowserCard';
import { addRule, loadRules, matchesRule, patternFromPermission } from '../utils/permissionRules';
import { AcpEngineSelector, FALLBACK_ACP_ENGINES } from './AcpEngineSelector';

interface SuperAgentConsoleProps {
  activeWorkspacePath?: string;
  workspaces?: WorkspaceInfo[];
  onOpenSettings?: () => void;
  onLoadingChange?: (isLoading: boolean) => void;
  onOpenFile?: (filePath: string, fileName?: string) => void;
  onOpenDiffTab?: (commitHash: string, filePath: string, worktreePath?: string) => void;
  onOpenStudio?: () => void;
  browserHandoff?: { id: string; workspacePath: string; instruction: string; createdAt: number } | null;
  onBrowserHandoffConsumed?: (id: string) => void;
  pdfHandoff?: { id: string; workspacePath: string; instruction: string; createdAt: number } | null;
  onPdfHandoffConsumed?: (id: string) => void;
}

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

  const [input, setInput] = useState('');
  const [delegateHandoff, setDelegateHandoff] = useState<AssistantTaskHandoff | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    isTurnActiveRef.current = loading;
  }, [loading]);
  const [ws, setWs] = useState<WebSocket | null>(null);
  const [browserBridgeReady, setBrowserBridgeReady] = useState(false);
  const [coreReconnectNotice, setCoreReconnectNotice] = useState<CoreReconnectNotice | null>(null);
  const handledBrowserHandoffRef = useRef<string>('');
  const handledPdfHandoffRef = useRef<string>('');
  const chatEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);

  const [agentMode, setAgentMode] = useState<'single' | 'multi'>('single');

  // ACP Execution Core Engine state (preserves unified single-thread chat session)
  const [acpEngine, setAcpEngine] = useState<string>(() => {
    return localStorage.getItem('tline_acp_engine') || 'superagent';
  });
  const [registeredEngines, setRegisteredEngines] = useState<any[]>(FALLBACK_ACP_ENGINES);
  const [acpModel, setAcpModel] = useState<string>(() => {
    const curEngine = localStorage.getItem('tline_acp_engine') || 'superagent';
    const fallbackEngine = FALLBACK_ACP_ENGINES.find(e => e.id === curEngine);
    return localStorage.getItem(`tline_acp_model_${curEngine}`) || fallbackEngine?.defaultModel || '';
  });
  const lastSuperagentPresetRef = useRef<string>('');

  useEffect(() => {
    fetch('/api/superagent/acp/engines')
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (Array.isArray(data?.engines) && data.engines.length > 0) {
          setRegisteredEngines(data.engines);
        }
      })
      .catch(() => {});
  }, []);

  // Server sessions are mode-bound. Preserve the previous session and open a
  // fresh one when switching modes, instead of replacing its active agent.
  const selectAgentMode: React.Dispatch<React.SetStateAction<'single' | 'multi'>> = update => {
    const nextMode = typeof update === 'function' ? update(agentMode) : update;
    const selection = resolveAgentChatModeSwitch(agentMode, nextMode);
    if (!selection.createSession) return;
    handleNewChat();
    setAgentMode(selection.mode);
  };
  const [customArgs, setCustomArgs] = useState('');
  const [connectTrigger, setConnectTrigger] = useState(0);
  const isAbortedRef = useRef<boolean>(false);
  const isPrependingRef = useRef<boolean>(false);
  const [showScrollBottomBtn, setShowScrollBottomBtn] = useState<boolean>(false);
  const isSessionSwitchRef = useRef<boolean>(true);
  const prevSessionIdRef = useRef<string>(activeSessionId);
  const isUserScrolledUpRef = useRef<boolean>(false);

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

  interface ModelPreset {
    id: string;
    name: string;
    description: string;
    models: Record<string, { providerProfileId: string; model: string } | string | any>;
  }

  const [presets, setPresets] = useState<{ single: ModelPreset[]; multi: ModelPreset[] }>({ single: [], multi: [] });
  const [activePresetId, setActivePresetId] = useState<{ single: string; multi: string }>({ single: '', multi: '' });
  const [providers, setProviders] = useState<ProviderProfile[]>([]);
  const [activeProviderId, setActiveProviderId] = useState<string>('');
  const [showSettingsModal, setShowSettingsModal] = useState<boolean>(false);
  const [settingsModalTab, setSettingsModalTab] = useState<'login' | 'presets' | 'execution' | 'monitor' | 'mcp' | 'skills' | 'memory' | 'chains'>('login');

  // Sidebar Monitor & Subagent Terminal states
  const [subagentList, setSubagentList] = useState<SubAgentItem[]>([]);
  // Session-scoped activity only: the sidebar list also contains workspace-wide instances.
  const [timelineSubagents, setTimelineSubagents] = useState<SubAgentItem[]>([]);
  const [approvalJump, setApprovalJump] = useState(0);
  const [procList, setProcList] = useState<ProcessItem[]>([]);
  const [recentChangeList, setRecentChangeList] = useState<RecentChangeItem[]>([]);
  const [bgTaskList, setBgTaskList] = useState<any[]>([]);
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

  const [showSettingsMenu, setShowSettingsMenu] = useState<boolean>(false);
  const [isLoadingMonitor, setIsLoadingMonitor] = useState<boolean>(false);

  // Resizable Sidebars state & drag handlers
  const mainConsoleRef = useRef<HTMLDivElement>(null);
  const { historyWidth, monitorWidth, isResizingLeft, isResizingRight, startResizingLeft, startResizingRight } = useSidebarResize(mainConsoleRef);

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
          // Keep the session-scoped membership; the registry only refreshes
          // and prunes agents this session already observed.
          const scopedIds = new Set(prev.map(agent => agent.id));
          return reconcileSubagentSnapshot(prev, rawAgents.filter((agent: any) => scopedIds.has(agent?.id)));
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

      // Core falls back to the workspace checklist when the requested session
      // is not registered yet (a brand-new chat) and resolves any same-workspace
      // session when no id is given, so only ask once this session is ready.
      if (!activeSessionId || !sessionRegisteredRef.current) {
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

  const fetchConfig = async () => {
    try {
      const response = await fetch('/api/superagent/config', {
        headers: getAuthHeader()
      });
      if (response.ok) {
        const data = await response.json();
        setPresets(data.presets || { single: [], multi: [] });
        setActivePresetId(data.activePresetId || { single: '', multi: '' });
        setProviders(data.providers || []);
        setActiveProviderId(data.activeProviderProfileId || '');
      }
    } catch (e) {
      console.error('Failed to fetch SuperAgent model config:', e);
    }
  };

  useEffect(() => {
    fetchConfig();
  }, [connectTrigger]);

  const handleSaveProvider = async (provider: ProviderProfile) => {
    const res = await fetch('/api/superagent/config/provider', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
      body: JSON.stringify({ provider })
    });
    if (res.ok) fetchConfig();
  };

  const handleDeleteProvider = async (id: string) => {
    const res = await fetch(`/api/superagent/config/provider/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: getAuthHeader()
    });
    if (res.ok) fetchConfig();
  };

  const handleSetActiveProvider = async (providerId: string) => {
    const res = await fetch('/api/superagent/config/active-provider', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
      body: JSON.stringify({ providerId })
    });
    if (res.ok) {
      setActiveProviderId(providerId);
      setMessages(prev => [...prev, { role: 'system', text: 'Active provider changed. Restarting bridge...' }]);
      setConnectTrigger(prev => prev + 1);
    }
  };

  const handleSaveCustomPreset = async (mode: 'single' | 'multi', preset: any) => {
    const res = await fetch('/api/superagent/config/preset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
      body: JSON.stringify({ mode, preset })
    });
    if (res.ok) {
      await fetchConfig();
    } else {
      const err = await res.json().catch(() => ({ error: 'Failed to save preset' }));
      throw new Error(err.error || 'Failed to save preset');
    }
  };

  const handleDeleteCustomPreset = async (mode: 'single' | 'multi', presetId: string) => {
    const res = await fetch(`/api/superagent/config/preset/${mode}/${encodeURIComponent(presetId)}`, {
      method: 'DELETE',
      headers: getAuthHeader()
    });
    if (res.ok) {
      await fetchConfig();
    } else {
      const err = await res.json().catch(() => ({ error: 'Failed to delete preset' }));
      throw new Error(err.error || 'Failed to delete preset');
    }
  };

  const handleOpenSettingsModal = (tab: 'login' | 'presets' | 'execution' | 'mcp' | 'skills' | 'memory' | 'chains' = 'login') => {
    fetchConfig();
    setSettingsModalTab(tab);
    setShowSettingsModal(true);
  };

  const handlePresetChange = async (presetIdOrMode: string, maybePresetId?: string) => {
    const mode = (maybePresetId ? presetIdOrMode : agentMode) as 'single' | 'multi';
    const presetId = maybePresetId || presetIdOrMode;
    try {
      const response = await fetch('/api/superagent/config/active-preset', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify({ mode, presetId })
      });
      if (response.ok) {
        const data = await response.json();
        if (data.activePresetId) {
          setActivePresetId(data.activePresetId);
        } else {
          setActivePresetId(prev => ({ ...prev, [mode]: presetId }));
        }
        await fetchConfig();
        const match = (presets[mode] || []).find(p => p.id?.toLowerCase() === presetId.toLowerCase() || p.name?.toLowerCase() === presetId.toLowerCase());
        const name = match ? match.name : presetId;
        setMessages(prev => [...prev, { role: 'system', text: `Model preset changed to "${name}" (${mode.toUpperCase()} mode). Restarting bridge...` }]);
        setConnectTrigger(prev => prev + 1);
      }
    } catch (e) {
      console.error('Failed to change preset:', e);
    }
  };

  const getMainModelLabel = (preset: ModelPreset | undefined) => getModelLabelUtil(preset, agentMode);

  const handleAcpModelChange = (modelId: string) => {
    setAcpModel(modelId);
    localStorage.setItem(`tline_acp_model_${acpEngine}`, modelId);
    const engineMeta = registeredEngines.find(e => e.id === acpEngine) || FALLBACK_ACP_ENGINES.find(e => e.id === acpEngine);
    const modelMeta = engineMeta?.models?.find((m: any) => m.id === modelId);
    const modelName = modelMeta?.name || modelId;

    if (ws && ws.readyState === WebSocket.OPEN && acpEngine !== 'superagent') {
      try {
        ws.send(JSON.stringify({
          action: 'acp_switch_model',
          type: 'acp_switch_model',
          engine: acpEngine,
          modelId,
        }));
      } catch {}
    }

    setMessages(prev => [
      ...prev,
      {
        role: 'system',
        text: `Switched model for ${engineMeta?.name || acpEngine} to ${modelName}.`,
      },
    ]);
  };

  const handleAcpEngineSelect = async (engineId: string) => {
    setAcpEngine(engineId);
    localStorage.setItem('tline_acp_engine', engineId);

    const engineMeta = registeredEngines.find(e => e.id === engineId) || FALLBACK_ACP_ENGINES.find(e => e.id === engineId);
    const savedModel = localStorage.getItem(`tline_acp_model_${engineId}`) || engineMeta?.defaultModel || engineMeta?.models?.[0]?.id || '';
    setAcpModel(savedModel);

    const modePresets = presets[agentMode] || [];
    let targetPresetId: string | undefined;

    if (engineId === 'superagent') {
      targetPresetId = lastSuperagentPresetRef.current || 'openrouter';
      const exists = modePresets.some(p =>
        p.id?.toLowerCase() === targetPresetId?.toLowerCase() ||
        p.name?.toLowerCase() === targetPresetId?.toLowerCase()
      );
      if (!exists && modePresets.length > 0) {
        targetPresetId = modePresets[0].id || modePresets[0].name;
      }
      if (targetPresetId && targetPresetId.toLowerCase() !== (activePresetId[agentMode] || '').toLowerCase()) {
        await handlePresetChange(targetPresetId);
      }
    } else {
      const current = activePresetId[agentMode];
      if (current && !current.toLowerCase().includes(engineId)) {
        lastSuperagentPresetRef.current = current;
      }
    }

    const label = engineMeta ? engineMeta.name : engineId;
    const modelInfo = engineMeta?.models?.find((m: any) => m.id === savedModel);
    const modelNameStr = modelInfo ? ` (${modelInfo.name})` : '';
    setMessages(prev => [
      ...prev,
      {
        role: 'system',
        text: `Switched execution core to ${label}${modelNameStr}. Conversation thread and context are preserved.`,
      },
    ]);
  };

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
  const [attachments, setAttachments] = useState<Array<{
    id: string;
    file: File;
    type: 'image' | 'document';
    previewUrl?: string;
  }>>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const files = Array.from(e.target.files);
    const newAttachments = files.map(file => {
      const isImage = file.type.startsWith('image/');
      return {
        id: Math.random().toString(36).substring(7),
        file,
        type: isImage ? ('image' as const) : ('document' as const),
        previewUrl: isImage ? URL.createObjectURL(file) : undefined
      };
    });
    setAttachments(prev => [...prev, ...newAttachments]);
    e.target.value = '';
  };

  const removeAttachment = (id: string) => {
    setAttachments(prev => {
      const target = prev.find(att => att.id === id);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter(att => att.id !== id);
    });
  };

  // Close suggestions when clicking outside
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (consoleContainerRef.current && !consoleContainerRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, []);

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
  const pendingSendRef = useRef<{
    sessionId: string;
    payload: any;
    displayText: string;
    skipHistory?: boolean;
  } | null>(null);

  useEffect(() => {
    if (activeSessionId !== prevSessionIdRef.current) {
      prevSessionIdRef.current = activeSessionId;
      isSessionSwitchRef.current = true;
      isUserScrolledUpRef.current = false;
      setShowScrollBottomBtn(false);
    }
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  useEffect(() => {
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
    const wsUrl = `${protocol}//${host}/api/superagent?workspace=${encodeURIComponent(workspace)}&agentMode=${encodeURIComponent(agentMode)}&customArgs=${encodeURIComponent(customArgs)}&sessionId=${encodeURIComponent(activeSessionId)}`;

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
        if (payload?.type === 'permission_decision_ack') {
          if (payload.sessionId !== activeSessionIdRef.current ||
              payload.permissionId !== approvalInFlight.current) return;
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
          return;
        }
        if (payload?.type === 'core_reconnect_state') {
          const notice = parseCoreReconnectNotice(payload, activeSessionIdRef.current);
          if (notice) setCoreReconnectNotice(notice.phase === 'connected' ? null : notice);
          return;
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
            } else {
              sessionReadyRef.current = false;
            }
          }
          return;
        }

        if (payload?.sessionId && payload.sessionId !== activeSessionIdRef.current) return;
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
            return;
          }
        }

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

  async function handleSend(customPrompt?: string, options?: { preserveDraft?: boolean; skipHistory?: boolean }) {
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
      const match = slashCommands.find(c => c.command.toLowerCase() === cmdName.toLowerCase());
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
    }
  };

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
  const slashCommands = [
    ...getSlashCommands({
      ws,
      workspace,
      agentMode,
      customArgs,
      setMessages,
      setAgentMode: selectAgentMode,
      setCustomArgs,
      setWorkspace,
      setConnectTrigger,
      handleSend,
      handleAbort,
      onOpenStudio,
      onSelectModel: handleAcpModelChange,
      acpEngine,
      acpModel,
      acpEngines: registeredEngines,
      notifyUnsupported: command => {
        setMessages(prev => [...prev, {
          role: 'system',
          text: `${command} is not available as a native T-Line desktop command. Use SuperAgent CLI; no command has been executed.`
        }]);
      }
    }),
    ...getCliOnlySuggestions(command => {
      setMessages(prev => [...prev, {
        role: 'system',
        text: `${command} is currently CLI-only. Open SuperAgent CLI in a terminal; T-Line has no desktop execution adapter for it yet.`
      }]);
    }),
    {
      command: '/brain',
      argsHelp: '[subcommand]',
      description: 'Open Brain Explorer. Nested /brain actions are CLI-only.',
      action: (args?: string) => {
        if (!args) setShowBrainExplorer(true);
        else setMessages(prev => [...prev, {role:'system',text:'Nested /brain commands require SuperAgent CLI. Open Brain Explorer for native desktop task and artifact controls.'}]);
      },
    },
    {
      command: '/scratch',
      argsHelp: '[subcommand]',
      description: 'Brain Explorer alias. Nested /scratch actions are CLI-only.',
      action: (args?: string) => {
        if (!args) setShowBrainExplorer(true);
        else setMessages(prev => [...prev, {role:'system',text:'Nested /scratch commands require SuperAgent CLI. Open Brain Explorer for native desktop controls.'}]);
      },
    },
    {
      command: '/parity',
      description: 'Inspect live SuperAgent runtime capabilities (read-only)',
      action: () => { void handleSend('/parity'); },
    },
    {
      command: '/daemon',
      argsHelp: '[status]',
      description: 'Read live SuperAgent daemon status',
      action: (args?: string) => { void handleSend('/daemon ' + (args || 'status')); },
    },
    {
      command: '/gateway',
      argsHelp: '[status]',
      description: 'Read live SuperAgent gateway status',
      action: (args?: string) => { void handleSend('/gateway ' + (args || 'status')); },
    },
    ...([
      { command: '/mcp', argsHelp: '[list|status]',
        description: 'Inspect configured MCP server connectivity (read-only)', example: '/mcp list' },
      { command: '/tools', argsHelp: '[list]',
        description: 'List current SuperAgent tool names (read-only)', example: '/tools list' },
      { command: '/selfdev', argsHelp: '[status]',
        description: 'Inspect workspace selfdev metrics (read-only)', example: '/selfdev status' },
      { command: '/muse', argsHelp: '[status]',
        description: 'Inspect workspace Muse task status (read-only)', example: '/muse status' },
    ]).map(item => ({
      command: item.command, argsHelp: item.argsHelp, description: item.description,
      action: () => { void handleSend(item.example); },
    })),
    {
      command: '/tasks', argsHelp: '[status]',
      description: 'Read workspace CLI / daemon / Muse task statuses (read-only)',
      action: (args?: string) => { void handleSend('/tasks ' + (args || 'status')); },
    },
    // Dynamically inject installed skills as /skill-* commands
    ...installedSkills.map(skill => {
      const slug = skill.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
      return {
        command: `/skill-${slug}`,
        description: skill.description || `Run ${skill.name} skill`,
        action: () => { handleSend(`/skill-${slug}`); }
      };
    })
  ];

  // Monitor input to show/hide suggestions (supports sub-commands & skills)
  useEffect(() => {
    if (input.startsWith('/')) {
      const trimmed = input.slice(1);
      const spaceIndex = trimmed.indexOf(' ');

      if (spaceIndex === -1) {
        // Top-level command matching
        const query = trimmed.toLowerCase();
        const filtered = slashCommands.filter(c => c.command.slice(1).toLowerCase().startsWith(query));
        setSuggestions(filtered);
        setShowSuggestions(filtered.length > 0);
        setSuggestionIndex(0);
      } else {
        // Sub-command matching (e.g. /workspace ..., /mode ..., /hallmark ...)
        const parentCmd = '/' + trimmed.slice(0, spaceIndex).toLowerCase();
        const argQuery = trimmed.slice(spaceIndex + 1).toLowerCase();

        const subCmds = getSubCommands(parentCmd, { workspace, agentMode }).filter(sc =>
          sc.command.toLowerCase().includes(argQuery) || (sc.argsHelp && sc.argsHelp.toLowerCase().includes(argQuery))
        );

        setSuggestions(subCmds);
        setShowSuggestions(subCmds.length > 0);
        setSuggestionIndex(0);
      }
    } else {
      setShowSuggestions(false);
      setSuggestions([]);
    }
  }, [input, workspace, agentMode]);

  const adjustHeight = () => {
    const textarea = textareaRef.current;
    if (textarea) {
      if (!input || input.trim() === '') {
        textarea.style.height = '36px';
        return;
      }
      textarea.style.height = '36px';
      const scrollH = textarea.scrollHeight;
      textarea.style.height = `${Math.min(scrollH, 220)}px`;
    }
  };

  useEffect(() => {
    adjustHeight();
  }, [input]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (showSuggestions && suggestions.length > 0) {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSuggestionIndex(prev => (prev - 1 + suggestions.length) % suggestions.length);
        return;
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSuggestionIndex(prev => (prev + 1) % suggestions.length);
        return;
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        handleSelectSuggestion(suggestions[suggestionIndex]);
        return;
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setShowSuggestions(false);
        return;
      }
    }

    if (e.key === 'Enter') {
      if (!e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    } else if (e.key === 'ArrowUp') {
      const selectionStart = e.currentTarget.selectionStart;
      if (selectionStart === 0 && history.length > 0) {
        e.preventDefault();
        const nextIndex = historyIndex + 1;
        if (nextIndex < history.length) {
          setHistoryIndex(nextIndex);
          setInput(history[nextIndex]);
        }
      }
    } else if (e.key === 'ArrowDown') {
      const selectionEnd = e.currentTarget.selectionEnd;
      if (selectionEnd === e.currentTarget.value.length) {
        e.preventDefault();
        const nextIndex = historyIndex - 1;
        if (nextIndex >= 0) {
          setHistoryIndex(nextIndex);
          setInput(history[nextIndex]);
        } else {
          setHistoryIndex(-1);
          setInput('');
        }
      }
    } else if (e.key === 'Escape') {
      setInput('');
      setHistoryIndex(-1);
    }
  };

  const handleSelectSuggestion = (s: SlashCommand) => {
    if (s.argsHelp && !s.command.includes(' ')) {
      setInput(s.command + ' ');
    } else {
      setInput(s.command);
      if (s.action) {
        const args = s.command.includes(' ') ? s.command.split(' ').slice(1).join(' ') : '';
        s.action(args);
      } else {
        const immediateCommands = ['/help', '/status', '/abort', '/clear', '/reset', '/explain', '/test', '/goal', '/browser', '/grill-me', '/teamwork-preview', '/learn'];
        if (immediateCommands.includes(s.command)) {
          handleSend(s.command);
        }
      }
    }
    setShowSuggestions(false);
  };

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
    const timer = window.setInterval(() => { if (!document.hidden) void reconcile(); }, 5000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [pendingPermission?.permissionId, workspace, activeSessionId]);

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
    <div className="calm-chat-workspace flex flex-col h-full w-full bg-[var(--bg-main)] text-[var(--text-main)] overflow-hidden font-sans">
      <div className="calm-chat-toolbar flex flex-wrap items-center justify-between px-4 py-2 bg-[var(--bg-sidebar)] border-b border-[var(--border-color)] min-h-[48px] w-full gap-3 select-none">
        {/* Left Column: History Toggle & Active Workspace Pill */}
        <div className="flex items-center gap-2 min-w-0">
          <button
            onClick={() => setShowHistorySidebar(!showHistorySidebar)}
            className={`p-2 rounded-lg border border-transparent transition flex items-center justify-center cursor-pointer ${
              showHistorySidebar 
                ? 'bg-[var(--color-primary-glow)] text-[var(--color-primary)]' 
                : 'bg-[var(--bg-card)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
            title="Toggle Chat History Sidebar"
          >
            <History className="w-3.5 h-3.5" />
          </button>
          {workspace && (
            <span className="text-[11px] py-1 text-[var(--color-primary)] font-mono flex items-center gap-1.5 max-w-[160px] sm:max-w-[220px] truncate">
              <Folder className="w-3 h-3 text-[var(--color-primary)] flex-shrink-0" />
              <span className="truncate">{workspace.split(/[/\\]/).pop()}</span>
            </span>
          )}
          <AcpEngineSelector
            currentEngineId={acpEngine}
            onEngineSelect={handleAcpEngineSelect}
            currentModelId={acpModel}
            onModelSelect={handleAcpModelChange}
          />
        </div>

        {/* Desktop identity: chat first, task delegation second. */}
        <div className="hidden md:flex flex-col items-center justify-center leading-tight">
          <span className="flex items-center gap-1.5 text-xs font-semibold tracking-tight text-[var(--text-main)]">
            <Sparkles size={13} className="text-[var(--color-primary)]" aria-hidden="true"/>
            T-Line Assistant
          </span>
          <span className="text-[10px] text-[var(--text-muted)]">Chat · Delegate · Review</span>
        </div>

        {/* Right Column: Monitor & Settings Actions */}
        <div className="flex justify-end gap-2 items-center relative">
          <button
            type="button"
            onClick={() => setShowBrainExplorer(open => !open)}
            title="Toggle Brain Explorer"
            aria-label="Toggle Brain Explorer"
            aria-expanded={showBrainExplorer}
            className={`p-2 rounded-lg border transition flex items-center justify-center cursor-pointer ${showBrainExplorer ? 'bg-[var(--color-primary-glow)] border-[var(--color-primary)] text-[var(--color-primary)]' : 'bg-[var(--bg-card)] border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)]'}`}
          >
            <Brain size={16} />
          </button>
          <button
            onClick={() => setShowOrchestrationModal(true)}
            className="p-2 rounded-lg border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-300 hover:text-indigo-200 transition flex items-center justify-center cursor-pointer shadow-xs"
            title="Multi-Agent Orchestration Engine (M1–M6 Live)"
          >
            <Network className="w-4 h-4 text-indigo-400" />
          </button>

          <button
            onClick={() => {
              if (showSidebar && rightSidebarTab === 'activity') {
                setShowSidebar(false);
              } else {
                setShowSidebar(true);
                handleSelectRightSidebarTab('activity');
              }
            }}
            className={`p-2 rounded-lg border transition flex items-center justify-center cursor-pointer relative ${
              showSidebar && rightSidebarTab === 'activity'
                ? 'bg-[var(--color-primary-glow)] border-[var(--color-primary)] text-[var(--color-primary)]' 
                : 'bg-[var(--bg-card)] border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)] hover:border-[var(--border-color)]'
            }`}
            title="Toggle Activity Center (Right Sidebar)"
          >
            <Activity className={`w-4 h-4 ${showSidebar && rightSidebarTab === 'activity' ? 'text-[var(--color-primary)]' : ''}`} />
            {pendingPermission && (
              <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-[var(--bg-main)] animate-pulse" />
            )}
          </button>

          <button
            onClick={() => setShowSettingsMenu(!showSettingsMenu)}
            className={`p-2 rounded-lg border transition flex items-center justify-center cursor-pointer ${
              showSettingsMenu 
                ? 'bg-[var(--color-primary-glow)] border-[var(--color-primary)] text-[var(--color-primary)] ' 
                : 'bg-[var(--bg-card)] border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)] hover:border-[var(--border-color)]'
            }`}
            title="SuperAgent Menu"
          >
            <MoreVertical className="w-4 h-4" />
          </button>

          <SuperAgentSettingsMenu
            isOpen={showSettingsMenu}
            onClose={() => setShowSettingsMenu(false)}
            workspaces={workspaces}
            workspace={workspace}
            setWorkspace={setWorkspace}
            agentMode={agentMode}
            setAgentMode={selectAgentMode}
            customArgs={customArgs}
            setCustomArgs={setCustomArgs}
            setConnectTrigger={setConnectTrigger}
            showSidebar={showSidebar}
            setShowSidebar={setShowSidebar}
            onClearConsole={() => setMessages([{ role: 'system', text: 'Console output cleared.' }])}
            onOpenSettingsModal={handleOpenSettingsModal}
          />
        </div>
      </div>

      <CoreReconnectBanner
        notice={coreReconnectNotice?.sessionId === activeSessionId ? coreReconnectNotice : null}
        canSend={ws?.readyState === WebSocket.OPEN}
        onCheck={() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'core_health_probe', sessionId: activeSessionId }));
          } else {
            setConnectTrigger(n => n + 1);
          }
        }}
        onResume={() => ws?.send(JSON.stringify({
          type: 'resume_session', sessionId: activeSessionId, approved: true,
        }))}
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
          {showHistorySidebar && (
            <div style={{ width: `${historyWidth}px` }} className="superagent-history-panel h-full shrink-0 relative min-w-[160px] max-w-[500px]">
              <SuperAgentHistorySidebar
                sessions={sessions}
                activeSessionId={activeSessionId}
                pinnedSessionIds={pinnedSessionIds}
                onTogglePinSession={handleTogglePinSession}
                onSelectSession={handleSelectSessionWrapped}
                onNewChat={handleNewChatWrapped}
                onDeleteSession={handleDeleteSession}
                onRenameSession={handleRenameSession}
                hasMoreSessions={hasMoreSessions}
                loadingMoreSessions={loadingMoreSessions}
                onLoadMoreSessions={loadMoreSessions}
                isProcessing={loading}
              />
            </div>
          )}

          {/* Left Resizer Drag Handle (Subtle Gutter) */}
          {showHistorySidebar && (
            <div
              onMouseDown={startResizingLeft}
              className="w-[4px] -ml-[2px] bg-transparent hover:bg-[var(--color-primary)]/50 active:bg-[var(--color-primary)] cursor-col-resize select-none transition-colors duration-150 h-full shrink-0 z-20"
              title="Drag to resize History panel"
            />
          )}

          <div className="flex-1 flex flex-col h-full overflow-hidden w-full min-w-0 relative">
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

          {/* Active Tasks Widget — pinned above input, outside scroll area */}
          <ActiveTasksBar
            subagents={timelineSubagents}
            procs={procList}
            checklistTasks={checklistTasks}
            onSelectSubAgent={(sa) => setSelectedSubagent(sa)}
            onSelectProc={handleSelectProc}
          />

            <SuperAgentInputContainer
              input={input}
              setInput={setInput}
              handleKeyDown={handleKeyDown}
              handleSend={handleSend}
              handleAbort={handleAbort}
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
            <div
              onMouseDown={startResizingRight}
              className="w-[4px] -ml-[2px] bg-transparent hover:bg-[var(--color-primary)]/50 active:bg-[var(--color-primary)] cursor-col-resize select-none transition-colors duration-150 h-full shrink-0 z-20"
              title="Drag to resize Right Panel"
            />
          )}

          {/* Right Resizable Live Activity & Monitor Sidebar */}
          {showSidebar && (
            <div style={{ width: `${monitorWidth}px` }} className="superagent-monitor-panel h-full shrink-0 relative min-w-[280px] max-w-[750px] flex flex-col bg-[#090a0f] border-l border-[rgba(255,255,255,0.08)] overflow-hidden font-sans">
              {/* Tab Selector Header */}
              <div className="flex items-center justify-between px-3 py-2 border-b border-[rgba(255,255,255,0.08)] bg-[#0c0e14] shrink-0 gap-2">
                <div className="flex items-center gap-1 bg-[#090a0f] p-0.5 rounded-md border border-[rgba(255,255,255,0.08)] text-xs">
                  <button
                    type="button"
                    onClick={() => handleSelectRightSidebarTab('activity')}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded transition text-xs font-medium cursor-pointer ${
                      rightSidebarTab === 'activity'
                        ? 'bg-[#1a1d28] text-[#f8fafc] shadow-xs'
                        : 'text-[#94a3b8] hover:text-[#f8fafc]'
                    }`}
                  >
                    <Activity size={13} />
                    <span>Activity</span>
                    {pendingPermission && (
                      <>
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                        <span className="sr-only">Approval waiting</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectRightSidebarTab('monitor')}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded transition text-xs font-medium cursor-pointer ${
                      rightSidebarTab === 'monitor'
                        ? 'bg-[#1a1d28] text-[#f8fafc] shadow-xs'
                        : 'text-[#94a3b8] hover:text-[#f8fafc]'
                    }`}
                  >
                    <Cpu size={13} />
                    <span>Monitor</span>
                    {(subagentList.length > 0 || procList.length > 0) && (
                      <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-sky-500/10 text-sky-400 font-mono">
                        {subagentList.length + procList.length}
                      </span>
                    )}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSidebar(false)}
                  className="p-1 rounded text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#1a1d28] transition cursor-pointer"
                  title="Close Sidebar"
                >
                  <X size={14} />
                </button>
              </div>

              {/* Panel Content */}
              <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
                {rightSidebarTab === 'activity' ? (
                  <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                    <div className="flex-1 min-h-0 overflow-hidden">
                      <AssistantActivityCenter
                        key={'activity::' + workspace + '::' + activeSessionId}
                        workspace={workspace} sessionId={activeSessionId}
                        messages={messages} subagents={timelineSubagents}
                        pendingPermission={pendingPermission} onPermissionDecision={handlePermissionDecision}
                        approvalSubmitting={approvalDispatch !== 'idle'} approvalFeedback={approvalFeedback}
                        connected={Boolean(ws && ws.readyState === WebSocket.OPEN)} approvalJump={approvalJump}
                        handoff={delegateHandoff?.workspace === workspace && delegateHandoff?.sessionId === activeSessionId
                          ? delegateHandoff : null}
                        onDraftCreated={submitted => setInput(previous =>
                          previous.trim() === submitted ? '' : previous)}
                        defaultOpen={true}
                        sidebarMode={true}
                      />
                    </div>
                    {/* Retained CLI / daemon / Muse task monitor placed cleanly under activity */}
                    <div className="shrink-0 border-t border-[var(--border-color)]">
                      <SuperAgentTaskMonitor
                        key={workspace + '::' + activeSessionId}
                        workspace={workspace} sessionId={activeSessionId}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="flex-1 min-h-0 overflow-y-auto">
                    <SuperAgentSidebar
                      workspacePath={workspace}
                      getAuthHeader={getAuthHeader}
                      subagents={subagentList}
                      procs={procList}
                      recentChanges={recentChangeList}
                      bgTasks={bgTaskList}
                      browserInstances={browserInstanceList}
                      onSelectSubAgent={(sa) => setSelectedSubagent(sa)}
                      onSelectProc={handleSelectProc}
                      onKillBgTask={async (taskId) => {
                        try {
                          await fetch(`/api/superagent/background-tasks/${encodeURIComponent(taskId)}`, {
                            method: 'DELETE',
                            headers: getAuthHeader()
                          });
                          fetchMonitorData();
                        } catch (e) {}
                      }}
                      onRefreshData={fetchMonitorData}
                      isLoadingData={isLoadingMonitor}
                      onOpenFile={onOpenFile}
                      onOpenDiffTab={onOpenDiffTab}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Drag Overlay to prevent mouse event loss */}
          {(isResizingLeft || isResizingRight) && (
            <div className="fixed inset-0 z-50 cursor-col-resize select-none bg-transparent" />
          )}
        </div>

      {/* Subagent / Process Live Terminal Output Modal */}
      {selectedSubagent && (
        <SubAgentTerminalModal
          subagent={
            subagentList.find(sa => sa.id === selectedSubagent.id) ||
            (() => {
              const foundProc = procList.find(p => (p.id && p.id === selectedSubagent.id) || `proc-${p.pid}` === selectedSubagent.id);
              if (foundProc) {
                return {
                  id: foundProc.id || `proc-${foundProc.pid}`,
                  typeName: 'Process',
                  role: `Process #${foundProc.pid} — ${foundProc.name || foundProc.commandLine || 'Command'}`,
                  status: foundProc.hasExited ? 'COMPLETED' : (foundProc.status === 'running' ? 'RUNNING' : foundProc.status),
                  prompt: foundProc.commandLine || foundProc.name,
                  logs: foundProc.logs || [],
                } as SubAgentItem;
              }
              return selectedSubagent;
            })()
          }
          onClose={() => setSelectedSubagent(null)}
        />
      )}

      {/* SuperAgent Unified Settings Modal */}
      <SuperAgentSettingsModal
        isOpen={showSettingsModal} onClose={() => setShowSettingsModal(false)}
        workspaces={workspaces} workspace={workspace} setWorkspace={setWorkspace}
        agentMode={agentMode} setAgentMode={selectAgentMode}
        customArgs={customArgs} setCustomArgs={setCustomArgs}
        setConnectTrigger={setConnectTrigger}
        showSidebar={showSidebar} setShowSidebar={setShowSidebar}
        onRefreshMonitor={fetchMonitorData} isLoadingMonitor={isLoadingMonitor}
        onClearConsole={() => setMessages([{ role: 'system', text: 'Console output cleared.' }])}
        providers={providers} activeProviderId={activeProviderId}
        onSaveProvider={handleSaveProvider} onDeleteProvider={handleDeleteProvider}
        onSetActiveProvider={handleSetActiveProvider}
        presets={presets} activePresetId={activePresetId}
        onSelectPreset={handlePresetChange} onSaveCustomPreset={handleSaveCustomPreset}
        onDeleteCustomPreset={handleDeleteCustomPreset} getAuthHeader={getAuthHeader}
        defaultTab={settingsModalTab}
      />

      {/* Multi-Agent Orchestration Engine Dashboard Modal (M6) */}
      {showOrchestrationModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md p-4 sm:p-8 animate-fade-in">
          <div className="bg-[var(--r-ui-color-surface)] border border-[var(--r-ui-color-border-standard)] rounded-2xl w-full max-w-6xl h-[90vh] shadow-[var(--r-ui-shadow-lg)] overflow-hidden flex flex-col">
            <CliBridgeOrchestrationDashboard
              workspacePath={workspace}
              onClose={() => setShowOrchestrationModal(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
