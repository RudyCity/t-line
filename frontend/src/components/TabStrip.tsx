import { Fragment, useEffect, useRef, type Dispatch, type SetStateAction, type WheelEvent } from 'react';
import { Bot, ChevronDown, Clapperboard, ExternalLink, FileCode, GitCompare, Globe, LayoutGrid, Loader2, MessageSquareText, Plus, Terminal as TerminalIcon, Zap } from 'lucide-react';
import { GitBranchIcon } from './GitBranchIcon';
import { NewTerminalButton } from './NewTerminalButton';
import { TabsDropdown } from './TabsDropdown';
import { tabProfileId } from './browser/browserTypes';
import { getShellMeta, isCustomShell } from '../utils/shellUtils';
import { contextMenuAnchorFromElement, isContextMenuKey } from './ui/useContextMenu';
import { STUDIO_DISPLAY_NAME } from '../services/studioBranding';
import type { BrowserPresence } from '../services/browserPresence';
import type { useTerminals, TabData, TerminalInstanceData, WorkspaceInfo } from '../hooks/useTerminals';
import type { useTabUiHandlers } from '../hooks/useTabUiHandlers';

type TerminalsApi = ReturnType<typeof useTerminals>;
type TabUiApi = ReturnType<typeof useTabUiHandlers>;

export interface TabStripPrompt {
  id: string;
  name: string;
  command: string;
  cwd: string;
  shellType: string;
}

export interface TabStripProps {
  filteredTabs: TabData[];
  visibleTabs: TabData[];
  activeTabId: string;
  setActiveTabId: (tabId: string) => void;
  panelWorkspace: WorkspaceInfo | null;
  panelWorktreePath: string | null;
  terminalInstances: Record<string, TerminalInstanceData>;
  workspaces: WorkspaceInfo[];
  browserPresenceByProfile: ReadonlyMap<string, BrowserPresence>;
  getTabGitBranch: (tab: TabData) => string | null;
  draggingTabId: TabUiApi['draggingTabId'];
  dragOverTabId: TabUiApi['dragOverTabId'];
  dragOverSide: TabUiApi['dragOverSide'];
  handleTabMouseDown: TabUiApi['handleTabMouseDown'];
  handleTabClick: TabUiApi['handleTabClick'];
  handleTabMouseEnter: TabUiApi['handleTabMouseEnter'];
  handleTabMouseLeave: TabUiApi['handleTabMouseLeave'];
  handleTabContextMenu: TabUiApi['handleTabContextMenu'];
  buildDetachedTabQuery: (tabId: string) => string;
  isAgentLoading: boolean;
  closeTerminal: TerminalsApi['closeTerminal'];
  shellAvailability: Record<string, boolean> | null;
  recentShells: string[];
  defaultShell: string;
  setDefaultShell: TerminalsApi['setDefaultShell'];
  openTerminal: TerminalsApi['openTerminal'];
  openBrowserTab: TerminalsApi['openBrowserTab'];
  openStudioTab: TerminalsApi['openStudioTab'];
  openAgentTab: TerminalsApi['openAgentTab'];
  openGridTab: TerminalsApi['openGridTab'];
  showQuickLaunchDropdown: boolean;
  setShowQuickLaunchDropdown: Dispatch<SetStateAction<boolean>>;
  showTabsDropdown: boolean;
  setShowTabsDropdown: Dispatch<SetStateAction<boolean>>;
  activeWorkspacePrompts: TabStripPrompt[];
  setSavePromptDefaultCwd: Dispatch<SetStateAction<string>>;
  setSavePromptDefaultShell: Dispatch<SetStateAction<string>>;
  setSavePromptInitialName: Dispatch<SetStateAction<string>>;
  setShowSavePromptModal: Dispatch<SetStateAction<boolean>>;
  handleRunSavedPrompt: (prompt: TabStripPrompt) => void;
  handleDeleteSavedPrompt: (promptId: string) => void;
  handleCloseOtherTabs: TabUiApi['handleCloseOtherTabs'];
  handleCloseAllTabs: TabUiApi['handleCloseAllTabs'];
  moveTab: TabUiApi['moveTab'];
}

/** Desktop tab strip docked inside the unified title bar: worktree badge,
 *  compact tab list, new-tab actions, Quick Launch dropdown and the grid/tabs
 *  dropdown controls. */
export function TabStrip({
  filteredTabs,
  visibleTabs,
  activeTabId,
  setActiveTabId,
  panelWorkspace,
  panelWorktreePath,
  terminalInstances,
  workspaces,
  browserPresenceByProfile,
  getTabGitBranch,
  draggingTabId,
  dragOverTabId,
  dragOverSide,
  handleTabMouseDown,
  handleTabClick,
  handleTabMouseEnter,
  handleTabMouseLeave,
  handleTabContextMenu,
  buildDetachedTabQuery,
  isAgentLoading,
  closeTerminal,
  shellAvailability,
  recentShells,
  defaultShell,
  setDefaultShell,
  openTerminal,
  openBrowserTab,
  openStudioTab,
  openAgentTab,
  openGridTab,
  showQuickLaunchDropdown,
  setShowQuickLaunchDropdown,
  showTabsDropdown,
  setShowTabsDropdown,
  activeWorkspacePrompts,
  setSavePromptDefaultCwd,
  setSavePromptDefaultShell,
  setSavePromptInitialName,
  setShowSavePromptModal,
  handleRunSavedPrompt,
  handleDeleteSavedPrompt,
  handleCloseOtherTabs,
  handleCloseAllTabs,
  moveTab
}: TabStripProps) {
  const tabListRef = useRef<HTMLDivElement>(null);

  /** With many tabs the list scrolls sideways so each tab keeps a readable
   *  width; a plain vertical wheel over the strip moves it horizontally. */
  const handleTabListWheel = (event: WheelEvent<HTMLDivElement>) => {
    const list = event.currentTarget;
    if (list.scrollWidth <= list.clientWidth) return;
    list.scrollLeft += Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
  };

  // Opening or switching to a tab that sits past the right edge must reveal it,
  // otherwise the active tab is visible only as a sliver.
  useEffect(() => {
    const list = tabListRef.current;
    if (!list) return;
    const active = list.querySelector<HTMLElement>(`[data-tab-id="${activeTabId}"]`);
    if (!active) return;
    const listRect = list.getBoundingClientRect();
    const tabRect = active.getBoundingClientRect();
    if (listRect.width === 0) return;
    if (tabRect.left < listRect.left) {
      list.scrollLeft -= listRect.left - tabRect.left + 4;
    } else if (tabRect.right > listRect.right) {
      list.scrollLeft += tabRect.right - listRect.right + 4;
    }
  }, [activeTabId, visibleTabs]);

  return (
    <div className="top-bar-tabs desktop-only">
      <div className="chrome-tabs-container" ref={tabListRef} onWheel={handleTabListWheel} style={{ WebkitAppRegion: 'no-drag' } as any}>
        {panelWorktreePath !== null && (() => {
          const activeWt = panelWorkspace?.worktrees?.find(wt => wt.path === panelWorktreePath);
          const branchName = activeWt?.branch || 'worktree';
          return (
            <div className="tab-group-badge" title={`Branch: ${branchName}`}>
              <GitBranchIcon size={11} />
              <span>{branchName}</span>
            </div>
          );
        })()}
        {(() => {
          let prevBranch: string | null = null;
          return visibleTabs.map(t => {
            const isFile = t.type === 'file';
            const isDiff = t.type === 'diff';
            const isGrid = t.type === 'grid';
            const isTerminal = t.type === 'terminal';
            const focusedInst = isTerminal && t.focusedTerminalId ? terminalInstances[t.focusedTerminalId] : null;
            const shellType = focusedInst?.shellType || '';
            const displayName = (isFile || isDiff || isGrid) ? t.name : (focusedInst?.name || t.name);
            const branch = getTabGitBranch(t);

            const showGroupHeader = panelWorktreePath === null && branch && branch !== prevBranch;
            prevBranch = branch || null;

            // A browser tab is only marked when a SuperAgent holds a
            // verified CDP claim on exactly that tab's target.
            const agentClaim = t.type === 'browser'
              ? browserPresenceByProfile.get(tabProfileId(t.id))?.claim ?? null
              : null;
            const agentLabel = agentClaim
              ? `Agent attached · ${agentClaim.agentId} · ${agentClaim.mode}` +
                (agentClaim.participants > 1 ? ` · ${agentClaim.participants} participants` : '')
              : '';

            return (
              <Fragment key={t.id}>
                {showGroupHeader && (
                  <div className="tab-group-badge" title={`Branch: ${branch}`}>
                    <GitBranchIcon size={11} />
                    <span>{branch}</span>
                  </div>
                )}
                <div 
                  data-tab-id={t.id}
                  data-agent-attached={agentClaim ? 'true' : undefined}
                  className={`tab ${activeTabId === t.id ? 'tab-active' : ''} ${draggingTabId === t.id ? 'dragging' : ''} ${t.isDetached ? 'tab-detached' : ''} ${agentClaim ? 'tab-agent-attached' : ''} ${dragOverTabId === t.id && dragOverSide ? `drag-over-${dragOverSide}` : ''}`}
                  onMouseDown={(e) => handleTabMouseDown(e, t.id)}
                   onClick={() => {
                     handleTabClick(t);
                     if (t.isDetached) {
                       if ((window as any).__TAURI__?.core?.invoke) {
                         const query = buildDetachedTabQuery(t.id);
                         (window as any).__TAURI__.core.invoke('create_detached_window', { 
                           label: `browser-detached-${t.id}`, 
                           query 
                         }).catch((err: any) => console.error(err));
                       }
                     }
                   }}
                  onMouseEnter={(e) => handleTabMouseEnter(e, t)}
                  onMouseLeave={handleTabMouseLeave}
                  onContextMenu={(e) => handleTabContextMenu(e, t.id)}
                  onKeyDown={(event) => {
                    if (!isContextMenuKey(event)) return;
                    event.preventDefault();
                    const { x, y } = contextMenuAnchorFromElement(event.currentTarget);
                    window.dispatchEvent(new CustomEvent('tline-open-tab-menu', {
                      detail: { tabId: t.id, x, y },
                    }));
                  }}
                  aria-haspopup="menu"
                >
                  {t.type === 'studio' ? (
                    <Clapperboard size={13} className="tab-icon shrink-0" style={{ color: activeTabId === t.id ? 'var(--color-primary)' : 'var(--text-muted)' }} />
                  ) : t.type === 'file' ? (
                    <FileCode size={13} className="tab-icon shrink-0" style={{ color: activeTabId === t.id ? 'var(--color-primary)' : 'var(--text-muted)' }} />
                  ) : t.type === 'diff' ? (
                    <GitCompare size={13} className="tab-icon shrink-0" style={{ color: activeTabId === t.id ? '#4ade80' : 'var(--text-muted)' }} />
                  ) : t.type === 'grid' ? (
                    <LayoutGrid size={13} className="tab-icon shrink-0" style={{ color: activeTabId === t.id ? 'var(--color-primary)' : 'var(--text-muted)' }} />
                  ) : t.type === 'browser' ? (
                    <Globe size={13} className="tab-icon shrink-0" style={{ color: activeTabId === t.id ? 'var(--color-primary)' : 'var(--text-muted)' }} />
                  ) : t.type === 'agent' ? (
                    isAgentLoading ? (
                      <Loader2 size={13} className="tab-icon shrink-0 animate-spin" style={{ color: 'var(--color-primary)' }} />
                    ) : (
                      <MessageSquareText size={13} className="tab-icon shrink-0" style={{ color: activeTabId === t.id ? 'var(--color-primary)' : 'var(--text-muted)' }} />
                    )
                  ) : (
                    <TerminalIcon size={13} className="tab-icon shrink-0" style={{ color: activeTabId === t.id ? 'var(--color-primary)' : 'var(--text-muted)' }} />
                  )}
                  <span className="tab-title-container">
                    <span className="tab-title">{displayName}</span>

                    {shellType && (() => {
                      const meta = getShellMeta(shellType);
                      return (
                        <span
                          className="tab-shell-type"
                          title={isCustomShell(shellType) ? `Custom shell: ${shellType.replace(/^custom:/i, '')}` : meta.label}
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: '4px',
                            fontSize: '10px', fontWeight: 600, padding: '0 5px',
                            borderRadius: '4px', lineHeight: '1.5',
                            color: meta.color, background: `${meta.color}1a`,
                            border: `1px solid ${meta.color}40`, marginLeft: '4px'
                          }}
                        >
                          {meta.short}
                        </span>
                      );
                    })()}
                    {t.isDetached && (
                      <ExternalLink size={10} className="tab-detached-icon ml-1 inline opacity-80" style={{ color: 'var(--color-primary)' }} />
                    )}
                    {agentClaim && (
                      <span
                        className="tab-agent-badge"
                        role="img"
                        aria-label={agentLabel}
                        title={agentLabel}
                        data-agent-id={agentClaim.agentId}
                      >
                        <span className="tab-agent-dot" aria-hidden />
                        <Bot size={9} aria-hidden />
                      </span>
                    )}
                  </span>
                  <span className="tab-close" onClick={(e) => closeTerminal(t.id, e)}>×</span>
                </div>
              </Fragment>
            );
          });
        })()}
      </div>
      {/* Launch actions stay pinned outside the scrolling tab list. */}
      <div className="top-bar-tab-launchers" style={{ WebkitAppRegion: 'no-drag' } as any}>
        {/* New Terminal button */}
        <NewTerminalButton
          defaultShell={defaultShell}
          setDefaultShell={setDefaultShell}
          cwd={panelWorkspace?.path || workspaces[0]?.path || ''}
          shellAvailability={shellAvailability || undefined}
          recentShells={recentShells}
          onOpenTerminal={(name, cwd, shellType, initialCommand) => openTerminal(name, cwd, shellType, initialCommand)}
        />
        {/* New Browser Preview button */}
        <button
          className="action-btn shrink-0"
          onClick={() => openBrowserTab('', 'Preview', panelWorkspace?.id)}
          title="New Web Preview"
          style={{ marginLeft: '6px' }}
        >
          <Globe size={14} />
        </button>
        {/* Studio Studio native editor, scoped to the selected workspace */}
        <button
          className="action-btn shrink-0"
          onClick={() => openStudioTab(panelWorkspace?.id)}
          disabled={!panelWorkspace?.id}
          title={`Open ${STUDIO_DISPLAY_NAME}`}
          aria-label={`Open ${STUDIO_DISPLAY_NAME}`}
          style={{ marginLeft: '6px' }}
        >
          <Clapperboard size={14} />
        </button>
        {/* SuperAgent Chat button — a chat glyph, never a terminal, so this
            entry cannot be read as another shell shortcut. */}
        <button
          className="action-btn shrink-0"
          onClick={() => openAgentTab(panelWorkspace?.id)}
          title="SuperAgent Chat"
          aria-label="Open SuperAgent Chat"
          style={{ marginLeft: '6px', color: 'var(--color-primary)' }}
        >
          <MessageSquareText size={14} />
        </button>

      </div>

      {/* Right-side actions: Quick Launch + Grid + Tabs Dropdown */}
      <div className="top-bar-tabs-actions flex items-center gap-1" style={{ WebkitAppRegion: 'no-drag' } as any}>
        {/* Quick Launch icon + dropdown */}
        <div className="tabs-dropdown-wrapper" style={{ position: 'relative', display: 'inline-flex' }}>
          <button
            className={`action-btn shrink-0 ${showQuickLaunchDropdown ? 'active' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              setShowQuickLaunchDropdown(v => !v);
              setShowTabsDropdown(false);
            }}
            title="Quick Launch Shortcuts"
          >
            <Zap size={14} />
          </button>
          {showQuickLaunchDropdown && (
            <div
              className="tabs-dropdown-menu"
              style={{ right: 0, left: 'auto', minWidth: '220px', maxHeight: '320px', overflowY: 'auto' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ padding: '8px 12px 6px', borderBottom: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--color-primary)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <Zap size={12} /> Quick Launch {panelWorkspace && `(${panelWorkspace.name})`}
                </span>
                <button
                  onClick={() => {
                    setSavePromptDefaultCwd(panelWorkspace?.path || workspaces[0]?.path || '');
                    setSavePromptDefaultShell(defaultShell);
                    setSavePromptInitialName('');
                    setShowSavePromptModal(true);
                    setShowQuickLaunchDropdown(false);
                  }}
                  style={{ background: 'var(--bg-card)', border: '1px border-[var(--border-color)]', cursor: 'pointer', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '3px', fontSize: '11px', padding: '2px 8px', borderRadius: '4px' }}
                  title="Add Shortcut"
                >
                  <Plus size={11} /> Add
                </button>
              </div>
              {activeWorkspacePrompts.length === 0 ? (
                <div style={{ padding: '14px 12px', fontSize: '12px', color: 'var(--text-muted)', textAlign: 'center' }}>No shortcuts for this workspace</div>
              ) : (
                activeWorkspacePrompts.map(prompt => (
                  <div
                    key={prompt.id}
                    className="tabs-dropdown-item"
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '7px 12px', cursor: 'pointer' }}
                    title={`Run: ${prompt.command}\nPath: ${prompt.cwd}\nShell: ${prompt.shellType}`}
                    onClick={() => { handleRunSavedPrompt(prompt); setShowQuickLaunchDropdown(false); }}
                  >
                    <span style={{ fontSize: '12px', fontFamily: 'monospace', fontWeight: 500, color: 'var(--text-main)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 }}>{prompt.name}</span>
                    <button
                      onClick={(e) => { e.stopPropagation(); handleDeleteSavedPrompt(prompt.id); }}
                      style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', fontSize: '14px', lineHeight: 1, padding: '0 4px', marginLeft: '8px', flexShrink: 0 }}
                      title="Delete Shortcut"
                    >×</button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Terminal Grid button */}
        <button
          className="action-btn shrink-0"
          onClick={openGridTab}
          title="New Terminal Grid"
        >
          <LayoutGrid size={14} />
        </button>

        {/* Tabs list dropdown switcher */}
        {filteredTabs.length > 1 && (
          <div className="tabs-dropdown-wrapper" style={{ position: 'relative', display: 'inline-flex' }}>
            <button
              className={`action-btn shrink-0 tabs-dropdown-btn ${showTabsDropdown ? 'active' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                setShowTabsDropdown(!showTabsDropdown);
                setShowQuickLaunchDropdown(false);
              }}
              title="View Open Tabs"
            >
              <ChevronDown size={14} />
            </button>
            {showTabsDropdown && (
              <TabsDropdown
                filteredTabs={filteredTabs}
                activeTabId={activeTabId}
                setActiveTabId={setActiveTabId}
                closeTerminal={closeTerminal}
                terminalInstances={terminalInstances}
                onClose={() => setShowTabsDropdown(false)}
                getTabGitBranch={getTabGitBranch}
                handleCloseOtherTabs={handleCloseOtherTabs}
                handleCloseAllTabs={handleCloseAllTabs}
                moveTab={moveTab}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
