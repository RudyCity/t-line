import { type Dispatch, type SetStateAction } from 'react';
import { Camera, Clapperboard, Copy, GitCompare, HelpCircle, Keyboard, LayoutGrid, Loader2, LogOut, Minus, MoreVertical, Square, Terminal as TerminalIcon, X } from 'lucide-react';
import { FileTypeIcon } from './fileExplorer/fileTypeIcon';
import { NewTabMenu } from './NewTabMenu';
import { STUDIO_DISPLAY_NAME } from '../services/studioBranding';
import type { useTerminals, TabData, TerminalInstanceData, WorkspaceInfo } from '../hooks/useTerminals';

type TerminalsApi = ReturnType<typeof useTerminals>;

export interface AppHeaderProps {
  filteredTabs: TabData[];
  activeTabId: string;
  terminalInstances: Record<string, TerminalInstanceData>;
  panelWorkspace: WorkspaceInfo | null;
  workspaces: WorkspaceInfo[];
  defaultShell: string;
  setDefaultShell: TerminalsApi['setDefaultShell'];
  shellAvailability: Record<string, boolean> | null;
  recentShells: string[];
  handleTabClick: (tab: TabData) => void;
  closeTerminal: TerminalsApi['closeTerminal'];
  openTerminal: TerminalsApi['openTerminal'];
  openBrowserTab: TerminalsApi['openBrowserTab'];
  openStudioTab: TerminalsApi['openStudioTab'];
  openAgentTab: TerminalsApi['openAgentTab'];
  openGridTab: TerminalsApi['openGridTab'];
  showMobileKeyboard: boolean;
  setShowMobileKeyboard: Dispatch<SetStateAction<boolean>>;
  rightMenuOpen: boolean;
  setRightMenuOpen: Dispatch<SetStateAction<boolean>>;
  handleQuickSnapshot: (force?: boolean) => Promise<void>;
  quickCreating: boolean;
  setShowShortcutModal: Dispatch<SetStateAction<boolean>>;
  triggerLogout: () => void;
  handleMinimize: () => void;
  handleToggleMaximize: () => void;
  handleClose: () => void;
  isMaximized: boolean;
}

/** Contents of App's desktop top bar: the mobile tab bar plus the desktop
 * actions and native window controls. Rendered as children of .top-bar so the
 * drag region and layout classes stay owned by App. */
export function AppHeader({
  filteredTabs,
  activeTabId,
  terminalInstances,
  panelWorkspace,
  workspaces,
  defaultShell,
  setDefaultShell,
  shellAvailability,
  recentShells,
  handleTabClick,
  closeTerminal,
  openTerminal,
  openBrowserTab,
  openStudioTab,
  openAgentTab,
  openGridTab,
  showMobileKeyboard,
  setShowMobileKeyboard,
  rightMenuOpen,
  setRightMenuOpen,
  handleQuickSnapshot,
  quickCreating,
  setShowShortcutModal,
  triggerLogout,
  handleMinimize,
  handleToggleMaximize,
  handleClose,
  isMaximized
}: AppHeaderProps) {
  return (
    <>
      {/* Mobile Tab Bar — scrollable tabs + fixed '+' button in header on mobile/tablet */}
      {filteredTabs.length > 0 && (
        <div className="mobile-tab-wrapper mobile-only">
          <div className="mobile-tab-bar">
            {filteredTabs.map(t => {
              const isActive = activeTabId === t.id;
              const focusedInst = t.type === 'terminal' && t.focusedTerminalId ? terminalInstances[t.focusedTerminalId] : null;
              const displayName = (t.type === 'file' || t.type === 'diff' || t.type === 'grid') ? t.name : (focusedInst?.name || t.name);
              return (
                <button
                  key={t.id}
                  className={`mobile-tab-item ${isActive ? 'mobile-tab-active' : ''}`}
                  onClick={() => handleTabClick(t)}
                >
                  {t.type === 'studio' ? (
                    <Clapperboard size={11} className="shrink-0" />
                  ) : t.type === 'file' ? (
                    <FileTypeIcon name={t.filePath || t.name} size={11} className="shrink-0" />
                  ) : t.type === 'diff' ? (
                    <GitCompare size={11} className="shrink-0" />
                  ) : t.type === 'grid' ? (
                    <LayoutGrid size={11} className="shrink-0" />
                  ) : (
                    <TerminalIcon size={11} className="shrink-0" />
                  )}
                  <span className="mobile-tab-name">{displayName}</span>
                  <span
                    className="mobile-tab-close"
                    onClick={(e) => { e.stopPropagation(); closeTerminal(t.id, e as any); }}
                  >
                    ×
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mobile-tab-new" style={{ display: 'inline-flex' }}>
            <NewTabMenu
              defaultShell={defaultShell}
              setDefaultShell={setDefaultShell}
              cwd={panelWorkspace?.path || workspaces[0]?.path || ''}
              shellAvailability={shellAvailability || undefined}
              recentShells={recentShells}
              onOpenTerminal={(name, cwd, shellType, initialCommand) => openTerminal(name, cwd, shellType, initialCommand)}
              onOpenBrowser={() => openBrowserTab('', 'Preview', panelWorkspace?.id)}
              onOpenStudio={() => openStudioTab(panelWorkspace?.id)}
              studioDisabled={!panelWorkspace?.id}
              studioLabel={STUDIO_DISPLAY_NAME}
              onOpenAgent={() => openAgentTab(panelWorkspace?.id)}
              onOpenGrid={openGridTab}
            />
          </div>
        </div>
      )}

      <div className="top-bar-actions flex items-center gap-2 shrink-0">
        <button 
          className={`action-btn mobile-only ${showMobileKeyboard ? 'text-[var(--color-primary)] bg-[var(--color-primary-glow)]' : ''}`}
          onClick={() => setShowMobileKeyboard(v => !v)}
          title="Toggle virtual touch keyboard"
        >
          <Keyboard size={18} />
        </button>
        <button 
          className="action-btn mobile-only" 
          onClick={() => setRightMenuOpen(!rightMenuOpen)} 
          title="Toggle Menu"
        >
          <MoreVertical size={18} />
        </button>

        {/* App Actions (Shortcuts, Settings, Logout) */}
        <div className="flex items-center gap-1.5 mr-2 desktop-only" style={{ WebkitAppRegion: 'no-drag' } as any}>
          {panelWorkspace?.isGit && (
            <button
              type="button"
              className="action-btn text-[var(--color-primary)] hover:opacity-80"
              onClick={() => handleQuickSnapshot()}
              disabled={quickCreating}
              title="Quick Snapshot (Alt+S)"
            >
              {quickCreating ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Camera size={14} />
              )}
            </button>
          )}
          <button type="button" className="action-btn" onClick={() => setShowShortcutModal(true)} title="Keyboard Shortcuts">
            <HelpCircle size={14} />
          </button>
          <button type="button" className="action-btn text-slate-400 hover:text-rose-400" onClick={triggerLogout} title="Log out">
            <LogOut size={14} />
          </button>
        </div>

        {/* Window Controls (Electron or Tauri style) */}
        {((window as any).electron || (window as any).__TAURI__) && (
          <div className="window-controls flex items-center gap-0.5 desktop-only" style={{ WebkitAppRegion: 'no-drag' } as any}>
            <button 
              type="button" 
              className="window-control-btn" 
              onClick={handleMinimize} 
              title="Minimize"
            >
              <Minus size={14} />
            </button>
            <button 
              type="button" 
              className="window-control-btn" 
              onClick={handleToggleMaximize} 
              title={isMaximized ? "Restore" : "Maximize"}
            >
              {isMaximized ? <Copy size={14} /> : <Square size={14} />}
            </button>
            <button 
              type="button" 
              className="window-control-btn window-control-btn-close" 
              onClick={handleClose} 
              title="Close"
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>
    </>
  );
}
