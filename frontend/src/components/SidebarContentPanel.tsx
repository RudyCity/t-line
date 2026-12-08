import React, { useState } from 'react';
import { Plus, Terminal as TerminalIcon, FileCode, FolderTree, GitCompare, LayoutGrid, Search } from 'lucide-react';
import { GitBranchIcon } from './GitBranchIcon';
import { TabData, TerminalInstanceData, WorkspaceInfo, WorktreeInfo } from '../hooks/useTerminals';
import { WorkspaceList } from './WorkspaceList';
import { ProjectBrowser } from './ProjectBrowser';
import { FileExplorer, GitChanges, GitFileStatus } from './FilePanel';
import { CheckpointsPanel } from './CheckpointsPanel';
import { getAuthToken } from '../utils/tokenStorage';

// ─── Permanent Workspace + Worktree Switcher ────────────────────────────────

export interface WorkspaceSwitcherProps {
  panelWorkspace: WorkspaceInfo | null;
  panelWorktreePath: string | null;
  onWorkspaceClick: (wsId: string) => void;
  onWorktreeClick: (wsId: string, wtPath: string) => void;
}

export function WorkspaceSwitcher({
  panelWorkspace,
  panelWorktreePath,
  onWorkspaceClick,
  onWorktreeClick,
}: WorkspaceSwitcherProps) {
  if (!panelWorkspace) return null;

  const mainWt: WorktreeInfo | undefined = panelWorkspace.worktrees?.find(wt => wt.isMain);
  const otherWts: WorktreeInfo[] = panelWorkspace.worktrees?.filter(wt => !wt.isMain) ?? [];
  const hasWorktrees = (panelWorkspace.worktrees?.length ?? 0) > 0;

  const isMainActive = !panelWorktreePath || panelWorktreePath === mainWt?.path;

  return (
    <>
      <style>{`
        .ws-switcher {
          display: flex;
          align-items: center;
          gap: 4px;
          padding: 6px 12px;
          border-bottom: 1px solid color-mix(in srgb, var(--border-color) 35%, transparent);
          background: transparent;
          flex-shrink: 0;
          overflow-x: auto;
          scrollbar-width: none;
        }
        .ws-switcher::-webkit-scrollbar { display: none; }
        .ws-switcher-label {
          font-size: 0.65rem;
          font-weight: 700;
          color: var(--text-main);
          letter-spacing: 0.05em;
          text-transform: uppercase;
          white-space: nowrap;
          flex-shrink: 0;
          padding-right: 4px;
        }
        .ws-pill-sep {
          color: var(--text-muted);
          opacity: 0.4;
          font-size: 0.65rem;
          flex-shrink: 0;
          user-select: none;
        }
        .ws-pill {
          display: inline-flex;
          align-items: center;
          gap: 3px;
          font-size: 0.68rem;
          font-weight: 500;
          padding: 2px 8px;
          border-radius: 4px;
          border: 1px solid var(--border-color);
          background: var(--surface-overlay);
          color: var(--text-muted);
          cursor: pointer;
          white-space: nowrap;
          flex-shrink: 0;
          transition: all 0.13s;
        }
        .ws-pill:hover {
          background: var(--surface-overlay-hover);
          color: var(--text-main);
          border-color: var(--border-color);
        }
        .theme-light .ws-pill:hover {
          background: var(--surface-overlay-hover);
          color: var(--text-main);
          border-color: rgba(0, 0, 0, 0.2);
        }
        .ws-pill-active {
          background: var(--tab-active-bg, var(--color-primary-glow)) !important;
          border-color: var(--tab-active-border, var(--color-primary)) !important;
          color: var(--color-primary) !important;
          box-shadow: none !important;
        }
      `}</style>

      <div className="ws-switcher">
        {/* Active workspace name */}
        <span className="ws-switcher-label">{panelWorkspace.name}</span>

        {hasWorktrees && (
          <>
            <span className="ws-pill-sep">›</span>

            {/* Main worktree */}
            <button
              className={`ws-pill${isMainActive ? ' ws-pill-active' : ''}`}
              onClick={() => onWorkspaceClick(panelWorkspace.id)}
              title={mainWt?.path ?? panelWorkspace.path}
            >
              <GitBranchIcon size={11} />
              {mainWt?.branch || 'main'}
            </button>

            {/* Other worktrees */}
            {otherWts.map(wt => {
              const isActive = panelWorktreePath === wt.path;
              const label = wt.branch || wt.path.split(/[\\/]/).pop() || 'worktree';
              return (
                <button
                  key={wt.path}
                  className={`ws-pill${isActive ? ' ws-pill-active' : ''}`}
                  onClick={() => onWorktreeClick(panelWorkspace.id, wt.path)}
                  title={wt.path}
                >
                  <GitBranchIcon size={11} />
                  {label}
                </button>
              );
            })}
          </>
        )}
      </div>
    </>
  );
}


// ─── SidebarContentPanel ────────────────────────────────────────────────────

interface SidebarContentPanelProps {
  activePanel: 'workspaces' | 'explorer' | 'changes' | 'checkpoints' | 'tabs';
  setActivePanel: (panel: 'workspaces' | 'explorer' | 'changes' | 'checkpoints' | 'tabs') => void;
  workspaces: WorkspaceInfo[];
  panelWorkspace: WorkspaceInfo | null;
  setPanelWorkspace: (ws: WorkspaceInfo | null) => void;
  tabs: TabData[];
  setActiveTabId: (id: string) => void;
  activeTabId: string;
  terminalInstances: Record<string, TerminalInstanceData>;
  setShowWorkspaceModal: (show: boolean) => void;
  setSidebarOpen: (open: boolean) => void;
  handleOpenWorktreeModal: (ws: WorkspaceInfo) => void;
  openTerminal: (name: string, cwd: string) => void;
  handleRemoveWorkspace: (id: string) => void;
  handleRemoveWorktree: (wsId: string, path: string) => void;
  openFileTab: (filePath: string, name: string, fallbackWsId?: string) => void;
  closeTerminal: (id: string, e: React.MouseEvent) => void;
  workspaceActiveTab: Record<string, string>;
  onWorkspaceClick: (wsId: string) => void;
  onWorktreeClick: (wsId: string, wtPath: string) => void;
  changedFiles?: GitFileStatus[];
  gitStatusLoading?: boolean;
  refreshGitStatus?: () => void;
  onEditWorkspace?: (ws: WorkspaceInfo) => void;
  deletingWorkspacePaths?: string[];
  deletingWorktreePaths?: string[];
  panelWorktreePath?: string | null;
  fsChangeTrigger?: number;
  onOpenBranchModal?: () => void;
  openDiffTab?: (commitHash: string, filePath: string, workspaceId: string, worktreePath?: string, compareWithWorktree?: boolean) => void;
  onCheckpointChange?: () => void;
  onBranchCheckoutClick?: (wsId: string, branchName: string) => void;
}


export function SidebarContentPanel({
  activePanel,
  setActivePanel,
  workspaces,
  panelWorkspace,
  setPanelWorkspace,
  tabs,
  setActiveTabId,
  activeTabId,
  terminalInstances,
  setShowWorkspaceModal,
  setSidebarOpen,
  handleOpenWorktreeModal,
  openTerminal,
  handleRemoveWorkspace,
  handleRemoveWorktree,
  openFileTab,
  closeTerminal,
  workspaceActiveTab,
  onWorkspaceClick,
  onWorktreeClick,
  onBranchCheckoutClick,
  changedFiles = [],
  gitStatusLoading = false,
  refreshGitStatus,
  onEditWorkspace,
  deletingWorkspacePaths = [],
  deletingWorktreePaths = [],
  panelWorktreePath = null,
  fsChangeTrigger = 0,
  onOpenBranchModal,
  openDiffTab,
  onCheckpointChange
}: SidebarContentPanelProps) {
  const [showSearch, setShowSearch] = useState(false);
  const [workspacePanelMode, setWorkspacePanelMode] = useState<'workspaces' | 'mcp'>('workspaces');
  const activeTab = tabs.find(t => t.id === activeTabId);
  const activeFilePath = activeTab && activeTab.type === 'file' ? activeTab.filePath : undefined;

  return (
    <div
      className="sidebar-content"
      style={{
        padding: activePanel === 'workspaces' ? '16px 0px' : '0px',
        gap: activePanel === 'workspaces' ? '16px' : '0px'
      }}
    >
      {/* ── Active Tabs / Terminals Panel (Mobile Only) ── */}
      {activePanel === 'tabs' && (
        <div className="flex flex-col gap-3 p-4 w-full h-full overflow-y-auto">
          <div className="flex justify-between items-center mb-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">Active Tabs</span>
            <button
              className="px-2.5 py-1 rounded bg-[var(--color-primary)] hover:bg-[var(--color-primary-hover)] text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
              onClick={() => {
                openTerminal('Shell', panelWorkspace?.path || workspaces[0]?.path || '');
                setSidebarOpen(false);
              }}
            >
              <Plus size={12} />
              <span>New Tab</span>
            </button>
          </div>
          <div className="flex flex-col gap-2">
            {tabs.map(t => {
              const isFile = t.type === 'file';
              const focusedInst = !isFile && t.focusedTerminalId ? terminalInstances[t.focusedTerminalId] : null;
              const shellType = focusedInst?.shellType || '';
              const isActive = activeTabId === t.id;

              return (
                <div
                  key={t.id}
                  onClick={() => {
                    setActiveTabId(t.id);
                    setSidebarOpen(false);
                  }}
                  className={`flex items-center justify-between p-3 rounded-lg border transition-all cursor-pointer ${
                    isActive
                      ? 'bg-[var(--r-ui-color-accent-subtle)] border-[var(--r-ui-color-accent-primary)]/40 text-[var(--r-ui-color-accent-primary)]'
                      : 'bg-[var(--r-ui-color-surface)] border-[var(--r-ui-color-border-subtle)] text-[var(--r-ui-color-text-secondary)] hover:bg-[var(--r-ui-color-surface-elevated)] hover:text-[var(--r-ui-color-text-primary)]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 overflow-hidden">
                    {t.type === 'file' ? (
                      <FileCode size={13} className={isActive ? 'text-[var(--r-ui-color-accent-primary)]' : 'text-[var(--r-ui-color-text-secondary)]'} />
                    ) : t.type === 'diff' ? (
                      <GitCompare size={13} className={isActive ? 'text-[var(--r-ui-color-accent-primary)]' : 'text-[var(--r-ui-color-text-secondary)]'} />
                    ) : t.type === 'grid' ? (
                      <LayoutGrid size={13} className={isActive ? 'text-[var(--r-ui-color-accent-primary)]' : 'text-[var(--r-ui-color-text-secondary)]'} />
                    ) : (
                      <TerminalIcon size={13} className={isActive ? 'text-[var(--r-ui-color-accent-primary)]' : 'text-[var(--r-ui-color-text-secondary)]'} />
                    )}
                    <span className="text-xs font-semibold truncate">{t.name}</span>
                    {shellType && (
                      <span className="text-[9px] font-mono opacity-50">({shellType})</span>
                    )}
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTerminal(t.id, e);
                    }}
                    className="text-[var(--r-ui-color-text-tertiary)] hover:text-red-400 p-0.5 rounded transition-colors text-sm font-bold"
                  >
                    ×
                  </button>
                </div>
              );
            })}
            {tabs.length === 0 && (
              <div className="text-center py-8 text-xs text-[var(--r-ui-color-text-tertiary)] font-medium">No active tabs</div>
            )}
          </div>
        </div>
      )}

      {/* ── Workspaces / MCP Projects Panel ── */}
      {activePanel === 'workspaces' && (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
          <div className="px-3 pb-2">
            <div
              className="grid grid-cols-2 gap-1 p-1 rounded-md border border-[var(--border-color)] bg-[var(--surface-overlay)]"
              role="group"
              aria-label="Workspace panel mode"
            >
              <button
                type="button"
                onClick={() => setWorkspacePanelMode('workspaces')}
                className={
                  'text-[10px] py-1 rounded transition-colors ' +
                  (workspacePanelMode === 'workspaces'
                    ? 'bg-[var(--color-primary-glow)] text-[var(--color-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)]')
                }
              >
                Workspaces
              </button>
              <button
                type="button"
                onClick={() => setWorkspacePanelMode('mcp')}
                className={
                  'text-[10px] py-1 rounded transition-colors ' +
                  (workspacePanelMode === 'mcp'
                    ? 'bg-[var(--color-primary-glow)] text-[var(--color-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)]')
                }
              >
                MCP Projects
              </button>
            </div>
          </div>

          {workspacePanelMode === 'workspaces' ? (
            <>
              <div className="section-title" style={{ padding: '0 16px' }}>
                <span className="flex items-center gap-2">
                  <span>Workspaces</span>
                  <span
                    className="section-count"
                    title={`${workspaces.length} workspace${workspaces.length === 1 ? '' : 's'}`}
                  >
                    {workspaces.length}
                  </span>
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    className="action-btn"
                    onClick={() => setShowSearch(prev => !prev)}
                    title="Toggle Search"
                    style={{ color: showSearch ? 'var(--color-primary)' : 'inherit' }}
                  >
                    <Search size={14} />
                  </button>
                  <button className="action-btn" onClick={() => { setShowWorkspaceModal(true); setSidebarOpen(false); }} title="Add Workspace">
                    <Plus size={16} />
                  </button>
                </div>
              </div>

              {workspaces.length > 0 ? (
                <WorkspaceList
                  workspaces={workspaces}
                  tabs={tabs}
                  activeTabId={activeTabId}
                  terminalInstances={terminalInstances}
                  workspaceActiveTab={workspaceActiveTab}
                  onWorkspaceClick={onWorkspaceClick}
                  onWorktreeClick={onWorktreeClick}
                  onBranchCheckoutClick={onBranchCheckoutClick}
                  setPanelWorkspace={setPanelWorkspace}
                  setActivePanel={setActivePanel}
                  handleOpenWorktreeModal={handleOpenWorktreeModal}
                  openTerminal={openTerminal}
                  handleRemoveWorkspace={handleRemoveWorkspace}
                  handleRemoveWorktree={handleRemoveWorktree}
                  onEditWorkspace={onEditWorkspace || (() => {})}
                  deletingWorkspacePaths={deletingWorkspacePaths}
                  deletingWorktreePaths={deletingWorktreePaths}
                  panelWorktreePath={panelWorktreePath}
                  panelWorkspace={panelWorkspace}
                  showSearch={showSearch}
                />
              ) : (
                <div style={{ textAlign: 'center', color: 'var(--text-dark)', fontSize: '0.85rem', padding: '16px' }}>
                  No workspaces registered.
                </div>
              )}
            </>
          ) : (
            <ProjectBrowser />
          )}
        </div>
      )}

      {/* ── File Explorer Panel ── */}
      {activePanel === 'explorer' && (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
          {workspaces.length > 0 && panelWorkspace && (
            <WorkspaceSwitcher
              panelWorkspace={panelWorkspace}
              panelWorktreePath={panelWorktreePath}
              onWorkspaceClick={onWorkspaceClick}
              onWorktreeClick={onWorktreeClick}
            />
          )}
          {panelWorkspace ? (
            <FileExplorer
              rootPath={panelWorktreePath || panelWorkspace.path}
              token={getAuthToken() || localStorage.getItem('token') || ''}
              onFileClick={(path, name) => openFileTab(path, name, panelWorkspace.id)}
              changedFiles={changedFiles}
              onRefresh={refreshGitStatus}
              refreshTrigger={fsChangeTrigger}
              activeFilePath={activeFilePath}
            />
          ) : (
            <div className="panel-empty" style={{ flex: 1 }}>
              <FolderTree size={24} style={{ color: 'var(--text-muted)', opacity: 0.4 }} />
              <span>No workspace selected</span>
            </div>
          )}
        </div>
      )}

      {/* ── Git Changes Panel ── */}
      {activePanel === 'changes' && (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
          {workspaces.filter(w => w.isGit).length > 0 && panelWorkspace?.isGit && (
            <WorkspaceSwitcher
              panelWorkspace={panelWorkspace}
              panelWorktreePath={panelWorktreePath}
              onWorkspaceClick={onWorkspaceClick}
              onWorktreeClick={onWorktreeClick}
            />
          )}
          {panelWorkspace && panelWorkspace.isGit ? (
            <GitChanges
              workspaceId={panelWorkspace.id}
              token={getAuthToken() || localStorage.getItem('token') || ''}
              files={changedFiles}
              loading={gitStatusLoading}
              onRefresh={refreshGitStatus || (() => {})}
              worktreePath={panelWorktreePath}
              onOpenBranchModal={onOpenBranchModal}
              onFileOpen={(filePath, name) => openFileTab(filePath, name, panelWorkspace.id)}
              onOpenDiffTab={openDiffTab
                ? (commitHash, filePath, worktreePath) =>
                    openDiffTab(commitHash, filePath, panelWorkspace.id, worktreePath ?? panelWorktreePath ?? undefined)
                : undefined
              }
              workspacePath={panelWorkspace.path}
            />
          ) : (
            <div className="panel-empty" style={{ flex: 1 }}>
              <GitCompare size={24} style={{ color: 'var(--text-muted)', opacity: 0.4 }} />
              <span>
                {panelWorkspace
                  ? 'Git changes are only supported in Git workspaces.'
                  : 'No workspace selected'}
              </span>
            </div>
          )}
        </div>
      )}

      {/* ── Checkpoints Panel ── */}
      {activePanel === 'checkpoints' && (
        <CheckpointsPanel
          panelWorkspace={panelWorkspace}
          panelWorktreePath={panelWorktreePath}
          token={getAuthToken() || localStorage.getItem('token') || ''}
          onWorkspaceClick={onWorkspaceClick}
          onWorktreeClick={onWorktreeClick}
          onOpenDiffTab={openDiffTab
            ? (commitHash, filePath, worktreePath, compareWithWorktree) =>
                openDiffTab(commitHash, filePath, panelWorkspace?.id || '', worktreePath ?? panelWorktreePath ?? undefined, compareWithWorktree)
            : undefined
          }
          onCheckpointChange={onCheckpointChange}
        />
      )}

    </div>
  );
}

