import { STUDIO_DISPLAY_NAME } from "../services/studioBranding";
import React from 'react';
import { Bot, Clapperboard, FolderPlus, SquareTerminal } from 'lucide-react';
import { WorkspaceInfo } from '../hooks/useTerminals';

export interface EmptyDashboardProps {
  setShowWorkspaceModal: (val: boolean) => void;
  openTerminal: (name: string, path: string, shell?: string) => void;
  setPanelWorkspace: (ws: WorkspaceInfo | null) => void;
  panelWorkspace: WorkspaceInfo | null;
  workspaces: WorkspaceInfo[];
  panelWorktreePath?: string | null;
  openAgentTab?: (workspaceId?: string) => void;
  openStudioTab?: (workspaceId?: string) => void;
}

export function EmptyDashboard({
  setShowWorkspaceModal,
  openTerminal,
  setPanelWorkspace,
  panelWorkspace,
  workspaces,
  panelWorktreePath,
  openAgentTab,
  openStudioTab
}: EmptyDashboardProps): React.JSX.Element {
  return (
    <div className="welcome-card-outer">
      <div className="welcome-card-inner max-w-md w-full rounded-2xl">
        <div 
          className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl border flex items-center justify-center mb-5 "
          style={{
            backgroundColor: 'color-mix(in srgb, var(--color-primary) 10%, transparent)',
            borderColor: 'color-mix(in srgb, var(--color-primary) 20%, transparent)',
            color: 'var(--color-primary)'
          }}
        >
          <FolderPlus className="w-6 h-6 sm:w-7 sm:h-7" />
        </div>
        <h2 className="text-base sm:text-lg font-bold tracking-tight mb-3" style={{ color: 'var(--text-main)' }}>
          t-line Workspace Manager
        </h2>
        <p className="text-[11px] sm:text-xs max-w-xs mb-6 leading-relaxed" style={{ color: 'color-mix(in srgb, var(--text-main) 70%, transparent)' }}>
          Manage your development directories and Git worktrees. Register a workspace folder to get started, open a terminal, or launch SuperAgent.
        </p>
        <div className="flex flex-col gap-2.5 w-full">
          <button 
            className="flex items-center justify-center gap-2 w-full px-5 py-2.5 rounded-lg text-white font-semibold text-[13px] leading-none transition-all duration-150 active:scale-98 cursor-pointer" 
            onClick={() => setShowWorkspaceModal(true)}
            style={{
              backgroundColor: 'var(--color-primary)',
              boxShadow: 'var(--r-ui-shadow-sm, 0 1px 3px 0 rgba(0, 0, 0, 0.08))',
              border: '1px solid var(--color-primary)'
            }}
            onMouseOver={(e) => { e.currentTarget.style.backgroundColor = 'var(--color-primary-hover)' }}
            onMouseOut={(e) => { e.currentTarget.style.backgroundColor = 'var(--color-primary)' }}
          >
            <FolderPlus aria-hidden="true" className="w-4 h-4 shrink-0" />
            Add Workspace
          </button>
          <button 
            className="flex items-center justify-center gap-2 w-full px-5 py-2.5 rounded-lg text-[13px] font-semibold leading-none transition-all duration-150 active:scale-98 cursor-pointer border" 
            onClick={() => {
              const targetWs = panelWorkspace || workspaces[0] || null;
              const targetPath = panelWorktreePath || targetWs?.path || '';
              const targetWt = targetWs?.worktrees?.find(wt => wt.path === panelWorktreePath);
              const targetName = panelWorktreePath 
                ? `${targetWs?.name} (${targetWt?.branch || 'worktree'})`
                : (targetWs?.name || 'Shell');
              if (targetWs && !panelWorkspace) setPanelWorkspace(targetWs);
              openTerminal(targetName, targetPath, targetWs?.defaultShell);
            }}
            style={{
              borderColor: 'var(--border-color)',
              backgroundColor: 'color-mix(in srgb, var(--bg-card) 60%, transparent)',
              color: 'color-mix(in srgb, var(--text-main) 80%, transparent)'
            }}
            onMouseOver={(e) => { 
              e.currentTarget.style.backgroundColor = 'var(--bg-card-hover)';
              e.currentTarget.style.color = 'var(--text-main)';
            }}
            onMouseOut={(e) => { 
              e.currentTarget.style.backgroundColor = 'color-mix(in srgb, var(--bg-card) 60%, transparent)';
              e.currentTarget.style.color = 'color-mix(in srgb, var(--text-main) 80%, transparent)';
            }}
          >
            <SquareTerminal aria-hidden="true" className="w-4 h-4 shrink-0" />
            Open Terminal
          </button>
          {openStudioTab && (
            <button
              type="button"
              className="flex items-center justify-center gap-2 w-full px-5 py-2.5 rounded-lg text-[13px] font-semibold leading-none transition-all duration-150 active:scale-98 cursor-pointer border"
              style={{
                borderColor: 'var(--border-color)',
                backgroundColor: 'color-mix(in srgb, var(--bg-card) 60%, transparent)',
                color: 'color-mix(in srgb, var(--text-main) 80%, transparent)'
              }}
              disabled={!(panelWorkspace || workspaces[0])}
              onClick={() => {
                const target = panelWorkspace || workspaces[0];
                if (!target) return;
                if (!panelWorkspace) setPanelWorkspace(target);
                openStudioTab(target.id);
              }}
              onMouseOver={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--bg-card-hover)';
                e.currentTarget.style.color = 'var(--text-main)';
              }}
              onMouseOut={(e) => {
                e.currentTarget.style.backgroundColor = 'color-mix(in srgb, var(--bg-card) 60%, transparent)';
                e.currentTarget.style.color = 'color-mix(in srgb, var(--text-main) 80%, transparent)';
              }}
            ><Clapperboard aria-hidden="true" className="w-4 h-4 shrink-0" />{`Open ${STUDIO_DISPLAY_NAME}`}</button>
          )}
          {openAgentTab && (
            <button 
              className="flex items-center justify-center gap-2 w-full px-5 py-2.5 rounded-lg text-[13px] font-semibold leading-none transition-all duration-150 active:scale-98 cursor-pointer border" 
              onClick={() => {
                const targetWs = panelWorkspace || workspaces[0] || null;
                if (targetWs && !panelWorkspace) setPanelWorkspace(targetWs);
                openAgentTab(targetWs?.id);
              }}
              style={{
                borderColor: 'var(--border-color)',
                backgroundColor: 'color-mix(in srgb, var(--bg-card) 60%, transparent)',
                color: 'color-mix(in srgb, var(--text-main) 80%, transparent)'
              }}
              onMouseOver={(e) => { 
                e.currentTarget.style.backgroundColor = 'var(--bg-card-hover)';
                e.currentTarget.style.color = 'var(--text-main)';
              }}
              onMouseOut={(e) => { 
                e.currentTarget.style.backgroundColor = 'color-mix(in srgb, var(--bg-card) 60%, transparent)';
                e.currentTarget.style.color = 'color-mix(in srgb, var(--text-main) 80%, transparent)';
              }}
            >
              <Bot aria-hidden="true" className="w-4 h-4 shrink-0" />
              Open SuperAgent
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
