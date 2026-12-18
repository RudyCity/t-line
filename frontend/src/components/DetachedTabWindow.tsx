import { Suspense, lazy, type ComponentProps, type Dispatch, type SetStateAction } from 'react';
import { Copy, GitCompare, LayoutGrid, Globe, Minus, Square, Terminal as TerminalIcon, X, Zap } from 'lucide-react';
import { getAuthToken } from '../utils/tokenStorage';
import { MONO_FONTS, THEMES } from '../hooks/useThemeAndFonts';
import type { useTerminals, TabData, TerminalInstanceData, WorkspaceInfo } from '../hooks/useTerminals';
import { FileTypeIcon } from './fileExplorer/fileTypeIcon';

type TerminalsApi = ReturnType<typeof useTerminals>;

/** Detached-window counterparts of App's lazy wrappers. Keeping these lazy
 * mirrors the main window: a detached tab must never eagerly pull the
 * editors, grids or SplitLayoutRenderer into the initial renderer bundle. */
const LazyFileViewerTab = lazy(() => import('./FileViewerTab').then(m => ({ default: m.FileViewerTab })));
function FileViewerTab(props: ComponentProps<typeof LazyFileViewerTab>) {
  return <Suspense fallback={<div className="flex h-full items-center justify-center text-xs text-slate-400" role="status">Loading FileViewerTab...</div>}><LazyFileViewerTab {...props} /></Suspense>;
}
const LazyDiffViewerTab = lazy(() => import('./DiffViewerTab').then(m => ({ default: m.DiffViewerTab })));
function DiffViewerTab(props: ComponentProps<typeof LazyDiffViewerTab>) {
  return <Suspense fallback={<div className="flex h-full items-center justify-center text-xs text-slate-400" role="status">Loading DiffViewerTab...</div>}><LazyDiffViewerTab {...props} /></Suspense>;
}
const LazyTerminalGridTab = lazy(() => import('./TerminalGridTab').then(m => ({ default: m.TerminalGridTab })));
function TerminalGridTab(props: ComponentProps<typeof LazyTerminalGridTab>) {
  return <Suspense fallback={<div className="flex h-full items-center justify-center text-xs text-slate-400" role="status">Loading TerminalGridTab...</div>}><LazyTerminalGridTab {...props} /></Suspense>;
}
const LazyBrowserTab = lazy(() => import('./BrowserTab'));
function BrowserTab(props: ComponentProps<typeof LazyBrowserTab>) {
  return <Suspense fallback={<div className="flex h-full items-center justify-center text-xs text-slate-400" role="status">Loading BrowserTab...</div>}><LazyBrowserTab {...props} /></Suspense>;
}
const LazySplitLayoutRenderer = lazy(() => import('./SplitLayoutRenderer').then(m => ({ default: m.SplitLayoutRenderer })));
function SplitLayoutRenderer(props: ComponentProps<typeof LazySplitLayoutRenderer>) {
  return <Suspense fallback={<div className="flex h-full items-center justify-center text-xs text-slate-400" role="status">Loading SplitLayoutRenderer...</div>}><LazySplitLayoutRenderer {...props} /></Suspense>;
}

export interface DetachedTabWindowProps {
  detachedTabId: string;
  tabs: TabData[];
  setTabs: Dispatch<SetStateAction<TabData[]>>;
  terminalInstances: Record<string, TerminalInstanceData>;
  workspaces: WorkspaceInfo[];
  theme: string;
  accentColor: string;
  fontMono: string;
  fontMonoWeight: string;
  wsConnected: boolean;
  terminalFontSize: number;
  isMaximized: boolean;
  defaultShell: string;
  setDefaultShell: TerminalsApi['setDefaultShell'];
  handleTitleChange: TerminalsApi['handleTitleChange'];
  handleActiveProcessesChange: TerminalsApi['handleActiveProcessesChange'];
  focusTerminal: TerminalsApi['focusTerminal'];
  closePane: TerminalsApi['closePane'];
  splitFocusedTerminal: TerminalsApi['splitFocusedTerminal'];
  setActiveTabId: TerminalsApi['setActiveTabId'];
  handleZoomIn: TerminalsApi['handleZoomIn'];
  handleZoomOut: TerminalsApi['handleZoomOut'];
  refreshTerminal: TerminalsApi['refreshTerminal'];
  refreshTriggers: TerminalsApi['refreshTriggers'];
  clearInitialCommand: TerminalsApi['clearInitialCommand'];
  updateTabLayout: TerminalsApi['updateTabLayout'];
  handleMinimize: () => void;
  handleToggleMaximize: () => void;
  handleClose: () => void;
  fetchGitStatus: (showLoading?: boolean) => Promise<void>;
  fetchWorkspaces: (force?: boolean) => Promise<void>;
  setFsChangeTrigger: Dispatch<SetStateAction<number>>;
  submitPdfEditHandoff: (filePath: string | undefined, instruction: string, workspaceId?: string) => void;
}

/** Detached (dual-screen) tab window: renders one tab in its own OS window.
 * App still owns the early return, so this component is presentation only. */
export function DetachedTabWindow({
  detachedTabId,
  tabs,
  setTabs,
  terminalInstances,
  workspaces,
  theme,
  accentColor,
  fontMono,
  fontMonoWeight,
  wsConnected,
  terminalFontSize,
  isMaximized,
  defaultShell,
  setDefaultShell,
  handleTitleChange,
  handleActiveProcessesChange,
  focusTerminal,
  closePane,
  splitFocusedTerminal,
  setActiveTabId,
  handleZoomIn,
  handleZoomOut,
  refreshTerminal,
  refreshTriggers,
  clearInitialCommand,
  updateTabLayout,
  handleMinimize,
  handleToggleMaximize,
  handleClose,
  fetchGitStatus,
  fetchWorkspaces,
  setFsChangeTrigger,
  submitPdfEditHandoff
}: DetachedTabWindowProps) {
  // --- Detached Tab Rendering for Dual Screen ---
  const detachedTab = tabs.find(t => t.id === detachedTabId);

  if (!detachedTab) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-slate-900 text-slate-300">
        <p className="text-lg font-semibold">Tab not found or closed.</p>
        <button 
          className="mt-4 px-4 py-2 bg-[var(--color-primary)] rounded text-sm text-white hover:bg-[var(--color-primary-hover)] transition-colors"
          onClick={() => {
            if ((window as any).__TAURI__) {
              const getCurrentWindow = (window as any).__TAURI__?.window?.getCurrentWindow;
              if (getCurrentWindow) {
                getCurrentWindow().close();
              } else {
                import('@tauri-apps/api/window').then(({ getCurrentWindow: getWin }) => {
                  getWin().close();
                });
              }
            }
          }}
        >
          Close Window
        </button>
      </div>
    );
  }

  return (
    <div className={`app-container theme-${theme} h-screen w-screen flex flex-col overflow-hidden`}>
      {/* Custom Header for Detached Window */}
      <div 
        className={`top-bar flex items-center justify-between shrink-0 ${((window as any).electron || (window as any).__TAURI__) ? 'has-window-controls' : ''}`}
        data-tauri-drag-region 
        style={{ 
          height: '36px', 
          minHeight: '36px', 
          borderBottom: '1px solid var(--border-color)', 
          padding: ((window as any).electron || (window as any).__TAURI__) ? '0 138px 0 12px' : '0 12px', 
          background: 'var(--bg-sidebar)',
          position: 'relative'
        }}
      >
        <div className="flex items-center gap-2">
          {detachedTab.type === 'file' ? (
            <FileTypeIcon name={detachedTab.filePath || detachedTab.name} size={14} />
          ) : detachedTab.type === 'diff' ? (
            <GitCompare size={14} className="text-indigo-400" />
          ) : detachedTab.type === 'grid' ? (
            <LayoutGrid size={14} className="text-emerald-400" />
          ) : detachedTab.type === 'browser' ? (
            <Globe size={14} className="text-blue-400" />
          ) : (
            <TerminalIcon size={14} style={{ color: 'var(--color-primary)' }} />
          )}
          <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-main)' }}>
            {detachedTab.type === 'terminal' && detachedTab.focusedTerminalId ? (terminalInstances[detachedTab.focusedTerminalId]?.name || detachedTab.name) : detachedTab.name}
          </span>
          <span className="text-[10px] uppercase font-bold tracking-wider px-1.5 py-0.5 rounded bg-[var(--color-primary-glow)] text-[var(--color-primary)]">Detached</span>
        </div>

        <div className="flex items-center gap-1.5" style={{ WebkitAppRegion: 'no-drag' } as any}>
          <button 
            type="button" 
            className="action-btn text-slate-400 hover:text-[var(--color-primary)]"
            title="Re-attach tab to main window"
            onClick={() => {
              const updated = tabs.map(t => t.id === detachedTabId ? { ...t, isDetached: false } : t);
              setTabs(updated);
              localStorage.setItem('tline-tabs-v2', JSON.stringify(updated));
              if ((window as any).__TAURI__) {
                const getCurrentWindow = (window as any).__TAURI__?.window?.getCurrentWindow;
                if (getCurrentWindow) {
                  getCurrentWindow().close();
                } else {
                  import('@tauri-apps/api/window').then(({ getCurrentWindow: getWin }) => {
                    getWin().close();
                  });
                }
              }
            }}
            style={{ padding: '4px', display: 'inline-flex', alignItems: 'center', cursor: 'pointer', background: 'transparent', border: 'none' }}
          >
            <Zap size={13} className="mr-1" />
            <span className="text-[11px] font-medium mr-1">Re-attach</span>
          </button>

          {((window as any).electron || (window as any).__TAURI__) && (
            <div className="window-controls flex items-center gap-0.5" style={{ marginLeft: '8px' }}>
              <button type="button" className="window-control-btn" onClick={handleMinimize} title="Minimize">
                <Minus size={14} />
              </button>
              <button type="button" className="window-control-btn" onClick={handleToggleMaximize} title={isMaximized ? "Restore" : "Maximize"}>
                {isMaximized ? <Copy size={14} /> : <Square size={14} />}
              </button>
              <button type="button" className="window-control-btn window-control-btn-close" onClick={handleClose} title="Close">
                <X size={14} />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-hidden relative" style={{ background: 'var(--bg-main)' }}>
        {detachedTab.type === 'browser' && (
          <BrowserTab
            tab={detachedTab}
            isActive={true}
            onUpdateTabName={(newName) => {
              setTabs(prev => prev.map(t => t.id === detachedTab.id ? { ...t, name: newName } : t));
            }}
            onUpdateTabUrl={(newUrl) => {
              setTabs(prev => prev.map(t => t.id === detachedTab.id ? { ...t, url: newUrl } : t));
            }}
          />
        )}
        {detachedTab.type === 'file' && (
          <FileViewerTab
            filePath={detachedTab.filePath || ''}
            token={getAuthToken() || localStorage.getItem('token') || ''}
            onSave={() => {
              fetchGitStatus(false);
              fetchWorkspaces();
              setFsChangeTrigger(prev => prev + 1);
            }}
            theme={theme}
            themeBackground={THEMES[theme]?.bgMain}
            onRequestPdfEdit={(instruction) => submitPdfEditHandoff(detachedTab.filePath, instruction, detachedTab.workspaceId)}
          />
        )}
        {detachedTab.type === 'diff' && (
          <DiffViewerTab
            commitHash={detachedTab.commitHash || ''}
            filePath={detachedTab.filePath || ''}
            token={localStorage.getItem('token') || ''}
            workspaceId={detachedTab.workspaceId || ''}
            worktreePath={detachedTab.worktreePath}
            compareWithWorktree={detachedTab.compareWithWorktree}
          />
        )}
        {detachedTab.type === 'grid' && (
          <TerminalGridTab
            tab={detachedTab}
            tabs={tabs}
            setTabs={setTabs}
            workspaces={workspaces}
            terminalInstances={terminalInstances}
            wsConnected={wsConnected}
            terminalFontSize={terminalFontSize}
            handleTitleChange={handleTitleChange}
            handleActiveProcessesChange={handleActiveProcessesChange}
            focusTerminal={focusTerminal}
            closePane={closePane}
            setActiveTabId={setActiveTabId}
            themeBackground={THEMES[theme]?.bgMain}
            themeForeground={THEMES[theme]?.textMain}
            accentColor={accentColor}
            fontFamily={MONO_FONTS[fontMono as keyof typeof MONO_FONTS]}
            fontWeight={fontMonoWeight}
            refreshTriggers={refreshTriggers}
            clearInitialCommand={clearInitialCommand}
            defaultShell={defaultShell}
            setDefaultShell={setDefaultShell}
            handleZoomIn={handleZoomIn}
            handleZoomOut={handleZoomOut}
            onRefreshTerminal={refreshTerminal}
          />
        )}
        {detachedTab.type === 'terminal' && detachedTab.layout && (
          <SplitLayoutRenderer
            node={detachedTab.layout}
            activeTabId={detachedTabId}
            focusedTerminalId={detachedTab.focusedTerminalId}
            wsConnected={wsConnected}
            terminalFontSize={terminalFontSize}
            terminalInstances={terminalInstances}
            handleTitleChange={handleTitleChange}
            handleActiveProcessesChange={handleActiveProcessesChange}
            focusTerminal={focusTerminal}
            closePane={closePane}
            splitFocusedTerminal={splitFocusedTerminal}
            hasMultiplePanes={detachedTab.layout.type === 'split'}
            refreshTriggers={refreshTriggers}
            fontFamily={MONO_FONTS[fontMono as keyof typeof MONO_FONTS]}
            fontWeight={fontMonoWeight}
            accentColor={accentColor}
            themeBackground={THEMES[theme]?.bgMain}
            themeForeground={THEMES[theme]?.textMain}
            clearInitialCommand={clearInitialCommand}
            defaultShell={defaultShell}
            setDefaultShell={setDefaultShell}
            handleZoomIn={handleZoomIn}
            handleZoomOut={handleZoomOut}
            onRefreshTerminal={refreshTerminal}
            onLayoutChange={(newLayout) => updateTabLayout(detachedTab.id, newLayout)}
          />
        )}
      </div>
    </div>
  );
}
