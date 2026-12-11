import type { AgentChatMode } from '../agentModeSession';
import { useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { FALLBACK_ACP_ENGINES } from '../AcpEngineSelector';
import { getAuthHeader, getMainModelLabel as getModelLabelUtil } from '../SuperAgentConsoleUtils';
import type { ProviderProfile } from '../SuperAgentLoginManager';
import type { SuperAgentMessage } from '../useSuperAgentSessions';
import type { ModelPreset, SettingsTab } from './types';

export interface SuperAgentConfigDeps {
  sessionId?: string;
  agentMode: AgentChatMode;
  setMessages: Dispatch<SetStateAction<SuperAgentMessage[]>>;
  ws: WebSocket | null;
}

export interface SuperAgentConfig {
  acpEngine: string;
  acpModel: string;
  registeredEngines: any[];
  customArgs: string;
  setCustomArgs: Dispatch<SetStateAction<string>>;
  connectTrigger: number;
  setConnectTrigger: Dispatch<SetStateAction<number>>;
  presets: { single: ModelPreset[] };
  activePresetId: { single: string };
  providers: ProviderProfile[];
  activeProviderId: string;
  showSettingsModal: boolean;
  setShowSettingsModal: Dispatch<SetStateAction<boolean>>;
  settingsModalTab: SettingsTab;
  handleSaveProvider: (provider: ProviderProfile) => Promise<void>;
  handleDeleteProvider: (id: string) => Promise<void>;
  handleSetActiveProvider: (providerId: string) => Promise<void>;
  handleSaveCustomPreset: (mode: AgentChatMode, preset: any) => Promise<void>;
  handleDeleteCustomPreset: (mode: AgentChatMode, presetId: string) => Promise<void>;
  handleOpenSettingsModal: (tab?: SettingsTab) => void;
  handlePresetChange: (presetIdOrMode: string, maybePresetId?: string) => Promise<void>;
  getMainModelLabel: (preset: ModelPreset | undefined) => string;
  handleAcpModelChange: (modelId: string) => void;
  handleAcpEngineSelect: (engineId: string) => Promise<void>;
}

export function useSuperAgentConfig({
  agentMode,
  setMessages,
  ws,
  sessionId,
}: SuperAgentConfigDeps): SuperAgentConfig {
  const withSession = (path: string) => sessionId ? path + (path.includes('?') ? '&' : '?') + 'sessionId=' + encodeURIComponent(sessionId) : path;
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
  const [customArgs, setCustomArgs] = useState('');
  const [connectTrigger, setConnectTrigger] = useState(0);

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

  const [presets, setPresets] = useState<{ single: ModelPreset[] }>({ single: [] });
  const [activePresetId, setActivePresetId] = useState<{ single: string }>({ single: '' });
  const [providers, setProviders] = useState<ProviderProfile[]>([]);
  const [activeProviderId, setActiveProviderId] = useState<string>('');
  const [showSettingsModal, setShowSettingsModal] = useState<boolean>(false);
  const [settingsModalTab, setSettingsModalTab] = useState<SettingsTab>('login');

  const fetchConfig = async () => {
    try {
      const response = await fetch(withSession('/api/superagent/config'), {
        headers: getAuthHeader()
      });
      if (response.ok) {
        const data = await response.json();
        setPresets(data.presets || { single: [] });
        setActivePresetId(data.activePresetId || { single: '' });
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
    const res = await fetch(withSession('/api/superagent/config/provider'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
      body: JSON.stringify({ provider })
    });
    if (res.ok) fetchConfig();
  };

  const handleDeleteProvider = async (id: string) => {
    const res = await fetch(withSession(`/api/superagent/config/provider/${encodeURIComponent(id)}`), {
      method: 'DELETE',
      headers: getAuthHeader()
    });
    if (res.ok) fetchConfig();
  };

  const handleSetActiveProvider = async (providerId: string) => {
    const res = await fetch(withSession('/api/superagent/config/active-provider'), {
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

  const handleSaveCustomPreset = async (mode: AgentChatMode, preset: any) => {
    const res = await fetch(withSession('/api/superagent/config/preset'), {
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

  const handleDeleteCustomPreset = async (mode: AgentChatMode, presetId: string) => {
    const res = await fetch(withSession(`/api/superagent/config/preset/${mode}/${encodeURIComponent(presetId)}`), {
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

  const handleOpenSettingsModal = (tab: SettingsTab = 'login') => {
    fetchConfig();
    setSettingsModalTab(tab);
    setShowSettingsModal(true);
  };

  const handlePresetChange = async (presetIdOrMode: string, maybePresetId?: string) => {
    const mode = (maybePresetId ? presetIdOrMode : agentMode) as AgentChatMode;
    const presetId = maybePresetId || presetIdOrMode;
    try {
      const response = await fetch(withSession('/api/superagent/config/active-preset'), {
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

  const getMainModelLabel = (preset: ModelPreset | undefined) => getModelLabelUtil(preset);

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

  return {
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
  };
}
