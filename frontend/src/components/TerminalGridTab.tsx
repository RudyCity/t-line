import React, { useState, useMemo, useEffect, useRef } from 'react';
import { 
  LayoutGrid, Plus, ExternalLink, ChevronDown, Folder, 
  Terminal as TerminalIcon, Search, EyeOff, Check, Trash2,
  Copy, Play
} from 'lucide-react';
import { TabData, TerminalInstanceData, WorkspaceInfo, ActiveProcessSummary } from '../hooks/useTerminals';
import { TerminalInstance } from './TerminalInstance';
import { wsManager } from '../services/websocket';
import { copyToClipboard } from './TerminalHelpers';

/**
 * Upper bound for terminals shown in one grid monitor. Each card owns a live
 * xterm renderer (WebGL/Canvas), so an unbounded grid multiplies GPU contexts
 * and buffers inside one tab. Twelve cards already fill a 4K viewport.
 */
const MAX_GRID_TERMINALS = 12;

interface TerminalGridTabProps {
  tab: TabData;
  tabs: TabData[];
  setTabs: React.Dispatch<React.SetStateAction<TabData[]>>;
  workspaces: WorkspaceInfo[];
  terminalInstances: Record<string, TerminalInstanceData>;
  wsConnected: boolean;
  terminalFontSize: number;
  handleTitleChange: (id: string, title: string) => void;
  handleActiveProcessesChange?: (id: string, processes: ActiveProcessSummary[]) => void;
  focusTerminal: (id: string) => void;
  closePane: (id: string) => void;
  setActiveTabId: (id: string) => void;
  themeBackground?: string;
  themeForeground?: string;
  accentColor?: string;
  fontFamily?: string;
  fontWeight?: string;
  refreshTriggers?: Record<string, number>;
  clearInitialCommand?: (id: string) => void;
  defaultShell?: string;
  setDefaultShell?: (val: string) => void;
  handleZoomIn?: () => void;
  handleZoomOut?: () => void;
  onRefreshTerminal?: (id: string) => void;
}

interface TerminalCardProps {
  termId: string;
  term: TerminalInstanceData;
  isFocused: boolean;
  wsConnected: boolean;
  cardHeight: number;
  displayName: string;
  copiedTermId: string | null;
  setCopiedTermId: (id: string | null) => void;
  setFocusedTermId: (id: string) => void;
  focusTerminal: (id: string) => void;
  toggleTerminalSelection: (id: string) => void;
  setConfirmCloseTermId: (id: string) => void;
  handleFocusFullTab: (id: string) => void;
  terminalFontSize: number;
  handleTitleChange: (id: string, title: string) => void;
  handleActiveProcessesChange?: (id: string, processes: ActiveProcessSummary[]) => void;
  refreshTriggers?: Record<string, number>;
  fontFamily?: string;
  fontWeight?: string;
  accentColor?: string;
  themeBackground?: string;
  themeForeground?: string;
  clearInitialCommand?: (id: string) => void;
  defaultShell?: string;
  setDefaultShell?: (val: string) => void;
  handleZoomIn?: () => void;
  handleZoomOut?: () => void;
  onRefreshTerminal?: (id: string) => void;
  getWorkspaceForPath: (path: string) => WorkspaceInfo | undefined;
}

const TerminalCard = React.memo(function TerminalCard({
  termId,
  term,
  isFocused,
  wsConnected,
  cardHeight,
  displayName,
  copiedTermId,
  setCopiedTermId,
  setFocusedTermId,
  focusTerminal,
  toggleTerminalSelection,
  setConfirmCloseTermId,
  handleFocusFullTab,
  terminalFontSize,
  handleTitleChange,
  handleActiveProcessesChange,
  refreshTriggers,
  fontFamily,
  fontWeight,
  accentColor,
  themeBackground,
  themeForeground,
  clearInitialCommand,
  defaultShell,
  setDefaultShell,
  handleZoomIn,
  handleZoomOut,
  onRefreshTerminal,
  getWorkspaceForPath
}: TerminalCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [wasVisible, setWasVisible] = useState(() => Boolean(term.initialCommand));
  // Quick Launch commands must execute immediately even if the card was
  // appended outside the scroll viewport. Keep the renderer alive afterward.
  useEffect(() => {
    if (term.initialCommand) setWasVisible(true);
  }, [term.initialCommand]);
  useEffect(() => {
    if (wasVisible) return;
    if (typeof IntersectionObserver === 'undefined') {
      setWasVisible(true);
      return;
    }
    const element = cardRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setWasVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: '200px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [wasVisible]);
  const ws = getWorkspaceForPath(term.cwd);
  const pids = term.activeProcesses || [];
  
  return (
    <div 
      ref={cardRef}
      className={`grid-terminal-card ${isFocused ? 'focused' : ''}`}
      onClick={() => setFocusedTermId(termId)}
      style={{ height: `${cardHeight}px` }}
    >
      {/* Card Header */}
      <div className="grid-card-header" onClick={() => setFocusedTermId(termId)}>
        <div className="grid-card-title-area">
          <span className="grid-card-title" title={displayName}>{displayName}</span>
          
          <div className="grid-card-inline-actions">
            <button 
              className="grid-inline-action-btn"
              onClick={(e) => {
                e.stopPropagation(); 
                copyToClipboard(displayName);
                setCopiedTermId(termId);
                setTimeout(() => setCopiedTermId(null), 1500);
              }}
              title="Copy command"
            >
              {copiedTermId === termId ? (
                <Check size={10} style={{ color: '#4ade80' }} />
              ) : (
                <Copy size={10} />
              )}
            </button>
            <button 
              className="grid-inline-action-btn"
              onClick={(e) => {
                e.stopPropagation(); 
                wsManager.send(JSON.stringify({ type: 'data', id: termId, data: displayName + '\r' }));
              }}
              title="Run command in terminal"
            >
              <Play size={10} />
            </button>
          </div>

          {ws && (
            <span className="grid-badge grid-badge-workspace" title={ws.path}>
              {ws.name}
            </span>
          )}
          <span className="grid-badge grid-badge-shell">{term.shellType}</span>
        </div>

        <div className="grid-card-actions">
          <button 
            className="grid-action-btn"
            onClick={(e) => { e.stopPropagation(); handleFocusFullTab(termId); }}
            title="Go to full terminal tab"
          >
            <ExternalLink size={12} />
          </button>
          <button 
            className="grid-action-btn"
            onClick={(e) => { e.stopPropagation(); toggleTerminalSelection(termId); }}
            title="Hide from grid"
          >
            <EyeOff size={12} />
          </button>
          <button 
            className="grid-action-btn grid-action-btn-danger"
            onClick={(e) => { e.stopPropagation(); setConfirmCloseTermId(termId); }}
            title="Close and delete terminal"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      {/* Card Body (Interactive Terminal) */}
      <div className="grid-card-body">
        {(wasVisible || isFocused || Boolean(term.initialCommand)) ? <TerminalInstance
          key={term.id}
          tab={term as any}
          active={wsConnected}
          disableAutoFocus={!isFocused}
          wsConnected={wsConnected}
          fontSize={terminalFontSize - 1} 
          onTitleChange={(title) => handleTitleChange(term.id, title)}
          onActiveProcessesChange={(processes) => handleActiveProcessesChange?.(term.id, processes)}
          onFocus={() => { setFocusedTermId(term.id); focusTerminal(term.id); }}
          refreshTrigger={refreshTriggers?.[term.id] || 0}
          isFocusedPane={isFocused}
          fontFamily={fontFamily}
          fontWeight={fontWeight}
          accentColor={accentColor}
          themeBackground={themeBackground}
          themeForeground={themeForeground}
          onClearInitialCommand={clearInitialCommand}
          defaultShell={defaultShell}
          setDefaultShell={setDefaultShell}
          handleZoomIn={handleZoomIn}
          handleZoomOut={handleZoomOut}
          onRefreshTerminal={onRefreshTerminal}
        /> : <div className="flex h-full items-center justify-center text-xs opacity-60">Terminal renders when visible</div>}
      </div>

      {/* Card Footer (Running processes summary) */}
      <div className="grid-card-footer">
        <span>Processes:</span>
        {pids.length === 0 ? (
          <span style={{ fontStyle: 'italic', opacity: 0.6 }}>idle</span>
        ) : (
          pids.map(p => {
            const isAiAgent = p.isClaude || p.isGemini || p.isSuperagent || p.isAgy || p.isOpenCode;
            return (
              <span 
                key={p.pid} 
                className={`process-badge ${isAiAgent ? 'process-badge-special' : ''}`}
                title={`${p.name} (PID: ${p.pid}) - ${p.commandLine}`}
              >
                {p.name}
              </span>
            );
          })
        )}
      </div>
    </div>
  );
}, (prevProps, nextProps) => {
  return (
    prevProps.isFocused === nextProps.isFocused &&
    prevProps.wsConnected === nextProps.wsConnected &&
    prevProps.cardHeight === nextProps.cardHeight &&
    prevProps.displayName === nextProps.displayName &&
    prevProps.copiedTermId === nextProps.copiedTermId &&
    prevProps.terminalFontSize === nextProps.terminalFontSize &&
    prevProps.term === nextProps.term &&
    prevProps.refreshTriggers === nextProps.refreshTriggers
  );
});

export function TerminalGridTab({
  tab,
  tabs,
  setTabs,
  workspaces,
  terminalInstances,
  wsConnected,
  terminalFontSize,
  handleTitleChange,
  handleActiveProcessesChange,
  focusTerminal,
  closePane,
  setActiveTabId,
  themeBackground,
  themeForeground,
  accentColor = '#a855f7',
  fontFamily,
  fontWeight,
  refreshTriggers,
  clearInitialCommand,
  defaultShell,
  setDefaultShell,
  handleZoomIn,
  handleZoomOut,
  onRefreshTerminal
}: TerminalGridTabProps) {
  const [showConfig, setShowConfig] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [focusedTermId, setFocusedTermId] = useState<string | null>(null);
  const [confirmCloseTermId, setConfirmCloseTermId] = useState<string | null>(null);
  const [copiedTermId, setCopiedTermId] = useState<string | null>(null);
  const configRef = useRef<HTMLDivElement>(null);

  const getTerminalDisplayName = (termId: string): string => {
    const term = terminalInstances[termId];
    if (!term) return 'Terminal';
    const parentTab = tabs.find(tabNode => {
      if (tabNode.type === 'terminal' && tabNode.layout) {
        const checkNode = (node: any): boolean => {
          if (!node) return false;
          if (node.type === 'leaf') return node.terminalId === termId;
          return checkNode(node.first) || checkNode(node.second);
        };
        return checkNode(tabNode.layout);
      }
      return false;
    });
    return parentTab ? parentTab.name : term.name;
  };

  const cardHeight = tab.gridCardHeight || 290;
  const cardWidth = tab.gridCardWidth || 420;

  const handleHeightChange = (height: number) => {
    setTabs(prevTabs =>
      prevTabs.map(t => {
        if (t.id === tab.id) {
          return { ...t, gridCardHeight: height };
        }
        return t;
      })
    );
  };

  const handleWidthChange = (width: number) => {
    setTabs(prevTabs =>
      prevTabs.map(t => {
        if (t.id === tab.id) {
          return { ...t, gridCardWidth: width };
        }
        return t;
      })
    );
  };

  // Terminate/delete terminal session
  const handleCloseTerminal = (termId: string) => {
    closePane(termId);
    setTabs(prevTabs =>
      prevTabs.map(t => {
        if (t.id === tab.id) {
          const currentIds = t.gridTerminalIds || [];
          return { ...t, gridTerminalIds: currentIds.filter(id => id !== termId) };
        }
        return t;
      })
    );
  };

  // Close dropdown on click outside
  useEffect(() => {
    if (!showConfig) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (configRef.current && !configRef.current.contains(e.target as Node)) {
        setShowConfig(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [showConfig]);

  // Find all active terminal IDs across all workspace tabs
  const allActiveTerminalIds = useMemo(() => {
    const ids: string[] = [];
    tabs.forEach(t => {
      if (t.type === 'terminal' && t.layout) {
        // Recursive helper to traverse split layout tree
        const collect = (node: any) => {
          if (!node) return;
          if (node.type === 'leaf') {
            ids.push(node.terminalId);
          } else if (node.type === 'split') {
            collect(node.first);
            collect(node.second);
          }
        };
        collect(t.layout);
      }
    });
    return Array.from(new Set(ids));
  }, [tabs]);

  // Map terminal instances that are active
  const activeTerminals = useMemo(() => {
    return allActiveTerminalIds
      .map(id => terminalInstances[id])
      .filter((inst): inst is TerminalInstanceData => !!inst);
  }, [allActiveTerminalIds, terminalInstances]);

  // Get selected terminal IDs for this grid tab
  const selectedTerminalIds = useMemo(() => {
    // Persisted grids from older sessions can exceed the cap; render the first
    // MAX_GRID_TERMINALS so a stale selection cannot mount dozens of renderers.
    return (tab.gridTerminalIds || []).slice(0, MAX_GRID_TERMINALS);
  }, [tab.gridTerminalIds]);

  // Update selected terminals in tabs state
  const toggleTerminalSelection = (termId: string) => {
    setTabs(prevTabs =>
      prevTabs.map(t => {
        if (t.id !== tab.id) return t;
        const currentIds = t.gridTerminalIds || [];
        if (currentIds.includes(termId)) {
          return { ...t, gridTerminalIds: currentIds.filter(id => id !== termId) };
        }
        if (currentIds.length >= MAX_GRID_TERMINALS) return t;
        return { ...t, gridTerminalIds: [...currentIds, termId] };
      })
    );
  };

  // Helper to associate terminal to a workspace
  const getWorkspaceForPath = (path: string): WorkspaceInfo | undefined => {
    if (!path) return undefined;
    const normPath = path.toLowerCase().replace(/\\/g, '/');
    for (const ws of workspaces) {
      const normWsPath = ws.path.toLowerCase().replace(/\\/g, '/');
      if (normPath === normWsPath || normPath.startsWith(normWsPath + '/')) {
        return ws;
      }
      if (ws.worktrees) {
        for (const wt of ws.worktrees) {
          const normWtPath = wt.path.toLowerCase().replace(/\\/g, '/');
          if (normPath === normWtPath || normPath.startsWith(normWtPath + '/')) {
            return ws;
          }
        }
      }
    }
    return undefined;
  };

  // Group active terminals by workspace
  const terminalsByWorkspace = useMemo(() => {
    const groups: Record<string, { ws: WorkspaceInfo | { name: string; id: string; path: string }; terms: TerminalInstanceData[] }> = {};
    
    // Add known workspaces first
    workspaces.forEach(ws => {
      groups[ws.id] = { ws, terms: [] };
    });
    
    // Unassigned / External group
    const UNASSIGNED_ID = 'unassigned';
    groups[UNASSIGNED_ID] = { 
      ws: { name: 'External / Other', id: UNASSIGNED_ID, path: '' }, 
      terms: [] 
    };

    activeTerminals.forEach(term => {
      const ws = getWorkspaceForPath(term.cwd);
      const targetGroup = ws ? groups[ws.id] : groups[UNASSIGNED_ID];
      if (targetGroup) {
        targetGroup.terms.push(term);
      }
    });

    // Remove empty groups (except when we want to display all workspaces)
    return Object.fromEntries(
      Object.entries(groups).filter(([_, group]) => group.terms.length > 0)
    );
  }, [activeTerminals, workspaces]);

  // Filtered active terminals based on search query
  const filteredWorkspaces = useMemo(() => {
    if (!searchQuery) return terminalsByWorkspace;
    
    const query = searchQuery.toLowerCase();
    const result: typeof terminalsByWorkspace = {};

    Object.entries(terminalsByWorkspace).forEach(([wsId, group]) => {
      const matchedTerms = group.terms.filter(
        t => t.name.toLowerCase().includes(query) || 
             t.cwd.toLowerCase().includes(query) || 
             t.shellType.toLowerCase().includes(query)
      );
      if (matchedTerms.length > 0 || group.ws.name.toLowerCase().includes(query)) {
        result[wsId] = {
          ws: group.ws,
          terms: matchedTerms.length > 0 ? matchedTerms : group.terms
        };
      }
    });

    return result;
  }, [terminalsByWorkspace, searchQuery]);

  // Go to full terminal tab view
  const handleFocusFullTab = (termId: string) => {
    // Find tab containing this terminal
    const targetTab = tabs.find(t => {
      if (t.type === 'terminal' && t.layout) {
        const checkNode = (node: any): boolean => {
          if (!node) return false;
          if (node.type === 'leaf') return node.terminalId === termId;
          return checkNode(node.first) || checkNode(node.second);
        };
        return checkNode(t.layout);
      }
      return false;
    });

    if (targetTab) {
      // Focus terminal inside tab
      focusTerminal(termId);
      setActiveTabId(targetTab.id);
    }
  };

  // Pre-select focused terminal in grid when component mounts or selection changes
  useEffect(() => {
    if (selectedTerminalIds.length > 0) {
      if (!focusedTermId || !selectedTerminalIds.includes(focusedTermId)) {
        setFocusedTermId(selectedTerminalIds[0]);
      }
    } else {
      setFocusedTermId(null);
    }
  }, [selectedTerminalIds, focusedTermId]);

  return (
    <div className="grid-tab-container">

      {/* Header Area */}
      <div className="grid-tab-header">
        <div className="grid-header-left">
          <div className="grid-title-row">
            <span className="grid-title-text">Terminal Grid Monitor</span>
            <span className="grid-count-badge">
              {selectedTerminalIds.length} / {activeTerminals.length} Running
            </span>
          </div>
          <span className="grid-subtitle">
            Monitor and interact with terminal instances across workspaces in real time.
          </span>
        </div>

        <div className="grid-header-right" ref={configRef}>
          <button 
            className="grid-config-btn"
            onClick={() => setShowConfig(!showConfig)}
            title="Configure terminals shown in grid"
          >
            <LayoutGrid size={13} />
            <span>Select Terminals ({selectedTerminalIds.length}/{MAX_GRID_TERMINALS})</span>
            <ChevronDown size={11} style={{ transform: showConfig ? 'rotate(180deg)' : 'rotate(0)', transition: 'transform 0.15s' }} />
          </button>

          {showConfig && (
            <div className="grid-config-dropdown">
              <div className="dropdown-size-section">
                <div className="size-slider-row">
                  <span className="size-label">Card Width: {cardWidth}px</span>
                  <input 
                    type="range" 
                    min="280" 
                    max="800" 
                    step="10"
                    value={cardWidth} 
                    onChange={(e) => handleWidthChange(parseInt(e.target.value, 10))}
                    className="size-slider"
                  />
                </div>
                <div className="size-slider-row" style={{ marginTop: '8px' }}>
                  <span className="size-label">Card Height: {cardHeight}px</span>
                  <input 
                    type="range" 
                    min="180" 
                    max="600" 
                    step="10"
                    value={cardHeight} 
                    onChange={(e) => handleHeightChange(parseInt(e.target.value, 10))}
                    className="size-slider"
                  />
                </div>
              </div>
              <div style={{ height: '1px', background: 'var(--border-color)' }} />
              <div className="dropdown-search-wrapper">
                <Search size={12} style={{ color: 'var(--text-muted)' }} />
                <input 
                  type="text" 
                  className="dropdown-search-input"
                  placeholder="Search terminals..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              <div className="dropdown-list">
                {Object.keys(filteredWorkspaces).length === 0 ? (
                  <div style={{ padding: '20px 10px', textAlign: 'center', fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                    No running terminals found matching query.
                  </div>
                ) : (
                  Object.entries(filteredWorkspaces).map(([wsId, group]) => (
                    <div key={wsId} className="dropdown-ws-group">
                      <div className="dropdown-ws-header">
                        <Folder size={10} style={{ color: 'var(--color-primary)', marginRight: '4px' }} />
                        <span>{group.ws.name}</span>
                      </div>
                      {group.terms.map(t => {
                        const isChecked = selectedTerminalIds.includes(t.id);
                        const parentTab = tabs.find(tabNode => {
                          if (tabNode.type === 'terminal' && tabNode.layout) {
                            const checkNode = (node: any): boolean => {
                              if (!node) return false;
                              if (node.type === 'leaf') return node.terminalId === t.id;
                              return checkNode(node.first) || checkNode(node.second);
                            };
                            return checkNode(tabNode.layout);
                          }
                          return false;
                        });
                        const displayName = parentTab ? parentTab.name : t.name;
                        const atCapacity = !isChecked && selectedTerminalIds.length >= MAX_GRID_TERMINALS;

                        return (
                          <div 
                            key={t.id} 
                            className="dropdown-item"
                            style={atCapacity ? { opacity: 0.45, cursor: 'not-allowed' } : undefined}
                            title={atCapacity ? `Grid limit is ${MAX_GRID_TERMINALS} terminals - uncheck one first.` : undefined}
                            onClick={() => { if (!atCapacity) toggleTerminalSelection(t.id); }}
                          >
                            <div className="dropdown-item-left">
                              <div className={`custom-checkbox ${isChecked ? 'checked' : ''}`}>
                                {isChecked && <Check size={10} className="custom-checkbox-tick" strokeWidth={3} />}
                              </div>
                              <span className="dropdown-term-name" title={displayName}>{displayName}</span>
                            </div>
                            <span className="dropdown-term-shell">{t.shellType}</span>
                          </div>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Grid Content */}
      <div className="grid-tab-content">
        {selectedTerminalIds.length === 0 ? (
          <div className="grid-empty-container">
            <div className="grid-empty-icon-glow">
              <LayoutGrid size={24} />
            </div>
            <h3 className="grid-empty-title">Grid Monitor is Empty</h3>
            <p className="grid-empty-text">
              Configure this monitor by checking active terminals from the dropdown above, or select from the running list below to start.
            </p>

            {activeTerminals.length > 0 && (
              <div className="empty-suggestions">
                <div className="suggestions-title">Currently Running Terminals</div>
                {activeTerminals.map(t => {
                  const ws = getWorkspaceForPath(t.cwd);
                  const parentTab = tabs.find(tabNode => {
                    if (tabNode.type === 'terminal' && tabNode.layout) {
                      const checkNode = (node: any): boolean => {
                        if (!node) return false;
                        if (node.type === 'leaf') return node.terminalId === t.id;
                        return checkNode(node.first) || checkNode(node.second);
                      };
                      return checkNode(tabNode.layout);
                    }
                    return false;
                  });
                  const displayName = parentTab ? parentTab.name : t.name;

                  return (
                    <div 
                      key={t.id}
                      className="suggestion-item"
                      onClick={() => toggleTerminalSelection(t.id)}
                    >
                      <div className="suggestion-details">
                        <TerminalIcon size={12} style={{ color: 'var(--text-muted)' }} />
                        <span className="suggestion-name" title={displayName}>{displayName}</span>
                        <span className="suggestion-ws">({ws?.name || 'External'})</span>
                      </div>
                      <Plus size={12} style={{ color: 'var(--color-primary)' }} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="terminal-grid-layout" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${cardWidth}px), 1fr))` }}>
            {selectedTerminalIds.map(termId => {
              const term = terminalInstances[termId];
              if (!term) return null;

              const isFocused = focusedTermId === termId;

              const parentTab = tabs.find(tabNode => {
                if (tabNode.type === 'terminal' && tabNode.layout) {
                  const checkNode = (node: any): boolean => {
                    if (!node) return false;
                    if (node.type === 'leaf') return node.terminalId === termId;
                    return checkNode(node.first) || checkNode(node.second);
                  };
                  return checkNode(tabNode.layout);
                }
                return false;
              });
              const displayName = parentTab ? parentTab.name : term.name;

              return (
                <TerminalCard
                  key={termId}
                  termId={termId}
                  term={term}
                  isFocused={isFocused}
                  wsConnected={wsConnected}
                  cardHeight={cardHeight}
                  displayName={displayName}
                  copiedTermId={copiedTermId}
                  setCopiedTermId={setCopiedTermId}
                  setFocusedTermId={setFocusedTermId}
                  focusTerminal={focusTerminal}
                  toggleTerminalSelection={toggleTerminalSelection}
                  setConfirmCloseTermId={setConfirmCloseTermId}
                  handleFocusFullTab={handleFocusFullTab}
                  terminalFontSize={terminalFontSize}
                  handleTitleChange={handleTitleChange}
                  handleActiveProcessesChange={handleActiveProcessesChange}
                  refreshTriggers={refreshTriggers}
                  fontFamily={fontFamily}
                  fontWeight={fontWeight}
                  accentColor={accentColor}
                  themeBackground={themeBackground}
                  themeForeground={themeForeground}
                  clearInitialCommand={clearInitialCommand}
                  defaultShell={defaultShell}
                  setDefaultShell={setDefaultShell}
                  handleZoomIn={handleZoomIn}
                  handleZoomOut={handleZoomOut}
                  onRefreshTerminal={onRefreshTerminal}
                  getWorkspaceForPath={getWorkspaceForPath}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Confirmation Modal */}
      {confirmCloseTermId && (
        <div className="grid-modal-overlay" onClick={() => setConfirmCloseTermId(null)}>
          <div className="grid-modal-container" onClick={(e) => e.stopPropagation()}>
            <h3 className="grid-modal-title">Terminate Terminal?</h3>
            <p className="grid-modal-text">
              Are you sure you want to completely close and terminate <strong>{getTerminalDisplayName(confirmCloseTermId)}</strong>? 
              This will kill the terminal process and all running programs inside it.
            </p>
            <div className="grid-modal-actions">
              <button 
                className="grid-modal-btn grid-modal-btn-cancel"
                onClick={() => setConfirmCloseTermId(null)}
              >
                Cancel
              </button>
              <button 
                className="grid-modal-btn grid-modal-btn-confirm"
                onClick={() => {
                  if (confirmCloseTermId) {
                    handleCloseTerminal(confirmCloseTermId);
                    setConfirmCloseTermId(null);
                  }
                }}
              >
                Terminate
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
