import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Folder,
  FolderOpen,
  GitFork,
  GitCompare,
  FolderTree,
  Terminal as TerminalIcon,
  Trash2,
  GitBranch,
  MoreVertical,
  Settings,
  Search,
  ChevronDown,
  ChevronRight,
  Copy,
  X
} from 'lucide-react';
import { WorkspaceInfo, TabData, WorkspaceActiveTabMap, getTerminalIds, ActiveProcessSummary } from '../hooks/useTerminals';
import { ContextMenu, type ContextMenuItem } from './ui/ContextMenu';
import { useContextMenu, openContextMenuFromKeyboard } from './ui/useContextMenu';
import { announceCopied, copyTextToClipboard } from '../utils/clipboard';

// Helper to normalize path matching
const isPathInWorktree = (filePath: string, wtPath: string): boolean => {
  const normFile = filePath.toLowerCase().replace(/\\/g, '/');
  const normWt = wtPath.toLowerCase().replace(/\\/g, '/');
  return normFile === normWt || normFile.startsWith(normWt + '/');
};

const getRelativeWtPath = (wtPath: string, wsPath: string): string => {
  if (wtPath === wsPath) return './';
  const normWt = wtPath.replace(/\\/g, '/');
  const normWs = wsPath.replace(/\\/g, '/');
  if (normWt.toLowerCase().startsWith(normWs.toLowerCase())) {
    let rel = normWt.slice(normWs.length);
    if (rel.startsWith('/')) {
      rel = rel.slice(1);
    }
    return `./${rel}`;
  }
  const parts = wtPath.split(/[/\\]/);
  return parts.slice(-2).join('/');
};

// Helper to get active running processes for a path
const getRunningProcessesForPath = (
  path: string,
  terminalInstances: Record<string, any>
): ActiveProcessSummary[] => {
  const processes: ActiveProcessSummary[] = [];
  Object.values(terminalInstances).forEach((inst: any) => {
    if (inst && inst.cwd && isPathInWorktree(inst.cwd, path)) {
      if (inst.activeProcesses && inst.activeProcesses.length > 0) {
        processes.push(...inst.activeProcesses);
      }
    }
  });
  return processes;
};

export interface WorkspaceListProps {
  workspaces: WorkspaceInfo[];
  tabs: TabData[];
  activeTabId: string;
  terminalInstances: Record<string, any>;
  workspaceActiveTab: WorkspaceActiveTabMap;
  onWorkspaceClick: (wsId: string) => void;
  onWorktreeClick: (wsId: string, wtPath: string) => void;
  onBranchCheckoutClick?: (wsId: string, branchName: string) => void;
  setPanelWorkspace: (ws: WorkspaceInfo | null) => void;
  setActivePanel: (panel: 'workspaces' | 'explorer' | 'changes') => void;
  handleOpenWorktreeModal: (w: WorkspaceInfo) => void;
  openTerminal: (name: string, path: string, shell?: string) => void;
  handleRemoveWorkspace: (path: string) => void;
  handleRemoveWorktree: (repoPath: string, wtPath: string) => void;
  onEditWorkspace: (ws: WorkspaceInfo) => void;
  deletingWorkspacePaths?: string[];
  deletingWorktreePaths?: string[];
  panelWorktreePath: string | null;
  panelWorkspace?: WorkspaceInfo | null;
  showSearch?: boolean;
}

interface WorkspaceActionsProps {
  w: WorkspaceInfo;
  setPanelWorkspace: (ws: WorkspaceInfo | null) => void;
  setActivePanel: (panel: 'workspaces' | 'explorer' | 'changes') => void;
  handleOpenWorktreeModal: (w: WorkspaceInfo) => void;
  openTerminal: (name: string, path: string, shell?: string) => void;
  handleRemoveWorkspace: (path: string) => void;
  onEditWorkspace: (ws: WorkspaceInfo) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
}

function WorkspaceActions({
  w,
  setPanelWorkspace,
  setActivePanel,
  handleOpenWorktreeModal,
  openTerminal,
  handleRemoveWorkspace,
  onEditWorkspace,
  open,
  setOpen
}: WorkspaceActionsProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open, setOpen]);

  const actionButtons = (
    <>
      {w.isGit && (
        <button
          className="action-btn"
          onClick={(e) => { e.stopPropagation(); handleOpenWorktreeModal(w); setOpen(false); }}
          title="New Worktree branch"
        >
          <GitFork size={13} />
          <span className="ws-dropdown-label">New Worktree</span>
        </button>
      )}
      {w.isGit && (
        <button
          className="action-btn"
          onClick={(e) => { e.stopPropagation(); setPanelWorkspace(w); setActivePanel('changes'); setOpen(false); }}
          title="Git Changes"
        >
          <GitCompare size={13} />
          <span className="ws-dropdown-label">Git Changes</span>
        </button>
      )}
      <button
        className="action-btn"
        onClick={(e) => { e.stopPropagation(); setPanelWorkspace(w); setActivePanel('explorer'); setOpen(false); }}
        title="Browse Files"
      >
        <FolderTree size={13} />
        <span className="ws-dropdown-label">Browse Files</span>
      </button>
      <button
        className="action-btn"
        onClick={(e) => { e.stopPropagation(); setPanelWorkspace(w); openTerminal(w.name, w.path, w.defaultShell); setOpen(false); }}
        title={`Open terminal (${w.defaultShell || 'default'})`}
      >
        <TerminalIcon size={13} />
        <span className="ws-dropdown-label">Open Terminal</span>
      </button>
      <button
        className="action-btn"
        onClick={(e) => { e.stopPropagation(); onEditWorkspace(w); setOpen(false); }}
        title="Edit workspace settings"
      >
        <Settings size={13} />
        <span className="ws-dropdown-label">Settings</span>
      </button>
      <button
        className="action-btn action-btn-danger"
        onClick={(e) => { e.stopPropagation(); handleRemoveWorkspace(w.path); setOpen(false); }}
        title="Remove workspace"
      >
        <Trash2 size={13} />
        <span className="ws-dropdown-label">Remove</span>
      </button>
    </>
  );

  return (
    <div className="relative ws-card-actions" ref={menuRef}>
      <button
        className="action-btn"
        onClick={(e) => { e.stopPropagation(); setOpen(!open); }}
        title="More actions"
      >
        <MoreVertical size={15} />
      </button>
      {open && (
        <div className="ws-dropdown-menu" onClick={(e) => e.stopPropagation()}>
          {actionButtons}
        </div>
      )}
    </div>
  );
}

/** Collapsible worktree list with +N more button when > BRANCH_LIMIT */
const BRANCH_LIMIT = 3;

interface WorktreeListProps {
  w: WorkspaceInfo;
  isActive: boolean;
  activeTabId: string;
  tabs: TabData[];
  terminalInstances: Record<string, any>;
  openTerminal: (name: string, path: string, shell?: string) => void;
  handleRemoveWorktree: (repoPath: string, wtPath: string) => void;
  onWorkspaceClick: (wsId: string) => void;
  onWorktreeClick: (wsId: string, wtPath: string) => void;
  isPathInWorktree: (filePath: string, wtPath: string) => boolean;
  deletingWorktreePaths?: string[];
  panelWorktreePath: string | null;
  panelWorkspace?: WorkspaceInfo | null;
  onBranchCheckoutClick?: (wsId: string, branchName: string) => void;
}

function WorktreeList({
  w,
  isActive,
  activeTabId,
  tabs,
  terminalInstances,
  openTerminal,
  handleRemoveWorktree,
  onWorkspaceClick,
  onWorktreeClick,
  isPathInWorktree,
  deletingWorktreePaths = [],
  panelWorktreePath,
  panelWorkspace,
  onBranchCheckoutClick
}: WorktreeListProps) {
  const [expanded, setExpanded] = useState(false);

  // Combine all repo branches with worktrees
  const branchItems = useMemo(() => {
    const wts = w.worktrees || [];
    const localBranches = w.branches || [];
    
    const allBranches = Array.from(new Set([
      ...wts.map(wt => wt.branch).filter(Boolean),
      ...localBranches
    ])) as string[];

    const items = allBranches.map(branchName => {
      const wt = wts.find(wt => wt.branch === branchName);
      
      return {
        branch: branchName,
        wtPath: wt ? wt.path : null,
        isMain: wt ? wt.isMain : false,
        isDirty: wt ? wt.isDirty : false,
        dirtyCount: wt ? wt.dirtyCount : 0,
        commit: wt ? wt.commit : 'not-checked-out',
        hasWorktree: !!wt
      };
    });

    return items.sort((a, b) => {
      if (a.isMain) return -1;
      if (b.isMain) return 1;
      if (a.hasWorktree && !b.hasWorktree) return -1;
      if (!a.hasWorktree && b.hasWorktree) return 1;
      return a.branch.localeCompare(b.branch);
    });
  }, [w.worktrees, w.branches]);

  const visibleItems = useMemo(
    () => (expanded || branchItems.length <= BRANCH_LIMIT ? branchItems : branchItems.slice(0, BRANCH_LIMIT)),
    [expanded, branchItems]
  );

  const hiddenCount = branchItems.length - BRANCH_LIMIT;

  if (!w.isGit || !isActive) return null;

  return (
    <div className="mt-1 flex flex-col">
      {visibleItems.map((item) => {

        // Find which worktree owns the active tab
        const activeTab = tabs.find(t => t.id === activeTabId);
        let tabWorktreePath: string | null = null;
        if (activeTab && activeTab.workspaceId === w.id) {
          let tabPath = '';
          if (activeTab.type === 'file') {
            tabPath = activeTab.filePath || '';
          } else if (activeTab.type === 'terminal' && activeTab.layout) {
            const focusedId = activeTab.focusedTerminalId;
            const inst = focusedId ? terminalInstances[focusedId] : null;
            if (inst && inst.cwd) {
              tabPath = inst.cwd;
            }
            if (!tabPath) {
              const termIds = getTerminalIds(activeTab.layout);
              for (const id of termIds) {
                const inst = terminalInstances[id];
                if (inst && inst.cwd) {
                  tabPath = inst.cwd;
                  break;
                }
              }
            }
          }
          if (tabPath) {
            const wts = w.worktrees || [];
            const sortedWts = [...wts].sort((a, b) => b.path.length - a.path.length);
            for (const wtItem of sortedWts) {
              if (isPathInWorktree(tabPath, wtItem.path)) {
                tabWorktreePath = wtItem.path;
                break;
              }
            }
          }
        }

        const isSelectedWt = item.wtPath ? (panelWorktreePath === item.wtPath || (item.isMain && panelWorktreePath === null && panelWorkspace?.id === w.id)) : false;
        const isWtActive = item.hasWorktree && (isSelectedWt || (panelWorktreePath === null && tabWorktreePath === item.wtPath));

        const wtProcesses = item.wtPath ? getRunningProcessesForPath(item.wtPath, terminalInstances) : [];
        const hasWtRunning = wtProcesses.length > 0;
        const wtRunningLabel = `${wtProcesses.map(p => p.name).filter(Boolean).join(' · ') || 'Process'} running`;

        return (
          <React.Fragment key={item.branch}>
            <div className="ws-branch-row">
              <button
                type="button"
                className={`ws-branch-item${isWtActive && !item.hasWorktree ? ' is-active' : ''}`}
                title={`Branch: ${item.branch}${item.hasWorktree ? '' : ' (not checked out)'}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (item.hasWorktree) {
                    if (item.isMain) {
                      onWorkspaceClick(w.id);
                    } else {
                      onWorktreeClick(w.id, item.wtPath!);
                    }
                  } else if (onBranchCheckoutClick) {
                    onBranchCheckoutClick(w.id, item.branch);
                  }
                }}
              >
                <GitBranch size={11} className="shrink-0" aria-hidden="true" />
                <span className="truncate">{item.branch}</span>
              </button>
            </div>

            {item.hasWorktree && item.wtPath && (
              deletingWorktreePaths?.includes(item.wtPath) ? (
                <div className="ws-worktree-row is-deleting">
                  <span className="ws-inline-spinner" aria-hidden="true" />
                  <span className="truncate">Removing worktree…</span>
                </div>
              ) : (
                <div className="ws-worktree-row">
                  <button
                    type="button"
                    className={`ws-worktree-item${isWtActive ? ' is-active' : ''}`}
                    title={item.wtPath}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (item.isMain) {
                        onWorkspaceClick(w.id);
                      } else {
                        onWorktreeClick(w.id, item.wtPath!);
                      }
                    }}
                  >
                    <FolderOpen size={11} className="shrink-0" aria-hidden="true" />
                    <span className={`truncate${item.isDirty ? ' is-dirty' : ''}`}>
                      {getRelativeWtPath(item.wtPath, w.path)}
                    </span>
                    {hasWtRunning && (
                      <span
                        className="ws-status-dot shrink-0"
                        role="img"
                        aria-label={wtRunningLabel}
                        title={wtRunningLabel}
                      />
                    )}
                  </button>

                  <div className="ws-row-actions">
                    <button
                      type="button"
                      className="action-btn"
                      onClick={(e) => { e.stopPropagation(); openTerminal(item.isMain ? w.name : `${w.name} (${item.branch})`, item.wtPath!, w.defaultShell); }}
                      title={`Open terminal here (${w.defaultShell || 'default'})`}
                    >
                      <TerminalIcon size={11} />
                    </button>
                    {!item.isMain && (
                      <button
                        type="button"
                        className="action-btn action-btn-danger"
                        onClick={(e) => { e.stopPropagation(); handleRemoveWorktree(w.path, item.wtPath!); }}
                        title="Delete worktree"
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                </div>
              )
            )}
          </React.Fragment>
        );
      })}

      {/* Expand / Collapse toggle */}
      {hiddenCount > 0 && (
        <button
          type="button"
          className="ws-branch-toggle"
          onClick={(e) => { e.stopPropagation(); setExpanded(v => !v); }}
        >
          {expanded ? (
            <>
              <ChevronDown size={11} />
              <span>Show less</span>
            </>
          ) : (
            <>
              <ChevronRight size={11} />
              <span>{hiddenCount} more branch{hiddenCount > 1 ? 'es' : ''}</span>
            </>
          )}
        </button>
      )}
    </div>
  );
}

export function WorkspaceList({
  workspaces,
  tabs,
  activeTabId,
  terminalInstances,
  workspaceActiveTab,
  onWorkspaceClick,
  onWorktreeClick,
  onBranchCheckoutClick,
  setPanelWorkspace,
  setActivePanel,
  handleOpenWorktreeModal,
  openTerminal,
  handleRemoveWorkspace,
  handleRemoveWorktree,
  onEditWorkspace,
  deletingWorkspacePaths = [],
  deletingWorktreePaths = [],
  panelWorktreePath = null,
  panelWorkspace = null,
  showSearch = false
}: WorkspaceListProps): React.JSX.Element {
  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const [openDropdownId, setOpenDropdownId] = useState<string | null>(null);
  const workspaceMenu = useContextMenu<WorkspaceInfo>();

  useEffect(() => {
    if (showSearch) {
      setTimeout(() => {
        searchRef.current?.focus();
      }, 50);
    } else {
      setSearch('');
    }
  }, [showSearch]);

  // (Using file-level helper isPathInWorktree)

  /**
   * Determine which workspace currently "owns" the active tab.
   */
  const activeWorkspaceId = useMemo(() => {
    const activeTab = tabs.find(t => t.id === activeTabId);
    if (!activeTab) return null;

    for (const [wsId, tabId] of Object.entries(workspaceActiveTab)) {
      if (tabId === activeTabId) return wsId;
    }
    return null;
  }, [tabs, activeTabId, workspaceActiveTab]);

  /**
   * Sort: workspaces with any dirty worktree float to top,
   * then filter by search query.
   */
  const displayedWorkspaces = useMemo(() => {
    const hasDirty = (w: WorkspaceInfo) => {
      const wts = w.worktrees || [];
      return wts.some(wt => wt.isDirty && (wt.dirtyCount ?? 0) > 0);
    };

    const q = search.trim().toLowerCase();
    const filtered = q
      ? workspaces.filter(w =>
          w.name.toLowerCase().includes(q) ||
          w.path.toLowerCase().includes(q)
        )
      : workspaces;

    return [...filtered].sort((a, b) => {
      const da = hasDirty(a) ? 0 : 1;
      const db = hasDirty(b) ? 0 : 1;
      return da - db;
    });
  }, [workspaces, search]);

  // Group process badges once per terminal metadata update, rather than
  // rescanning every PTY for every card render and dropdown interaction.
  const processIndex = useMemo(() => {
    const index = new Map<string, ActiveProcessSummary[]>();
    const terminals = Object.values(terminalInstances);
    for (const workspace of workspaces) {
      const processes: ActiveProcessSummary[] = [];
      for (const instance of terminals) {
        if (instance?.cwd && isPathInWorktree(instance.cwd, workspace.path) && instance.activeProcesses?.length) {
          processes.push(...instance.activeProcesses);
        }
      }
      index.set(workspace.id, processes);
    }
    return index;
  }, [workspaces, terminalInstances]);

  const buildWorkspaceMenuItems = (workspace: WorkspaceInfo): ContextMenuItem[] => [
    {
      id: 'open-terminal',
      label: 'Open terminal here',
      icon: <TerminalIcon size={13} />,
      onSelect: () => openTerminal(workspace.name, workspace.path, workspace.defaultShell),
    },
    {
      id: 'open-files',
      label: 'Open file explorer',
      icon: <FolderTree size={13} />,
      dividerBefore: true,
      onSelect: () => {
        setPanelWorkspace(workspace);
        setActivePanel('explorer');
      },
    },
    {
      id: 'open-changes',
      label: 'Open Git changes',
      icon: <GitCompare size={13} />,
      disabled: !workspace.isGit,
      onSelect: () => {
        setPanelWorkspace(workspace);
        setActivePanel('changes');
      },
    },
    {
      id: 'manage-worktrees',
      label: 'Manage worktrees…',
      icon: <GitFork size={13} />,
      disabled: !workspace.isGit,
      onSelect: () => handleOpenWorktreeModal(workspace),
    },
    {
      id: 'copy-path',
      label: 'Copy workspace path',
      icon: <Copy size={13} />,
      dividerBefore: true,
      onSelect: () => {
        void copyTextToClipboard(workspace.path).then(copied => {
          if (copied) announceCopied('Path workspace disalin');
        });
      },
    },
    {
      id: 'edit-workspace',
      label: 'Edit workspace…',
      icon: <Settings size={13} />,
      onSelect: () => onEditWorkspace(workspace),
    },
    {
      id: 'remove-workspace',
      label: 'Remove workspace',
      icon: <Trash2 size={13} />,
      danger: true,
      dividerBefore: true,
      onSelect: () => handleRemoveWorkspace(workspace.path),
    },
  ];

  return (
    <div className="workspace-list-root">
      {/* ── Search bar ── */}
      {showSearch && (
        <div className="ws-search-bar">
          <Search size={12} className="ws-search-icon" />
          <input
            ref={searchRef}
            type="text"
            className="ws-search-input"
            placeholder="Search workspaces…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {search && (
            <button
              className="ws-search-clear"
              onClick={() => { setSearch(''); searchRef.current?.focus(); }}
              title="Clear search"
            >
              <X size={11} />
            </button>
          )}
        </div>
      )}

      {/* Filtered count while searching; the list keeps its full height otherwise. */}
      {showSearch && search.trim() !== '' && (
        <div className="ws-search-count" role="status" aria-live="polite">
          {displayedWorkspaces.length} of {workspaces.length}
        </div>
      )}

      {/* ── Workspace cards ── */}
      <div className="workspace-list flex flex-col">
        {(() => {
          const hasAnyActive = displayedWorkspaces.some(w => (panelWorkspace?.id === w.id) || (activeWorkspaceId === w.id));
          return displayedWorkspaces.map(w => {
            const isActive = (panelWorkspace?.id === w.id) || (activeWorkspaceId === w.id);
            const isDimmed = hasAnyActive && !isActive;
            const wts = w.worktrees || [];
            const totalDirty = wts.reduce((acc, wt) => acc + (wt.dirtyCount ?? 0), 0);
            const hasDirtyChanges = totalDirty > 0;
            const isDropdownOpen = openDropdownId === w.id;

            const runningProcesses = processIndex.get(w.id) || [];
            const runningLabel = `${Array.from(new Set(runningProcesses.map(p => p.name).filter(Boolean))).join(' · ') || 'Process'} running`;

            if (deletingWorkspacePaths?.includes(w.path)) {
              return (
                <div key={w.id} className="ws-card is-deleting pointer-events-none">
                  <span className="ws-inline-spinner" aria-hidden="true" />
                  <span className="truncate">Removing {w.name}…</span>
                </div>
              );
            }

            return (
              <div
                key={w.id}
                className={`ws-card app-context-target group cursor-pointer ${
                  isActive
                    ? 'ws-card-active'
                    : hasDirtyChanges
                    ? 'ws-card-dirty'
                    : 'ws-card-idle'
                } ${isDropdownOpen ? 'ws-card-dropdown-open' : ''} ${
                  isDimmed ? 'ws-card-dimmed' : ''
                }`}
                title={w.path}
                onClick={() => onWorkspaceClick(w.id)}
                onContextMenu={event => {
                  setOpenDropdownId(null);
                  workspaceMenu.openContextMenu(event, w);
                }}
                onKeyDown={event => openContextMenuFromKeyboard(event, workspaceMenu.openContextMenuAt, w)}
                tabIndex={0}
                aria-haspopup="menu"
                style={!isActive && !isDropdownOpen && displayedWorkspaces.length > 12
                  ? { contentVisibility: 'auto', containIntrinsicSize: 'auto 64px' }
                  : undefined}
              >
                {/* Header row */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-medium truncate min-w-0 flex-1">
                    <Folder
                      size={14}
                      className="shrink-0"
                      style={{ color: isActive ? 'var(--color-primary)' : 'var(--text-muted)' }}
                    />
                    <span
                      className="text-[12px] font-semibold truncate"
                      style={{
                        color: isActive ? 'var(--color-primary)' : 'var(--text-main)'
                      }}
                    >
                      {w.name}
                    </span>

                    {hasDirtyChanges && (
                      <span
                        className="ws-dirty-dot shrink-0"
                        role="img"
                        aria-label={`${totalDirty} uncommitted change${totalDirty === 1 ? '' : 's'}`}
                        title={`${totalDirty} uncommitted change${totalDirty === 1 ? '' : 's'}`}
                      />
                    )}
                    {runningProcesses.length > 0 && (
                      <span
                        className="ws-status-dot shrink-0"
                        role="img"
                        aria-label={runningLabel}
                        title={runningLabel}
                      />
                    )}
                  </div>

                  <WorkspaceActions
                    w={w}
                    setPanelWorkspace={setPanelWorkspace}
                    setActivePanel={setActivePanel}
                    handleOpenWorktreeModal={handleOpenWorktreeModal}
                    openTerminal={openTerminal}
                    handleRemoveWorkspace={handleRemoveWorkspace}
                    onEditWorkspace={onEditWorkspace}
                    open={isDropdownOpen}
                    setOpen={(isOpen) => setOpenDropdownId(isOpen ? w.id : null)}
                  />
                </div>

                {/* Path */}
                <div className="ws-path-row" title={w.path}>{w.path}</div>

                {/* Worktree branches (collapsible) */}
                <WorktreeList
                  w={w}
                  isActive={isActive}
                  activeTabId={activeTabId}
                  tabs={tabs}
                  terminalInstances={terminalInstances}
                  openTerminal={openTerminal}
                  handleRemoveWorktree={handleRemoveWorktree}
                  onWorkspaceClick={onWorkspaceClick}
                  onWorktreeClick={onWorktreeClick}
                  isPathInWorktree={isPathInWorktree}
                  deletingWorktreePaths={deletingWorktreePaths}
                  panelWorktreePath={panelWorktreePath}
                  panelWorkspace={panelWorkspace}
                  onBranchCheckoutClick={onBranchCheckoutClick}
                />
              </div>
            );
          });
        })()}

        {displayedWorkspaces.length === 0 && search && (
          <div className="ws-empty-search">
            No workspaces match "<strong>{search}</strong>"
          </div>
        )}
      </div>

      {workspaceMenu.contextMenu && (
        <ContextMenu
          x={workspaceMenu.contextMenu.x}
          y={workspaceMenu.contextMenu.y}
          title={workspaceMenu.contextMenu.payload.name}
          ariaLabel="Workspace actions"
          items={buildWorkspaceMenuItems(workspaceMenu.contextMenu.payload)}
          initialActiveFirst={workspaceMenu.contextMenu.viaKeyboard}
          onClose={workspaceMenu.closeContextMenu}
        />
      )}
    </div>
  );
}
