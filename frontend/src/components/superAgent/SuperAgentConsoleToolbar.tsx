import React, { useState } from 'react';
import { History, Folder, Sparkles, Activity, MoreVertical, Brain, Network } from 'lucide-react';
import { WorkspaceInfo } from '../../hooks/useTerminals';
import { AcpEngineSelector } from '../AcpEngineSelector';
import { SuperAgentSettingsMenu } from '../SuperAgentSettingsMenu';
import { PendingPermission } from '../SuperAgentInteractiveCards';
import type { SuperAgentMessage } from '../useSuperAgentSessions';
import type { SettingsTab } from './types';

export interface SuperAgentConsoleToolbarProps {
  showHistorySidebar: boolean;
  setShowHistorySidebar: React.Dispatch<React.SetStateAction<boolean>>;
  workspace: string;
  acpEngine: string;
  acpModel: string;
  handleAcpEngineSelect: (engineId: string) => void | Promise<void>;
  handleAcpModelChange: (modelId: string) => void;
  showBrainExplorer: boolean;
  setShowBrainExplorer: React.Dispatch<React.SetStateAction<boolean>>;
  setShowOrchestrationModal: React.Dispatch<React.SetStateAction<boolean>>;
  showSidebar: boolean;
  setShowSidebar: React.Dispatch<React.SetStateAction<boolean>>;
  rightSidebarTab: 'activity' | 'monitor';
  handleSelectRightSidebarTab: (tab: 'activity' | 'monitor') => void;
  pendingPermission: PendingPermission | null;
  workspaces?: WorkspaceInfo[];
  setWorkspace: (workspace: string) => void;
  agentMode: 'single' | 'multi';
  selectAgentMode: React.Dispatch<React.SetStateAction<'single' | 'multi'>>;
  customArgs: string;
  setCustomArgs: (args: string) => void;
  setConnectTrigger: React.Dispatch<React.SetStateAction<number>>;
  setMessages: React.Dispatch<React.SetStateAction<SuperAgentMessage[]>>;
  handleOpenSettingsModal: (tab?: SettingsTab) => void;
}

export function SuperAgentConsoleToolbar({
  showHistorySidebar,
  setShowHistorySidebar,
  workspace,
  acpEngine,
  acpModel,
  handleAcpEngineSelect,
  handleAcpModelChange,
  showBrainExplorer,
  setShowBrainExplorer,
  setShowOrchestrationModal,
  showSidebar,
  setShowSidebar,
  rightSidebarTab,
  handleSelectRightSidebarTab,
  pendingPermission,
  workspaces = [],
  setWorkspace,
  agentMode,
  selectAgentMode,
  customArgs,
  setCustomArgs,
  setConnectTrigger,
  setMessages,
  handleOpenSettingsModal,
}: SuperAgentConsoleToolbarProps) {
  const [showSettingsMenu, setShowSettingsMenu] = useState<boolean>(false);

  return (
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
  );
}
