import { STUDIO_DISPLAY_NAME } from "../services/studioBranding";
import { useState, useEffect, useCallback, useRef } from 'react';
import { wsManager } from '../services/websocket';
import { normalizeShellType, getWorkspaceShell } from '../utils/shellUtils';

export interface WorktreeInfo {
  path: string;
  commit: string;
  branch?: string;
  isMain: boolean;
  isDirty?: boolean;
  dirtyCount?: number;
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  path: string;
  isGit: boolean;
  worktrees: WorktreeInfo[];
  branches?: string[];
  defaultShell?: string;
}

export interface ActiveProcessSummary {
  pid: number;
  ppid: number;
  name: string;
  commandLine: string;
  isClaude: boolean;
  isGemini: boolean;
  isCursor: boolean;
  isSuperagent: boolean;
  isAgy: boolean;
  isOpenCode: boolean;
}

export interface TerminalInstanceData {
  id: string;
  name: string;
  initialName?: string;
  cwd: string;
  shellType: string;
  activeProcesses?: ActiveProcessSummary[];
  initialCommand?: string;
}

export type SplitLayoutNode =
  | {
      type: 'leaf';
      terminalId: string;
    }
  | {
      type: 'split';
      direction: 'horizontal' | 'vertical';
      first: SplitLayoutNode;
      second: SplitLayoutNode;
      firstSize?: number;
      secondSize?: number;
    };

export interface TabData {
  id: string;
  name: string;
  type: 'terminal' | 'file' | 'diff' | 'grid' | 'browser' | 'agent' | 'studio'; // persisted 'motion' tab types are migrated on hydration
  filePath?: string;
  url?: string;
  // For 'diff' type tabs
  commitHash?: string; // 'WORKTREE' for working-tree diffs
  worktreePath?: string; // for working-tree diff scoping
  compareWithWorktree?: boolean;
  layout?: SplitLayoutNode;
  focusedTerminalId?: string;
  workspaceId?: string;
  gridTerminalIds?: string[];
  gridCardHeight?: number;
  gridCardWidth?: number;
  isDetached?: boolean;
}

/** Maps workspaceId → last active tabId for that workspace */
export type WorkspaceActiveTabMap = Record<string, string>;

// ── Helper functions for Tree operations ───────────────────

export function getTerminalIds(node: SplitLayoutNode): string[] {
  if (node.type === 'leaf') return [node.terminalId];
  return [...getTerminalIds(node.first), ...getTerminalIds(node.second)];
}

// Trailing-edge debounced callback. Coalesces rapid calls (e.g. resize-driven
// state updates) into a single trailing invocation after `delayMs` of quiet.
// Used to throttle localStorage writes that would otherwise churn GC on every
// state change with multi-MB serialized payloads.
function useDebouncedCallback<T extends (...args: never[]) => void>(
  fn: T,
  delayMs: number
): T {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  }, [fn]);

  return useCallback((...args: never[]) => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      fnRef.current(...args);
    }, delayMs);
  }, [delayMs]) as T;
}

export function splitLeaf(
  node: SplitLayoutNode,
  targetId: string,
  direction: 'horizontal' | 'vertical',
  newId: string
): SplitLayoutNode {
  if (node.type === 'leaf') {
    if (node.terminalId === targetId) {
      return {
        type: 'split',
        direction,
        first: { type: 'leaf', terminalId: targetId },
        second: { type: 'leaf', terminalId: newId },
        firstSize: 50,
        secondSize: 50
      };
    }
    return node;
  }
  return {
    ...node,
    first: splitLeaf(node.first, targetId, direction, newId),
    second: splitLeaf(node.second, targetId, direction, newId)
  };
}

export function removeLeaf(node: SplitLayoutNode, targetId: string): SplitLayoutNode | null {
  if (node.type === 'leaf') {
    if (node.terminalId === targetId) return null;
    return node;
  }
  if (node.first.type === 'leaf' && node.first.terminalId === targetId) {
    return node.second;
  }
  if (node.second.type === 'leaf' && node.second.terminalId === targetId) {
    return node.first;
  }
  const newFirst = removeLeaf(node.first, targetId);
  const newSecond = removeLeaf(node.second, targetId);
  if (newFirst === null) return newSecond;
  if (newSecond === null) return newFirst;
  return {
    ...node,
    first: newFirst,
    second: newSecond
  };
}

// ── Hook Implementation ────────────────────────────────────

export function useTerminals(workspaces: WorkspaceInfo[], onTerminalOpen?: () => void) {
  const [terminalFontSize, setTerminalFontSize] = useState<number>(() => {
    const isMobileOrTablet = typeof window !== 'undefined' && (window.innerWidth <= 1024 || ('ontouchstart' in window && window.innerWidth < 1280));
    const storageKey = isMobileOrTablet ? 'tline-mobile-font-size' : 'tline-terminal-font-size-v2';
    const saved = localStorage.getItem(storageKey);
    if (saved) return parseInt(saved, 10);
    return isMobileOrTablet ? 9 : 12;
  });

  const [refreshTriggers, setRefreshTriggers] = useState<Record<string, number>>({});

  const [tabs, setTabs] = useState<TabData[]>(() => {
    try {
      const savedTabs = localStorage.getItem('tline-tabs-v2');
      if (savedTabs) {
        const parsed: TabData[] = JSON.parse(savedTabs);
        return parsed.map(t => {
          if ((t.type as string) === 'motion') return { ...t, type: 'studio' as const, name: STUDIO_DISPLAY_NAME };
          if (t.type === 'grid' && !t.gridTerminalIds) {
            return { ...t, gridTerminalIds: [] };
          }
          if (t.type === 'browser' && t.url) {
            if (t.url.startsWith('http://localhost:3000')) {
              t.url = t.url.replace('http://localhost:3000', 'http://localhost:4333');
            } else if (t.url.startsWith('http://127.0.0.1:3000')) {
              t.url = t.url.replace('http://127.0.0.1:3000', 'http://localhost:4333');
            }
          }
          return t;
        });
      }

      // Migration: load old tline-terminals
      const oldSaved = localStorage.getItem('tline-terminals');
      if (oldSaved) {
        const oldTabs: any[] = JSON.parse(oldSaved);
        return oldTabs.map(t => {
          if (t.type === 'file') {
            return { id: t.id, name: t.name, type: 'file', filePath: t.filePath };
          } else {
            return {
              id: t.id,
              name: t.name,
              type: 'terminal',
              layout: { type: 'leaf', terminalId: t.id },
              focusedTerminalId: t.id
            };
          }
        });
      }
      return [];
    } catch {
      return [];
    }
  });

  const [terminalInstances, setTerminalInstances] = useState<Record<string, TerminalInstanceData>>(() => {
    try {
      const savedInstances = localStorage.getItem('tline-terminal-instances-v2');
      if (savedInstances) return JSON.parse(savedInstances);

      // Migration from old terminals
      const oldSaved = localStorage.getItem('tline-terminals');
      if (oldSaved) {
        const oldTabs: any[] = JSON.parse(oldSaved);
        const instances: Record<string, TerminalInstanceData> = {};
        oldTabs.forEach(t => {
          if (t.type !== 'file') {
            instances[t.id] = {
              id: t.id,
              name: t.name,
              initialName: t.name,
              cwd: t.cwd || '',
              shellType: t.shellType || 'powershell'
            };
          }
        });
        return instances;
      }
      return {};
    } catch {
      return {};
    }
  });

  const [activeTabId, setActiveTabId] = useState<string>(() => {
    return localStorage.getItem('tline-active-tab-id') || '';
  });

  const [defaultShell, setDefaultShellState] = useState<string>(() => {
    try {
      return localStorage.getItem('tline-default-shell') || 'powershell';
    } catch {
      return 'powershell';
    }
  });

  const setDefaultShell = useCallback((val: string) => {
    setDefaultShellState(val);
    try {
      localStorage.setItem('tline-default-shell', val);
    } catch {}
  }, []);

  const [workspaceActiveTab, setWorkspaceActiveTabState] = useState<WorkspaceActiveTabMap>(() => {
    try {
      const saved = localStorage.getItem('tline-workspace-active-tab');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const setWorkspaceActiveTab = useCallback((wsId: string, tabId: string) => {
    setWorkspaceActiveTabState(prev => {
      const next = { ...prev, [wsId]: tabId };
      localStorage.setItem('tline-workspace-active-tab', JSON.stringify(next));
      return next;
    });
  }, []);

  const isSyncingTabsRef = useRef(false);
  const isSyncingInstancesRef = useRef(false);

  // Debounced persistence: writes to localStorage with multi-MB JSON payloads
  // cause GC churn on every state change. Coalesce to 500ms trailing edge so
  // rapid bursts (resize storms, output batches) trigger only one write.
  const persistTabs = useDebouncedCallback((tabsToPersist: typeof tabs) => {
    try {
      localStorage.setItem('tline-tabs-v2', JSON.stringify(tabsToPersist));
    } catch (e) {
      console.error('Failed to persist tabs:', e);
    }
  }, 500);

  const persistInstances = useDebouncedCallback(
    (instancesToPersist: Record<string, TerminalInstanceData>) => {
      try {
        // Metadata-only persistence: TerminalInstanceData has no output
        // history field, but we still pass it through a whitelist to guard
        // against accidental future field additions growing the payload.
        const metadata: Record<string, TerminalInstanceData> = {};
        for (const [id, inst] of Object.entries(instancesToPersist)) {
          metadata[id] = {
            id: inst.id,
            name: inst.name,
            initialName: inst.initialName,
            cwd: inst.cwd,
            shellType: inst.shellType,
            activeProcesses: inst.activeProcesses,
            initialCommand: inst.initialCommand,
          };
        }
        localStorage.setItem('tline-terminal-instances-v2', JSON.stringify(metadata));
      } catch (e) {
        console.error('Failed to persist terminal instances:', e);
      }
    },
    500
  );

  useEffect(() => {
    if (isSyncingTabsRef.current) {
      isSyncingTabsRef.current = false;
      return;
    }
    persistTabs(tabs);
  }, [tabs, persistTabs]);

  useEffect(() => {
    if (isSyncingInstancesRef.current) {
      isSyncingInstancesRef.current = false;
      return;
    }
    persistInstances(terminalInstances);
  }, [terminalInstances, persistInstances]);

  // A hard reload can occur before the trailing 500ms persistence timer.
  // Save the latest tab and PTY metadata on pagehide without terminating PTYs.
  const latestTabsRef = useRef(tabs);
  const latestInstancesRef = useRef(terminalInstances);
  latestTabsRef.current = tabs;
  latestInstancesRef.current = terminalInstances;
  useEffect(() => {
    const flushForNavigation = () => {
      try {
        localStorage.setItem('tline-tabs-v2', JSON.stringify(latestTabsRef.current));
        const snapshot: Record<string, TerminalInstanceData> = {};
        for (const [id, inst] of Object.entries(latestInstancesRef.current)) {
          snapshot[id] = {
            id: inst.id, name: inst.name, initialName: inst.initialName,
            cwd: inst.cwd, shellType: inst.shellType,
            activeProcesses: inst.activeProcesses, initialCommand: inst.initialCommand
          };
        }
        localStorage.setItem('tline-terminal-instances-v2', JSON.stringify(snapshot));
      } catch (error) {
        console.warn('Failed to persist terminal metadata on reload:', error);
      }
    };
    window.addEventListener('pagehide', flushForNavigation);
    return () => window.removeEventListener('pagehide', flushForNavigation);
  }, []);

  useEffect(() => {
    localStorage.setItem('tline-active-tab-id', activeTabId);
  }, [activeTabId]);

  useEffect(() => {
    const isMobileOrTablet = typeof window !== 'undefined' && (window.innerWidth <= 1024 || ('ontouchstart' in window && window.innerWidth < 1280));
    const storageKey = isMobileOrTablet ? 'tline-mobile-font-size' : 'tline-terminal-font-size-v2';
    localStorage.setItem(storageKey, terminalFontSize.toString());
  }, [terminalFontSize]);

  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'tline-tabs-v2' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          setTabs(prev => {
            if (JSON.stringify(prev) !== JSON.stringify(parsed)) {
              isSyncingTabsRef.current = true;
              return parsed;
            }
            return prev;
          });
        } catch (err) {
          console.error(err);
        }
      }
      if (e.key === 'tline-terminal-instances-v2' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          setTerminalInstances(prev => {
            if (JSON.stringify(prev) !== JSON.stringify(parsed)) {
              isSyncingInstancesRef.current = true;
              return parsed;
            }
            return prev;
          });
        } catch (err) {
          console.error(err);
        }
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  const handleZoomIn = useCallback(() => {
    setTerminalFontSize(prev => Math.min(prev + 1, 24));
  }, []);

  const handleZoomOut = useCallback(() => {
    setTerminalFontSize(prev => Math.max(prev - 1, 5));
  }, []);

  const handleZoomReset = useCallback(() => {
    const isMobileOrTablet = typeof window !== 'undefined' && (window.innerWidth <= 1024 || ('ontouchstart' in window && window.innerWidth < 1280));
    setTerminalFontSize(isMobileOrTablet ? 9 : 12);
  }, []);

  const findWorkspaceIdForPath = useCallback((path: string): string | undefined => {
    if (!path) return undefined;
    const normPath = path.toLowerCase().replace(/\\/g, '/');
    for (const ws of workspaces) {
      const normWsPath = ws.path.toLowerCase().replace(/\\/g, '/');
      if (normPath === normWsPath || normPath.startsWith(normWsPath + '/')) {
        return ws.id;
      }
      if (ws.worktrees) {
        for (const wt of ws.worktrees) {
          const normWtPath = wt.path.toLowerCase().replace(/\\/g, '/');
          if (normPath === normWtPath || normPath.startsWith(normWtPath + '/')) {
            return ws.id;
          }
        }
      }
    }
    return undefined;
  }, [workspaces]);

  // Automatically resolve/heal workspaceId for tabs when workspaces are loaded
  useEffect(() => {
    if (workspaces.length === 0 || tabs.length === 0) return;

    let changed = false;
    const updatedTabs = tabs.map(tab => {
      if (tab.workspaceId) {
        const exists = workspaces.some(w => w.id === tab.workspaceId);
        if (exists) return tab;
      }

      let targetPath = '';
      if (tab.type === 'file' && tab.filePath) {
        targetPath = tab.filePath;
      } else if (tab.type === 'terminal' && tab.layout) {
        const termIds = getTerminalIds(tab.layout);
        for (const id of termIds) {
          const inst = terminalInstances[id];
          if (inst && inst.cwd) {
            targetPath = inst.cwd;
            break;
          }
        }
      }

      if (targetPath) {
        const wsId = findWorkspaceIdForPath(targetPath);
        if (wsId && wsId !== tab.workspaceId) {
          changed = true;
          return { ...tab, workspaceId: wsId };
        }
      }
      return tab;
    });

    if (changed) {
      setTabs(updatedTabs);
    }
  }, [workspaces, tabs, terminalInstances, findWorkspaceIdForPath]);

  const openTerminal = useCallback((
    name: string, 
    cwd: string, 
    shellType?: string, 
    initialCommand?: string, 
    gridOption: 'new' | string | boolean = false
  ) => {
    const tabId = `tab-${Date.now()}`;
    const termId = `term-${Date.now()}`;
    const wsOverride = getWorkspaceShell(cwd || '');
    const activeShell = normalizeShellType(shellType || wsOverride || defaultShell);
    
    let tabName = name;
    if (name === 'Shell' && cwd) {
      const matchedWorkspace = workspaces.find(w => w.path === cwd);
      if (matchedWorkspace) {
        tabName = `Shell (${matchedWorkspace.name})`;
      }
    }

    const newInstance: TerminalInstanceData = {
      id: termId,
      name: tabName,
      initialName: tabName,
      cwd,
      shellType: activeShell,
      initialCommand
    };

    // Determine target grid tab if applicable
    let targetGridTab: TabData | undefined = undefined;
    const activeTab = tabs.find(t => t.id === activeTabId);

    if (typeof gridOption === 'string' && gridOption !== 'new') {
      // User targeted a specific grid tab ID
      targetGridTab = tabs.find(t => t.id === gridOption && t.type === 'grid');
    } else if (gridOption === true && activeTab && activeTab.type === 'grid') {
      // Auto-append: use currently active tab if it's a grid
      targetGridTab = activeTab;
    }

    if (targetGridTab) {
      setTerminalInstances(prev => ({ ...prev, [termId]: newInstance }));
      setTabs(prev => prev.map(t => {
        if (t.id === targetGridTab!.id) {
          const currentIds = t.gridTerminalIds || [];
          return { ...t, gridTerminalIds: [...currentIds, termId] };
        }
        return t;
      }));
      setActiveTabId(targetGridTab.id);
      onTerminalOpen?.();
      return;
    }

    const wsId = findWorkspaceIdForPath(cwd);

    if (gridOption === 'new' || gridOption === true) {
      // Force grid tab creation
      let gridName = 'Terminal Grid';
      if (cwd) {
        const matchedWorkspace = workspaces.find(w => w.path === cwd);
        if (matchedWorkspace) {
          gridName = `Grid (${matchedWorkspace.name})`;
        }
      }

      const newTab: TabData = {
        id: tabId,
        name: gridName,
        type: 'grid',
        gridTerminalIds: [termId],
        workspaceId: wsId
      };

      setTerminalInstances(prev => ({ ...prev, [termId]: newInstance }));
      setTabs(prev => [...prev, newTab]);
      setActiveTabId(tabId);
      onTerminalOpen?.();
    } else {
      // Default: Create a normal fullscreen terminal tab
      const newTab: TabData = {
        id: tabId,
        name: tabName,
        type: 'terminal',
        layout: { type: 'leaf', terminalId: termId },
        focusedTerminalId: termId,
        workspaceId: wsId
      };

      setTerminalInstances(prev => ({ ...prev, [termId]: newInstance }));
      setTabs(prev => [...prev, newTab]);
      setActiveTabId(tabId);
      onTerminalOpen?.();
    }
  }, [defaultShell, workspaces, onTerminalOpen, findWorkspaceIdForPath, tabs, activeTabId]);

  const openFileTab = useCallback((filePath: string, name: string, fallbackWsId?: string) => {
    const normNew = filePath.toLowerCase().replace(/\\/g, '/');
    const existing = tabs.find(
      t => t.type === 'file' && t.filePath && t.filePath.toLowerCase().replace(/\\/g, '/') === normNew
    );
    if (existing) {
      setActiveTabId(existing.id);
      onTerminalOpen?.();
      return;
    }

    const tabId = `file-${Date.now()}`;
    const wsId = findWorkspaceIdForPath(filePath) || fallbackWsId;

    const newTab: TabData = {
      id: tabId,
      name,
      type: 'file',
      filePath,
      workspaceId: wsId
    };

    setTabs(prev => [...prev, newTab]);
    setActiveTabId(tabId);
    onTerminalOpen?.();
  }, [tabs, onTerminalOpen, findWorkspaceIdForPath]);

  const openDiffTab = useCallback((commitHash: string, filePath: string, workspaceId: string, worktreePath?: string, compareWithWorktree = false) => {
    const fileName = filePath.split(/[/\\]/).pop() ?? filePath;
    const isWorkingTree = commitHash === 'WORKTREE';
    const tabName = isWorkingTree
      ? `\u0394 ${fileName} (changes)`
      : compareWithWorktree
        ? `\u0394 ${fileName} (vs worktree)`
        : `\u0394 ${fileName} (${commitHash.slice(0, 7)})`;

    // Reuse existing tab for same commit+file (or same working-tree+file)
    const existing = tabs.find(
      t => t.type === 'diff' &&
           t.commitHash === commitHash &&
           t.filePath === filePath &&
           t.worktreePath === (worktreePath ?? undefined) &&
           t.compareWithWorktree === compareWithWorktree
    );
    if (existing) {
      setActiveTabId(existing.id);
      onTerminalOpen?.();
      return;
    }

    const tabId = `diff-${Date.now()}`;
    const newTab: TabData = {
      id: tabId,
      name: tabName,
      type: 'diff',
      filePath,
      commitHash,
      worktreePath: worktreePath ?? undefined,
      compareWithWorktree,
      workspaceId
    };

    setTabs(prev => [...prev, newTab]);
    setActiveTabId(tabId);
    onTerminalOpen?.();
  }, [tabs, onTerminalOpen]);
  const openBrowserTab = useCallback((url: string, name = 'Preview', workspaceId?: string) => {
    const tabId = `browser-${Date.now()}`;
    const browserTabs = tabs.filter(t => t.type === 'browser');
    const tabName = browserTabs.length > 0 ? `${name} ${browserTabs.length + 1}` : name;

    const newTab: TabData = {
      id: tabId,
      name: tabName,
      type: 'browser',
      url,
      workspaceId
    };

    setTabs(prev => [...prev, newTab]);
    setActiveTabId(tabId);
    onTerminalOpen?.();
  }, [tabs, onTerminalOpen]);
  const openAgentTab = useCallback((workspaceId?: string) => {
    // Enforce one agent tab per workspace: reuse existing tab for the same workspace
    setTabs(prev => {
      const existingAgentTab = prev.find(
        t => t.type === 'agent' && !t.isDetached && t.workspaceId === workspaceId
      );
      if (existingAgentTab) {
        // Switch to the existing agent tab for this workspace
        setActiveTabId(existingAgentTab.id);
        onTerminalOpen?.();
        return prev;
      }
      // No agent tab for this workspace yet, create one
      const tabId = `agent-${Date.now()}`;
      const newTab: TabData = {
        id: tabId,
        name: 'SuperAgent Chat',
        type: 'agent',
        workspaceId
      };
      setActiveTabId(tabId);
      onTerminalOpen?.();
      return [...prev, newTab];
    });
  }, [onTerminalOpen]);
  const openStudioTab = useCallback((workspaceId?: string) => {
    if (!workspaceId) return;
    setTabs(prev => {
      const existing = prev.find(tab => tab.type === 'studio' && tab.workspaceId === workspaceId && !tab.isDetached);
      if (existing) {
        setActiveTabId(existing.id);
        onTerminalOpen?.();
        return prev;
      }
      const id = 'studio-' + Date.now();
      setActiveTabId(id);
      onTerminalOpen?.();
      return [...prev, { id, name: STUDIO_DISPLAY_NAME, type: 'studio', workspaceId }];
    });
  }, [onTerminalOpen]);

  const closeTerminal = useCallback((tabId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();

    setTabs(prev => {
      const targetTab = prev.find(t => t.id === tabId);
      const targetWorkspaceId = targetTab ? targetTab.workspaceId : undefined;

      if (targetTab) {
        if (targetTab.type === 'terminal' && targetTab.layout) {
          const termIds = getTerminalIds(targetTab.layout);
          termIds.forEach(id => {
            wsManager.unsubscribe(id);
          });
          setTerminalInstances(prevInstances => {
            const next = { ...prevInstances };
            termIds.forEach(id => delete next[id]);
            return next;
          });
        } else if (targetTab.type === 'browser') {
          fetch(`/api/preview-proxy/purge-tab/${encodeURIComponent(tabId)}`, { method: 'DELETE' }).catch(() => {});
        }
      }

      const filtered = prev.filter(t => t.id !== tabId);
      if (activeTabId === tabId) {
        const sameWorkspaceTabs = filtered.filter(t => t.workspaceId === targetWorkspaceId);
        if (sameWorkspaceTabs.length > 0) {
          // Find the index of the closed tab in the original list to select a smart next tab
          const originalWorkspaceTabs = prev.filter(t => t.workspaceId === targetWorkspaceId);
          const closedIdx = originalWorkspaceTabs.findIndex(t => t.id === tabId);
          if (closedIdx !== -1 && originalWorkspaceTabs.length > 1) {
            const nextActiveIdx = closedIdx < originalWorkspaceTabs.length - 1 ? closedIdx : closedIdx - 1;
            const nextTab = sameWorkspaceTabs[nextActiveIdx];
            if (nextTab) {
              setActiveTabId(nextTab.id);
            } else {
              setActiveTabId(sameWorkspaceTabs[sameWorkspaceTabs.length - 1].id);
            }
          } else {
            setActiveTabId(sameWorkspaceTabs[sameWorkspaceTabs.length - 1].id);
          }
        } else {
          setActiveTabId('');
        }
      }
      return filtered;
    });
  }, [activeTabId, setActiveTabId]);

  const closePane = useCallback((terminalId: string) => {
    setTabs(prevTabs => {
      const targetTab = prevTabs.find(t => {
        if (t.type === 'terminal' && t.layout) {
          return getTerminalIds(t.layout).includes(terminalId);
        }
        return false;
      });

      if (!targetTab) return prevTabs;

      wsManager.unsubscribe(terminalId);
      setTerminalInstances(prev => {
        const next = { ...prev };
        delete next[terminalId];
        return next;
      });

      if (targetTab.layout?.type === 'leaf') {
        // If it's the only pane in the tab, close the entire tab
        const filtered = prevTabs.filter(t => t.id !== targetTab.id);
        if (activeTabId === targetTab.id) {
          const sameWorkspaceTabs = filtered.filter(t => t.workspaceId === targetTab.workspaceId);
          if (sameWorkspaceTabs.length > 0) {
            setActiveTabId(sameWorkspaceTabs[sameWorkspaceTabs.length - 1].id);
          } else {
            setActiveTabId('');
          }
        }
        return filtered;
      }

      // If it's part of a split layout, remove the leaf node
      const nextLayout = removeLeaf(targetTab.layout!, terminalId);
      const remainingIds = nextLayout ? getTerminalIds(nextLayout) : [];
      const nextFocused = remainingIds[0] || '';

      const updatedTabs = prevTabs.map(t => {
        if (t.id === targetTab.id) {
          // Also sync tab title to the newly focused terminal pane
          const focusedInst = terminalInstances[nextFocused];
          return {
            ...t,
            layout: nextLayout || undefined,
            focusedTerminalId: nextFocused,
            name: focusedInst ? focusedInst.name : t.name
          };
        }
        return t;
      });

      return updatedTabs;
    });
  }, [activeTabId, setActiveTabId, terminalInstances]);

  const splitFocusedTerminal = useCallback((direction: 'horizontal' | 'vertical') => {
    setTabs(prevTabs => {
      const activeTab = prevTabs.find(t => t.id === activeTabId);
      if (!activeTab || activeTab.type !== 'terminal' || !activeTab.focusedTerminalId) return prevTabs;

      const focusedId = activeTab.focusedTerminalId;
      const focusedInstance = terminalInstances[focusedId];
      if (!focusedInstance) return prevTabs;

      const newTermId = `term-${Date.now()}`;
      const newInstance: TerminalInstanceData = {
        id: newTermId,
        name: focusedInstance.initialName || focusedInstance.name,
        initialName: focusedInstance.initialName || focusedInstance.name,
        cwd: focusedInstance.cwd,
        shellType: focusedInstance.shellType
      };

      setTerminalInstances(prev => ({ ...prev, [newTermId]: newInstance }));
      
      return prevTabs.map(t => {
        if (t.id === activeTabId && t.layout) {
          const nextLayout = splitLeaf(t.layout, focusedId, direction, newTermId);
          return {
            ...t,
            layout: nextLayout,
            focusedTerminalId: newTermId
          };
        }
        return t;
      });
    });
  }, [activeTabId, terminalInstances]);

  const focusTerminal = useCallback((terminalId: string) => {
    setTabs(prev => {
      const activeTab = prev.find(t => t.id === activeTabId);
      
      const tabContainsTerminal = (t: TabData) => {
        if (t.type === 'terminal' && t.layout) {
          return getTerminalIds(t.layout).includes(terminalId);
        }
        if (t.type === 'grid') {
          return t.gridTerminalIds?.includes(terminalId);
        }
        return false;
      };

      let targetTabId = activeTabId;
      if (activeTab && tabContainsTerminal(activeTab)) {
        targetTabId = activeTab.id;
      } else {
        const matchingTab = prev.find(t => t.type === 'terminal' && t.layout && getTerminalIds(t.layout).includes(terminalId))
          || prev.find(t => t.type === 'grid' && t.gridTerminalIds?.includes(terminalId));
        if (matchingTab) {
          targetTabId = matchingTab.id;
        }
      }

      if (targetTabId !== activeTabId) {
        setActiveTabId(targetTabId);
      }

      return prev.map(t => {
        if (t.type === 'terminal' && t.layout) {
          const termIds = getTerminalIds(t.layout);
          if (termIds.includes(terminalId)) {
            const inst = terminalInstances[terminalId];
            return {
              ...t,
              focusedTerminalId: terminalId,
              name: inst ? inst.name : t.name
            };
          }
        } else if (t.type === 'grid') {
          if (t.gridTerminalIds?.includes(terminalId)) {
            return {
              ...t,
              focusedTerminalId: terminalId
            };
          }
        }
        return t;
      });
    });
  }, [activeTabId, terminalInstances]);

  const handleTitleChange = useCallback((id: string, title: string) => {
    if (!title || !title.trim()) return;
    const cleanTitle = title.trim();
    setTerminalInstances(prev => {
      if (!prev[id]) return prev;
      const inst = prev[id];
      // Check if title is a directory path or executable path (startup/idle noise)
      const isPathOrExe = cleanTitle.includes('\\') ||
        cleanTitle.includes('/') ||
        /^[a-zA-Z]:/.test(cleanTitle) ||
        cleanTitle.toLowerCase().includes('.exe') ||
        cleanTitle.toLowerCase() === 'select powershell' ||
        cleanTitle.toLowerCase() === 'select cmd' ||
        cleanTitle.toLowerCase() === 'select administrator: cmd' ||
        cleanTitle.toLowerCase() === 'administrator: cmd' ||
        cleanTitle.toLowerCase() === 'windows powershell' ||
        cleanTitle.toLowerCase() === 'xterm-color' ||
        cleanTitle.toLowerCase() === 'xterm-256color' ||
        cleanTitle.toLowerCase() === 'xterm';

      // If the incoming title matches the shell name or is path/exe noise, revert to initialName
      const isShellIdle = isPathOrExe || (inst.shellType &&
        (cleanTitle.toLowerCase() === inst.shellType.toLowerCase() ||
         cleanTitle.toLowerCase() === 'powershell' && inst.shellType === 'powershell' ||
         cleanTitle.toLowerCase() === 'cmd' && inst.shellType === 'cmd' ||
         cleanTitle.toLowerCase() === 'bash' && inst.shellType === 'bash'));
      const resolvedName = isShellIdle ? (inst.initialName || inst.name) : cleanTitle;
      return {
        ...prev,
        [id]: { ...inst, name: resolvedName }
      };
    });
    setTabs(prev =>
      prev.map(t => {
        if (t.type === 'terminal' && t.focusedTerminalId === id) {
          // Tab name is derived live from terminalInstances, no need to update here
          return t;
        }
        return t;
      })
    );
  }, []);

  const handleActiveProcessesChange = useCallback((id: string, processes: ActiveProcessSummary[]) => {
    setTerminalInstances(prev => {
      if (!prev[id]) return prev;
      return {
        ...prev,
        [id]: {
          ...prev[id],
          activeProcesses: processes
        }
      };
    });
  }, []);

  const importActiveSessions = useCallback((sessions: Array<{ id: string; shellType: string; cwd: string }>) => {
    setTerminalInstances(prev => {
      const next = { ...prev };
      sessions.forEach(s => {
        if (!next[s.id]) {
          next[s.id] = {
            id: s.id,
            name: `Terminal (${s.shellType === 'powershell' ? 'ps' : s.shellType})`,
            initialName: `Terminal (${s.shellType === 'powershell' ? 'ps' : s.shellType})`,
            cwd: s.cwd,
            shellType: s.shellType
          };
        }
      });
      return next;
    });

    setTabs(prev => {
      const nextTabs = [...prev];
      let firstNewTabId = '';
      sessions.forEach(s => {
        const exists = prev.some(t => {
          if (t.type === 'terminal' && t.layout) {
            return getTerminalIds(t.layout).includes(s.id);
          }
          return false;
        });

        if (!exists) {
          const tabId = `tab-${Date.now()}-${s.id}`;
          if (!firstNewTabId) firstNewTabId = tabId;
          const wsId = findWorkspaceIdForPath(s.cwd);
          nextTabs.push({
            id: tabId,
            name: `Terminal (${s.shellType === 'powershell' ? 'ps' : s.shellType})`,
            type: 'terminal',
            layout: { type: 'leaf', terminalId: s.id },
            focusedTerminalId: s.id,
            workspaceId: wsId
          });
        }
      });

      if (firstNewTabId) {
        setActiveTabId(firstNewTabId);
      }
      return nextTabs;
    });
  }, [findWorkspaceIdForPath]);

  const refreshTerminal = useCallback((terminalId: string) => {
    // Trigger terminal element reset & reconnect PTY
    setRefreshTriggers(prev => ({
      ...prev,
      [terminalId]: (prev[terminalId] || 0) + 1
    }));
  }, []);

  const clearInitialCommand = useCallback((id: string) => {
    setTerminalInstances(prev => {
      if (!prev[id] || !prev[id].initialCommand) return prev;
      const next = { ...prev };
      next[id] = { ...next[id] };
      delete next[id].initialCommand;
      return next;
    });
  }, []);

  const updateTabLayout = useCallback((tabId: string, newLayout: SplitLayoutNode) => {
    setTabs(prev => prev.map(t => t.id === tabId ? { ...t, layout: newLayout } : t));
  }, []);

  const openGridTab = useCallback(() => {
    const tabId = `grid-${Date.now()}`;
    const newTab: TabData = {
      id: tabId,
      name: 'Terminal Grid',
      type: 'grid',
      gridTerminalIds: []
    };
    setTabs(prev => [...prev, newTab]);
    setActiveTabId(tabId);
    onTerminalOpen?.();
  }, [onTerminalOpen]);

  return {
    tabs,
    setTabs,
    terminalInstances,
    setTerminalInstances,
    activeTabId,
    setActiveTabId,
    workspaceActiveTab,
    setWorkspaceActiveTab,
    terminalFontSize,
    setTerminalFontSize,
    defaultShell,
    setDefaultShell,
    handleZoomIn,
    handleZoomOut,
    handleZoomReset,
    openTerminal,
    openFileTab,
    openDiffTab,
    openBrowserTab,
    openAgentTab,
    openStudioTab,
    openGridTab,
    closeTerminal,
    closePane,
    splitFocusedTerminal,
    focusTerminal,
    handleTitleChange,
    handleActiveProcessesChange,
    importActiveSessions,
    refreshTerminal,
    refreshTriggers,
    clearInitialCommand,
    updateTabLayout
  };
}
