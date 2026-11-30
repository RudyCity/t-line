import React from 'react';
import { SubAgentTerminalModal } from '../SubAgentTerminalModal';
import { SuperAgentSettingsModal } from '../SuperAgentSettingsModal';
import { CliBridgeOrchestrationDashboard } from '../CliBridgeOrchestrationDashboard';
import { getAuthHeader } from '../SuperAgentConsoleUtils';
import { WorkspaceInfo } from '../../hooks/useTerminals';
import type { SubAgentItem } from '../SubAgentTerminalModal';
import type { ProcessItem } from '../SuperAgentSidebar';
import type { ProviderProfile } from '../SuperAgentLoginManager';
import type { SuperAgentMessage } from '../useSuperAgentSessions';
import type { ModelPreset, SettingsTab } from './types';

export interface SuperAgentConsoleOverlaysProps {
  selectedSubagent: SubAgentItem | null;
  setSelectedSubagent: React.Dispatch<React.SetStateAction<SubAgentItem | null>>;
  subagentList: SubAgentItem[];
  procList: ProcessItem[];
  showSettingsModal: boolean;
  setShowSettingsModal: React.Dispatch<React.SetStateAction<boolean>>;
  workspaces?: WorkspaceInfo[];
  workspace: string;
  setWorkspace: (w: string) => void;
  agentMode: 'single' | 'multi';
  selectAgentMode: React.Dispatch<React.SetStateAction<'single' | 'multi'>>;
  customArgs: string;
  setCustomArgs: (args: string) => void;
  setConnectTrigger: React.Dispatch<React.SetStateAction<number>>;
  showSidebar: boolean;
  setShowSidebar: React.Dispatch<React.SetStateAction<boolean>>;
  fetchMonitorData: () => Promise<void>;
  isLoadingMonitor: boolean;
  setMessages: React.Dispatch<React.SetStateAction<SuperAgentMessage[]>>;
  providers: ProviderProfile[];
  activeProviderId: string;
  handleSaveProvider: (provider: ProviderProfile) => Promise<void>;
  handleDeleteProvider: (id: string) => Promise<void>;
  handleSetActiveProvider: (providerId: string) => Promise<void>;
  presets: { single: ModelPreset[]; multi: ModelPreset[] };
  activePresetId: { single: string; multi: string };
  handlePresetChange: (presetIdOrMode: string, maybePresetId?: string) => Promise<void>;
  handleSaveCustomPreset: (mode: 'single' | 'multi', preset: any) => Promise<void>;
  handleDeleteCustomPreset: (mode: 'single' | 'multi', presetId: string) => Promise<void>;
  settingsModalTab: SettingsTab;
  showOrchestrationModal: boolean;
  setShowOrchestrationModal: React.Dispatch<React.SetStateAction<boolean>>;
}

export function SuperAgentConsoleOverlays({
  selectedSubagent,
  setSelectedSubagent,
  subagentList,
  procList,
  showSettingsModal,
  setShowSettingsModal,
  workspaces = [],
  workspace,
  setWorkspace,
  agentMode,
  selectAgentMode,
  customArgs,
  setCustomArgs,
  setConnectTrigger,
  showSidebar,
  setShowSidebar,
  fetchMonitorData,
  isLoadingMonitor,
  setMessages,
  providers,
  activeProviderId,
  handleSaveProvider,
  handleDeleteProvider,
  handleSetActiveProvider,
  presets,
  activePresetId,
  handlePresetChange,
  handleSaveCustomPreset,
  handleDeleteCustomPreset,
  settingsModalTab,
  showOrchestrationModal,
  setShowOrchestrationModal,
}: SuperAgentConsoleOverlaysProps) {
  return (
    <>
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
    </>
  );
}
