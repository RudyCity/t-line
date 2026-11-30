import { useState, useEffect, useCallback, useRef } from 'react';
import { areWorkspacesEqual } from '../utils/workspaceEquality';
import { joinFolderPath, validateFolderName } from '../utils/workspaceFolderPath';
import { logFetchError } from '../utils/network';
import { getAuthToken } from '../utils/tokenStorage';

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

export function useWorkspaces(
  isAuthenticated: boolean,
  tokenProp: string | null,
  showAlert: (title: string, message: string) => void
) {
  const token = tokenProp || getAuthToken() || '';
  const [workspaces, setWorkspaces] = useState<WorkspaceInfo[]>([]);
  const [showWorkspaceModal, setShowWorkspaceModal] = useState<boolean>(false);
  const [newWorkspacePath, setNewWorkspacePath] = useState<string>('');
  const [newWorkspaceShell, setNewWorkspaceShell] = useState<string>('powershell');
  const [showFolderExplorer, setShowFolderExplorer] = useState<boolean>(false);
  const [explorerPath, setExplorerPath] = useState<string>('');
  const [explorerDirs, setExplorerDirs] = useState<{name: string, path: string}[]>([]);
  const [explorerParent, setExplorerParent] = useState<string | null>(null);
  const [folderCreating, setFolderCreating] = useState<boolean>(false);
  // Guards overlapping create calls deterministically; state alone lags a render.
  const folderCreatingRef = useRef<boolean>(false);

  const [showWorktreeModal, setShowWorktreeModal] = useState<boolean>(false);
  const [selectedRepoPath, setSelectedRepoPath] = useState<string>('');
  const [newWorktreePath, setNewWorktreePath] = useState<string>('');
  const [newWorktreeBranch, setNewWorktreeBranch] = useState<string>('');
  const [isNewBranch, setIsNewBranch] = useState<boolean>(false);
  const [newLocalBranchName, setNewLocalBranchName] = useState<string>('');
  const [repoBranches, setRepoBranches] = useState<string[]>([]);
  const [gitLoading, setGitLoading] = useState<boolean>(false);
  const [deletingWorkspacePaths, setDeletingWorkspacePaths] = useState<string[]>([]);
  const [deletingWorktreePaths, setDeletingWorktreePaths] = useState<string[]>([]);

  const inFlightRef = useRef<{
    token: string; controller: AbortController; promise: Promise<void>;
  } | null>(null);

  const fetchWorkspaces = useCallback((force = false): Promise<void> => {
    if (!token) return Promise.resolve();
    const previous = inFlightRef.current;
    if (previous?.token === token && !force) return previous.promise;
    // A forced refresh after add/remove replaces a stale background poll.
    previous?.controller.abort();
    const controller = new AbortController();
    const promise = (async () => {
      try {
        const res = await fetch('/api/workspaces', {
          headers: { Authorization: 'Bearer ' + token },
          cache: 'no-store',
          signal: controller.signal
        });
        if (!res.ok) throw new Error('Workspaces HTTP ' + res.status);
        const data = await res.json();
        if (!controller.signal.aborted && Array.isArray(data)) {
          setWorkspaces(prev => areWorkspacesEqual(prev, data) ? prev : data);
        }
      } catch (error) {
        if (!controller.signal.aborted) logFetchError('Failed to fetch workspaces', error);
      }
    })().finally(() => {
      if (inFlightRef.current?.controller === controller) {
        inFlightRef.current = null;
      }
    });
    inFlightRef.current = { token, controller, promise };
    return promise;
  }, [token]);

  useEffect(() => {
    if (!isAuthenticated) return;
    void fetchWorkspaces();

    // WebSocket events already refresh the list. Do not poll hidden windows.
    const poll = () => {
      if (!document.hidden) void fetchWorkspaces();
    };
    const interval = window.setInterval(poll, 20000);
    const onVisibility = () => {
      if (!document.hidden) void fetchWorkspaces();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      inFlightRef.current?.controller.abort();
      inFlightRef.current = null;
    };
  }, [isAuthenticated, fetchWorkspaces]);

  // Dynamically update the default worktree path based on the selected/entered branch name
  useEffect(() => {
    if (!showWorktreeModal || !selectedRepoPath) return;
    const sep = selectedRepoPath.includes('\\') ? '\\' : '/';
    const baseDir = `${selectedRepoPath}${sep}.worktrees`;
    
    const targetBranch = isNewBranch ? newWorktreeBranch : (newLocalBranchName || newWorktreeBranch);
    const folderName = targetBranch ? targetBranch.replace(/[\/\\]/g, '-') : 'new-worktree';
    
    setNewWorktreePath(prev => {
      if (!prev || prev.startsWith(baseDir)) {
        return `${baseDir}${sep}${folderName}`;
      }
      return prev;
    });
  }, [isNewBranch, newWorktreeBranch, newLocalBranchName, selectedRepoPath, showWorktreeModal]);

  const fetchDirectoryList = async (targetPath = '') => {
    try {
      const res = await fetch(`/api/fs/list?path=${encodeURIComponent(targetPath)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) {
        setExplorerPath(data.currentPath);
        setExplorerParent(data.parentPath);
        setExplorerDirs(data.directories);
      } else {
        showAlert('Folder Explorer Error', data.error);
      }
    } catch (e) {
      logFetchError('Failed to list directories', e);
    }
  };

  const handleFolderBrowse = async () => {
    if ((window as any).electron) {
      try {
        const selected = await (window as any).electron.selectDirectory();
        if (selected) {
          setNewWorkspacePath(selected);
        }
      } catch (e) {
        console.error('Electron folder selection failed, falling back to Web Explorer:', e);
        setShowFolderExplorer(true);
        fetchDirectoryList(newWorkspacePath || explorerPath);
      }
    } else {
      setShowFolderExplorer(true);
      fetchDirectoryList(newWorkspacePath || explorerPath);
    }
  };

  const handleAddWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWorkspacePath) return;

    try {
      const res = await fetch('/api/workspaces', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ path: newWorkspacePath, defaultShell: newWorkspaceShell })
      });
      const data = await res.json();
      if (data.success) {
        setShowWorkspaceModal(false);
        setNewWorkspacePath('');
        setNewWorkspaceShell('powershell');
        setShowFolderExplorer(false);
        void fetchWorkspaces(true);
      } else {
        showAlert('Workspace Error', data.error || 'Failed to add workspace.');
      }
    } catch (e) {
      showAlert('Workspace Error', 'Error occurred adding workspace.');
    }
  };

  /** Create a folder inside the currently browsed directory and adopt it as the
   *  workspace path. Never throws: every failure returns a typed `{ ok: false }`. */
  const createWorkspaceFolder = useCallback(async (
    folderName: string
  ): Promise<{ ok: boolean; path?: string; error?: string }> => {
    if (folderCreatingRef.current) {
      return { ok: false, error: 'A folder is already being created.' };
    }
    if (!explorerPath) {
      return {
        ok: false,
        error: 'Open a folder first, then create the new workspace folder inside it.'
      };
    }
    const name = folderName.trim();
    const validation = validateFolderName(name);
    if (!validation.valid) {
      return { ok: false, error: validation.error };
    }

    const fullPath = joinFolderPath(explorerPath, name);
    folderCreatingRef.current = true;
    setFolderCreating(true);
    try {
      const res = await fetch('/api/fs/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ path: fullPath, isDirectory: true })
      });
      if (!res.ok) {
        const body: { error?: string } = await res.json().catch(() => ({}));
        return { ok: false, error: body.error || `Failed to create folder (HTTP ${res.status}).` };
      }

      setNewWorkspacePath(fullPath);
      await fetchDirectoryList(fullPath);
      window.dispatchEvent(new CustomEvent('tline-toast', {
        detail: { message: `Created folder: ${name}` }
      }));
      return { ok: true, path: fullPath };
    } catch (error) {
      logFetchError('Failed to create workspace folder', error);
      return { ok: false, error: 'Could not create the folder. Check that the location is writable.' };
    } finally {
      folderCreatingRef.current = false;
      setFolderCreating(false);
    }
  }, [explorerPath, fetchDirectoryList, setNewWorkspacePath, token]);

  const handleRemoveWorkspace = async (workspacePath: string): Promise<boolean> => {
    setDeletingWorkspacePaths(prev => [...prev, workspacePath]);
    try {
      const res = await fetch('/api/workspaces', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ path: workspacePath })
      });
      const data = await res.json();
      if (data.success) {
        window.dispatchEvent(new CustomEvent('tline-toast', {
          detail: { message: 'Workspace removed successfully' }
        }));
        void fetchWorkspaces(true);
        return true;
      }
    } catch (e) {
      logFetchError('Error removing workspace', e);
    } finally {
      setDeletingWorkspacePaths(prev => prev.filter(p => p !== workspacePath));
    }
    return false;
  };

  const handleOpenWorktreeModal = async (workspace: WorkspaceInfo) => {
    setSelectedRepoPath(workspace.path);
    const sep = workspace.path.includes('\\') ? '\\' : '/';
    const worktreeBaseDir = `${workspace.path}${sep}.worktrees`;
    setNewWorktreePath(`${worktreeBaseDir}${sep}new-worktree`);
    setNewWorktreeBranch('');
    setIsNewBranch(false);
    setNewLocalBranchName('');
    setShowWorktreeModal(true);
    setGitLoading(true);

    try {
      const id = workspace.id;
      const res = await fetch(`/api/workspaces/${id}/branches`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const branches = await res.json();
      setRepoBranches(branches);
    } catch (e) {
      logFetchError('Failed to get repo branches', e);
    } finally {
      setGitLoading(false);
    }
  };

  const handleAddWorktree = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWorktreePath || !newWorktreeBranch) return;

    setGitLoading(true);
    try {
      const res = await fetch('/api/worktrees/add', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          repoPath: selectedRepoPath,
          worktreePath: newWorktreePath,
          branchName: newWorktreeBranch,
          newBranch: isNewBranch,
          newBranchName: newLocalBranchName
        })
      });
      const data = await res.json();
      if (data.success) {
        setShowWorktreeModal(false);
        void fetchWorkspaces(true);
      } else {
        showAlert('Worktree Error', data.output || 'Failed to create worktree.');
      }
    } catch (e) {
      showAlert('Worktree Error', 'Error occurred adding worktree.');
    } finally {
      setGitLoading(false);
    }
  };

  const handleRemoveWorktree = async (repoPath: string, worktreePath: string) => {
    setDeletingWorktreePaths(prev => [...prev, worktreePath]);
    setGitLoading(true);
    try {
      const res = await fetch('/api/worktrees/remove', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ repoPath, worktreePath, force: true })
      });
      const data = await res.json();
      if (data.success) {
        window.dispatchEvent(new CustomEvent('tline-toast', {
          detail: { message: 'Worktree removed successfully' }
        }));
        void fetchWorkspaces(true);
      } else {
        showAlert('Worktree Error', data.output || 'Failed to remove worktree.');
      }
    } catch (e) {
      logFetchError('Error removing worktree', e);
    } finally {
      setGitLoading(false);
      setDeletingWorktreePaths(prev => prev.filter(p => p !== worktreePath));
    }
  };

  const handleUpdateWorkspace = async (workspacePath: string, updates: { defaultShell?: string; name?: string }): Promise<boolean> => {
    try {
      const res = await fetch('/api/workspaces', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ path: workspacePath, ...updates })
      });
      const data = await res.json();
      if (res.ok) {
        void fetchWorkspaces(true);
        return true;
      } else {
        showAlert('Workspace Error', data.error || 'Failed to update workspace.');
      }
    } catch (e) {
      showAlert('Workspace Error', 'Error occurred updating workspace.');
    }
    return false;
  };

  return {
    workspaces,
    fetchWorkspaces,
    showWorkspaceModal,
    setShowWorkspaceModal,
    newWorkspacePath,
    setNewWorkspacePath,
    newWorkspaceShell,
    setNewWorkspaceShell,
    showFolderExplorer,
    setShowFolderExplorer,
    explorerPath,
    explorerDirs,
    explorerParent,
    folderCreating,
    fetchDirectoryList,
    handleFolderBrowse,
    handleAddWorkspace,
    createWorkspaceFolder,
    handleRemoveWorkspace,
    showWorktreeModal,
    setShowWorktreeModal,
    newWorktreePath,
    setNewWorktreePath,
    newWorktreeBranch,
    setNewWorktreeBranch,
    isNewBranch,
    setIsNewBranch,
    newLocalBranchName,
    setNewLocalBranchName,
    repoBranches,
    gitLoading,
    deletingWorkspacePaths,
    deletingWorktreePaths,
    handleOpenWorktreeModal,
    handleAddWorktree,
    handleRemoveWorktree,
    handleUpdateWorkspace
  };
}
