import React, { useState } from 'react';
import { History, Folder, Activity, MoreVertical, Brain, Network } from 'lucide-react';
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
  customArgs,
  setCustomArgs,
  setConnectTrigger,
  setMessages,
  handleOpenSettingsModal,
}: SuperAgentConsoleToolbarProps) {
  const [showSettingsMenu, setShowSettingsMenu] = useState<boolean>(false);

  return (
      <div className="calm-chat-toolbar flex flex-wrap items-center justify-between px-2 py-1 bg-[var(--bg-sidebar)] border-b border-[var(--border-color)] min-h-[40px] w-full gap-2 ">
        {/* Left Column: History Toggle & Active Workspace Pill */}
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            onClick={() => setShowHistorySidebar(!showHistorySidebar)}
            className={`h-6 w-6 rounded-md transition flex items-center justify-center cursor-pointer ${
              showHistorySidebar 
                ? 'bg-[var(--color-primary-glow)] text-[var(--color-primary)]' 
                : 'bg-[var(--bg-card)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
            title="Toggle Chat History Sidebar"
          >
            <History className="w-3.5 h-3.5" />
          </button>
          {workspace && (
            <span className="text-[11px] py-0.5 text-[var(--color-primary)] font-mono flex items-center gap-1.5 max-w-[160px] sm:max-w-[220px] truncate">
              <Folder className="w-2.5 h-2.5 text-[var(--color-primary)] flex-shrink-0" />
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

        {/* Right Column: Monitor & Settings Actions */}
        <div className="flex justify-end gap-1.5 items-center relative">
          <button
            type="button"
            onClick={() => setShowBrainExplorer(open => !open)}
            title="Toggle Brain Explorer"
            aria-label="Toggle Brain Explorer"
            aria-expanded={showBrainExplorer}
            className={`h-6 w-6 rounded-md transition flex items-center justify-center cursor-pointer ${showBrainExplorer ? 'bg-[var(--color-primary-glow)] text-[var(--color-primary)]' : 'bg-[var(--bg-card)] text-[var(--text-muted)] hover:text-[var(--text-main)]'}`}
          >
            <Brain size={14} />
          </button>
          <button
            onClick={() => setShowOrchestrationModal(true)}
            className="h-6 w-6 rounded-md bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-300 hover:text-indigo-200 transition flex items-center justify-center cursor-pointer shadow-xs"
            title="CLI Bridge Orchestration Engine (M1–M6 Live)"
          >
            <Network className="w-3.5 h-3.5 text-indigo-400" />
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
            className={`h-6 w-6 rounded-md transition flex items-center justify-center cursor-pointer relative ${
              showSidebar && rightSidebarTab === 'activity'
                ? 'bg-[var(--color-primary-glow)] text-[var(--color-primary)]' 
                : 'bg-[var(--bg-card)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
            title="Toggle Activity Center (Right Sidebar)"
          >
            <Activity className={`w-3.5 h-3.5 ${showSidebar && rightSidebarTab === 'activity' ? 'text-[var(--color-primary)]' : ''}`} />
            {pendingPermission && (
              <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-amber-400 ring-2 ring-[var(--bg-main)] animate-pulse" />
            )}
          </button>

          <button
            onClick={() => setShowSettingsMenu(!showSettingsMenu)}
            className={`h-6 w-6 rounded-md transition flex items-center justify-center cursor-pointer ${
              showSettingsMenu 
                ? 'bg-[var(--color-primary-glow)] text-[var(--color-primary)] ' 
                : 'bg-[var(--bg-card)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
            title="SuperAgent Menu"
          >
            <MoreVertical className="w-3.5 h-3.5" />
          </button>

          <SuperAgentSettingsMenu
            isOpen={showSettingsMenu}
            onClose={() => setShowSettingsMenu(false)}
            workspaces={workspaces}
            workspace={workspace}
            setWorkspace={setWorkspace}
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
