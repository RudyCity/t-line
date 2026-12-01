import { useState, useCallback, useEffect, useRef } from 'react';
import {
  FolderOpen,
  FileCode,
  Loader2,
  RefreshCw,
  X,
  Trash2,
  Copy,
  FilePlus,
  FolderPlus,
  Edit2
} from 'lucide-react';
import { GitFileStatus } from './GitChanges';
import { ConfirmModal, InputModal } from './Modals';
import { getAuthToken } from '../utils/tokenStorage';
import { clearExplorerCache, fetchExplore, fetchFileContent, type TreeNode } from './fileExplorer/explorerApi';
import { getFileIcon } from './fileExplorer/fileVisuals';
import { FileTreeNode } from './fileExplorer/FileTreeNode';

export { clearExplorerCache };
interface ExplorerProps {
  rootPath: string;
  token: string;
  onFileClick?: (path: string, name: string) => void;
  changedFiles?: GitFileStatus[];
  onRefresh?: () => void;
  refreshTrigger?: number;
  activeFilePath?: string;
}

// ── Explorer Context Menu Sub-Component ────────────────────────
interface ExplorerContextMenuProps {
  x: number;
  y: number;
  node: TreeNode;
  selectedCount: number;
  onClose: () => void;
  onDelete: () => void;
  onOpenExplorer: () => void;
  onCopyPath: () => void;
  onRename: () => void;
  onNewFile: () => void;
  onNewFolder: () => void;
}

function ExplorerContextMenu({
  x,
  y,
  node,
  selectedCount,
  onClose,
  onDelete,
  onOpenExplorer,
  onCopyPath,
  onRename,
  onNewFile,
  onNewFolder
}: ExplorerContextMenuProps) {
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('.terminal-ctx-menu') === null) {
        onClose();
      }
    };
    window.addEventListener('mousedown', close, true);
    return () => window.removeEventListener('mousedown', close, true);
  }, [onClose]);

  return (
    <div
      className="terminal-ctx-menu"
      style={{ position: 'fixed', top: y, left: x, zIndex: 1000 }}
    >
      <button
        onClick={() => {
          onOpenExplorer();
          onClose();
        }}
        className="terminal-ctx-item"
      >
        <span className="terminal-ctx-icon">
          <FolderOpen size={13} />
        </span>
        <span className="terminal-ctx-label">
          {selectedCount > 1
            ? `Open ${selectedCount} Items`
            : node.isDirectory
            ? 'Open in Explorer'
            : 'Reveal in Explorer'}
        </span>
      </button>
      <button
        onClick={() => {
          onCopyPath();
          onClose();
        }}
        className="terminal-ctx-item"
      >
        <span className="terminal-ctx-icon">
          <Copy size={13} />
        </span>
        <span className="terminal-ctx-label">
          {selectedCount > 1 ? 'Copy Paths' : 'Copy Path'}
        </span>
      </button>
      <div className="terminal-ctx-separator" />
      <button
        onClick={() => {
          onNewFile();
          onClose();
        }}
        className="terminal-ctx-item"
      >
        <span className="terminal-ctx-icon">
          <FilePlus size={13} />
        </span>
        <span className="terminal-ctx-label">New File</span>
      </button>
      <button
        onClick={() => {
          onNewFolder();
          onClose();
        }}
        className="terminal-ctx-item"
      >
        <span className="terminal-ctx-icon">
          <FolderPlus size={13} />
        </span>
        <span className="terminal-ctx-label">New Folder</span>
      </button>
      <button
        onClick={() => {
          onRename();
          onClose();
        }}
        className="terminal-ctx-item"
        disabled={selectedCount !== 1}
      >
        <span className="terminal-ctx-icon">
          <Edit2 size={13} />
        </span>
        <span className="terminal-ctx-label">Rename</span>
      </button>
      <div className="terminal-ctx-separator" />
      <button
        onClick={() => {
          onDelete();
          onClose();
        }}
        className="terminal-ctx-item danger"
      >
        <span className="terminal-ctx-icon">
          <Trash2 size={13} />
        </span>
        <span className="terminal-ctx-label">
          {selectedCount > 1 ? `Delete (${selectedCount} items)` : 'Delete'}
        </span>
      </button>
    </div>
  );
}

export function FileExplorer({
  rootPath,
  token,
  onFileClick,
  changedFiles = [],
  onRefresh,
  refreshTrigger = 0,
  activeFilePath
}: ExplorerProps) {
  const authToken = token || getAuthToken() || '';
  const [roots, setRoots] = useState<TreeNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<{ path: string; name: string; content: string } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [localTrigger, setLocalTrigger] = useState(0);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; node: TreeNode } | null>(null);
  const [inputModal, setInputModal] = useState<{
    show: boolean;
    title: string;
    placeholder: string;
    initialValue: string;
    onConfirm: (value: string) => void;
  }>({
    show: false,
    title: '',
    placeholder: '',
    initialValue: '',
    onConfirm: () => {}
  });
  
  const [selectedNodes, setSelectedNodes] = useState<{ path: string; name: string; isDirectory: boolean }[]>([]);
  const selectedPaths = selectedNodes.map(n => n.path);

  const scrollRef = useRef<HTMLDivElement>(null);
  const lastClickedPathRef = useRef<string | null>(null);

  useEffect(() => {
    if (activeFilePath) {
      const name = activeFilePath.split(/[/\\]/).pop() || '';
      setSelectedNodes([{ path: activeFilePath, name, isDirectory: false }]);
    }
  }, [activeFilePath]);

  const handleItemClick = useCallback((node: TreeNode, e: React.MouseEvent) => {
    const isCtrlOrCmd = e.ctrlKey || e.metaKey;
    const isShift = e.shiftKey;

    if (isShift && lastClickedPathRef.current && scrollRef.current) {
      const buttons = Array.from(scrollRef.current.querySelectorAll('.explorer-item'));
      const paths = buttons.map(btn => btn.getAttribute('data-path') || '');
      
      const idx1 = paths.indexOf(lastClickedPathRef.current);
      const idx2 = paths.indexOf(node.path);
      
      if (idx1 !== -1 && idx2 !== -1) {
        const start = Math.min(idx1, idx2);
        const end = Math.max(idx1, idx2);
        const rangeButtons = buttons.slice(start, end + 1);
        
        const newSelection = rangeButtons.map(btn => ({
          path: btn.getAttribute('data-path') || '',
          name: btn.getAttribute('data-name') || '',
          isDirectory: btn.getAttribute('data-isdir') === 'true'
        }));
        
        setSelectedNodes(newSelection);
        return;
      }
    }

    lastClickedPathRef.current = node.path;

    if (isCtrlOrCmd) {
      setSelectedNodes(prev => {
        const exists = prev.some(n => n.path === node.path);
        if (exists) {
          return prev.filter(n => n.path !== node.path);
        } else {
          return [...prev, { path: node.path, name: node.name, isDirectory: node.isDirectory }];
        }
      });
    } else {
      setSelectedNodes([{ path: node.path, name: node.name, isDirectory: node.isDirectory }]);
    }
  }, []);

  const handleContextMenu = useCallback((e: React.MouseEvent, node: TreeNode) => {
    e.preventDefault();
    setSelectedNodes(prev => {
      const exists = prev.some(n => n.path === node.path);
      if (exists) {
        return prev;
      } else {
        lastClickedPathRef.current = node.path;
        return [{ path: node.path, name: node.name, isDirectory: node.isDirectory }];
      }
    });
    setContextMenu({ x: e.clientX, y: e.clientY, node });
  }, []);

  // Keep onRefresh in a ref so it never causes load() to be recreated.
  const onRefreshRef = useRef(onRefresh);
  useEffect(() => { onRefreshRef.current = onRefresh; }, [onRefresh]);

  const load = useCallback(async () => {
    setLoading(true);
    clearExplorerCache();
    try {
      const items = await fetchExplore(rootPath, authToken, true);
      setRoots(items.map(i => ({ ...i })));
      setLocalTrigger(prev => prev + 1);
      if (onRefreshRef.current) onRefreshRef.current();
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [rootPath, authToken]);

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const handleDeleteConfirm = useCallback(async () => {
    if (selectedNodes.length === 0) return;
    setShowDeleteConfirm(false);

    try {
      let successCount = 0;
      let failCount = 0;

      await Promise.all(
        selectedNodes.map(async (node) => {
          try {
            const res = await fetch(`/api/fs/delete?path=${encodeURIComponent(node.path)}`, {
              method: 'DELETE',
              headers: { Authorization: `Bearer ${authToken}` }
            });
            if (res.ok) {
              successCount++;
            } else {
              failCount++;
            }
          } catch {
            failCount++;
          }
        })
      );

      if (successCount > 0) {
        window.dispatchEvent(new CustomEvent('tline-toast', {
          detail: { message: `Deleted ${successCount} item(s)` }
        }));
        load();
      }

      if (failCount > 0) {
        alert(`Failed to delete ${failCount} item(s).`);
      }
      setSelectedNodes([]);
    } catch (e: any) {
      alert(`Error deleting items: ${e.message}`);
    }
  }, [selectedNodes, authToken, load]);

  const handleOpenExplorer = useCallback(async () => {
    if (selectedNodes.length === 0) return;
    try {
      await Promise.all(
        selectedNodes.map(async (node) => {
          const res = await fetch('/api/fs/open-explorer', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${authToken}`
            },
            body: JSON.stringify({ path: node.path })
          });
          if (!res.ok) {
            const err = await res.json();
            console.error(`Failed to open ${node.name} in explorer:`, err.error);
          }
        })
      );
    } catch (e: any) {
      console.error('Error opening items in explorer:', e);
    }
  }, [selectedNodes, token]);

  const handleCopyPath = useCallback(async () => {
    if (selectedNodes.length === 0) return;
    try {
      const pathsText = selectedNodes.map(n => n.path).join('\n');
      await navigator.clipboard.writeText(pathsText);
      window.dispatchEvent(new CustomEvent('tline-toast', {
        detail: { message: selectedNodes.length > 1 ? `Copied ${selectedNodes.length} paths` : 'Copied path to clipboard' }
      }));
    } catch (e: any) {
      alert(`Failed to copy path: ${e.message}`);
    }
  }, [selectedNodes]);

  const getParentPath = useCallback((itemPath: string): string => {
    const lastSlash = Math.max(itemPath.lastIndexOf('/'), itemPath.lastIndexOf('\\'));
    if (lastSlash === -1) {
      return itemPath;
    }
    return itemPath.substring(0, lastSlash);
  }, []);

  const joinPath = useCallback((parent: string, childName: string): string => {
    const hasBackslash = parent.includes('\\');
    const separator = hasBackslash ? '\\' : '/';
    if (parent.endsWith('/') || parent.endsWith('\\')) {
      return parent + childName;
    }
    return parent + separator + childName;
  }, []);

  const triggerNewFile = useCallback((targetNode?: TreeNode) => {
    let parentDir = rootPath;
    if (targetNode) {
      parentDir = targetNode.isDirectory ? targetNode.path : getParentPath(targetNode.path);
    } else if (selectedNodes.length === 1) {
      const activeNode = selectedNodes[0];
      parentDir = activeNode.isDirectory ? activeNode.path : getParentPath(activeNode.path);
    }

    setInputModal({
      show: true,
      title: 'New File',
      placeholder: 'Enter file name',
      initialValue: '',
      onConfirm: async (fileName) => {
        const fullPath = joinPath(parentDir, fileName);
        try {
          const res = await fetch('/api/fs/create', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${authToken}`
            },
            body: JSON.stringify({ path: fullPath, isDirectory: false })
          });
          if (res.ok) {
            window.dispatchEvent(new CustomEvent('tline-toast', {
              detail: { message: `Created file: ${fileName}` }
            }));
            load();
          } else {
            const err = await res.json();
            alert(`Failed to create file: ${err.error}`);
          }
        } catch (e: any) {
          alert(`Error creating file: ${e.message}`);
        } finally {
          setInputModal(prev => ({ ...prev, show: false }));
        }
      }
    });
  }, [rootPath, selectedNodes, authToken, load, getParentPath, joinPath]);

  const triggerNewFolder = useCallback((targetNode?: TreeNode) => {
    let parentDir = rootPath;
    if (targetNode) {
      parentDir = targetNode.isDirectory ? targetNode.path : getParentPath(targetNode.path);
    } else if (selectedNodes.length === 1) {
      const activeNode = selectedNodes[0];
      parentDir = activeNode.isDirectory ? activeNode.path : getParentPath(activeNode.path);
    }

    setInputModal({
      show: true,
      title: 'New Folder',
      placeholder: 'Enter folder name',
      initialValue: '',
      onConfirm: async (folderName) => {
        const fullPath = joinPath(parentDir, folderName);
        try {
          const res = await fetch('/api/fs/create', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${authToken}`
            },
            body: JSON.stringify({ path: fullPath, isDirectory: true })
          });
          if (res.ok) {
            window.dispatchEvent(new CustomEvent('tline-toast', {
              detail: { message: `Created folder: ${folderName}` }
            }));
            load();
          } else {
            const err = await res.json();
            alert(`Failed to create folder: ${err.error}`);
          }
        } catch (e: any) {
          alert(`Error creating folder: ${e.message}`);
        } finally {
          setInputModal(prev => ({ ...prev, show: false }));
        }
      }
    });
  }, [rootPath, selectedNodes, authToken, load, getParentPath, joinPath]);

  const triggerRename = useCallback((targetNode?: TreeNode) => {
    const nodeToRename = targetNode || (selectedNodes.length === 1 ? selectedNodes[0] : null);
    if (!nodeToRename) return;

    setInputModal({
      show: true,
      title: 'Rename',
      placeholder: 'Enter new name',
      initialValue: nodeToRename.name,
      onConfirm: async (newName) => {
        if (newName === nodeToRename.name) {
          setInputModal(prev => ({ ...prev, show: false }));
          return;
        }
        const parentDir = getParentPath(nodeToRename.path);
        const newPath = joinPath(parentDir, newName);
        try {
          const res = await fetch('/api/fs/rename', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${authToken}`
            },
            body: JSON.stringify({ oldPath: nodeToRename.path, newPath })
          });
          if (res.ok) {
            window.dispatchEvent(new CustomEvent('tline-toast', {
              detail: { message: `Renamed to: ${newName}` }
            }));
            load();
          } else {
            const err = await res.json();
            alert(`Failed to rename: ${err.error}`);
          }
        } catch (e: any) {
          alert(`Error renaming: ${e.message}`);
        } finally {
          setInputModal(prev => ({ ...prev, show: false }));
        }
      }
    });
  }, [selectedNodes, authToken, load, getParentPath, joinPath]);

  useEffect(() => { load(); }, [load]);

  const prevRefreshTrigger = useRef(refreshTrigger);
  useEffect(() => {
    if (refreshTrigger > 0 && refreshTrigger !== prevRefreshTrigger.current) {
      prevRefreshTrigger.current = refreshTrigger;
      load();
    }
  }, [refreshTrigger, load]);

  const combinedTrigger = refreshTrigger + localTrigger;

  const handleFileClick = useCallback(async (path: string, name: string) => {
    if (onFileClick) {
      onFileClick(path, name);
      return;
    }
    setPreviewLoading(true);
    setPreview(null);
    try {
      const content = await fetchFileContent(path, authToken);
      setPreview({ path, name, content });
    } catch {
      setPreview({ path, name, content: '(Unable to read file)' });
    } finally {
      setPreviewLoading(false);
    }
  }, [token, onFileClick]);

  return (
    <div className="panel-container">
      <div className="panel-split">
        {/* Tree panel */}
        <div className="explorer-tree">
          <div className="panel-section-header">
            <span className="panel-section-title">EXPLORER</span>
            <div style={{ display: 'flex', gap: '4px' }}>
              <button
                className="action-btn"
                onClick={() => triggerNewFile()}
                title="New File..."
              >
                <FilePlus size={13} />
              </button>
              <button
                className="action-btn"
                onClick={() => triggerNewFolder()}
                title="New Folder..."
              >
                <FolderPlus size={13} />
              </button>
              <button
                className="action-btn"
                onClick={load}
                title="Refresh"
                disabled={loading}
              >
                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>
          <div 
            ref={scrollRef}
            className="explorer-scroll"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setSelectedNodes([]);
                lastClickedPathRef.current = null;
              }
            }}
          >
            {loading && roots.length === 0 ? (
              <div className="panel-loading">
                <Loader2 size={16} className="animate-spin" />
                <span>Loading...</span>
              </div>
            ) : (
              roots.map(node => (
                <FileTreeNode
                   key={node.path}
                   node={node}
                   depth={0}
                   token={authToken}
                   onFileClick={handleFileClick}
                   rootPath={rootPath}
                   changedFiles={changedFiles}
                   refreshTrigger={combinedTrigger}
                   onContextMenu={handleContextMenu}
                   selectedPaths={selectedPaths}
                   onItemClick={handleItemClick}
                   activeFilePath={activeFilePath}
                />
              ))
            )}
          </div>
        </div>

        {/* Preview panel */}
        {(preview || previewLoading) && (
          <div className="file-preview">
            <div className="panel-section-header">
              <div className="flex items-center gap-2 truncate">
                <FileCode size={13} style={{ color: preview ? getFileIcon(preview.name).color : 'var(--text-muted)', flexShrink: 0 }} />
                <span className="panel-section-title truncate">{preview?.name ?? '...'}</span>
              </div>
              <button className="action-btn" onClick={() => setPreview(null)} title="Close preview">
                <X size={13} />
              </button>
            </div>
            <div className="file-preview-content">
              {previewLoading ? (
                <div className="panel-loading">
                  <Loader2 size={16} className="animate-spin" />
                  <span>Reading file...</span>
                </div>
              ) : (
                <pre className="file-preview-code">{preview?.content}</pre>
              )}
            </div>
          </div>
        )}
      </div>

      {contextMenu && (
        <ExplorerContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          node={contextMenu.node}
          selectedCount={selectedNodes.length}
          onClose={() => setContextMenu(null)}
          onDelete={() => setShowDeleteConfirm(true)}
          onOpenExplorer={handleOpenExplorer}
          onCopyPath={handleCopyPath}
          onRename={() => triggerRename(contextMenu.node)}
          onNewFile={() => triggerNewFile(contextMenu.node)}
          onNewFolder={() => triggerNewFolder(contextMenu.node)}
        />
      )}

      {showDeleteConfirm && (
        <ConfirmModal
          show={showDeleteConfirm}
          title={selectedNodes.length > 1 ? 'Delete Multiple Items' : 'Delete Item'}
          message={
            selectedNodes.length > 1
              ? `Are you sure you want to delete these ${selectedNodes.length} items? This action cannot be undone.`
              : selectedNodes.length === 1
              ? `Are you sure you want to delete ${selectedNodes[0].name}? This action cannot be undone.`
              : ''
          }
          confirmLabel="Delete"
          cancelLabel="Cancel"
          variant="danger"
          onConfirm={handleDeleteConfirm}
          onCancel={() => setShowDeleteConfirm(false)}
        />
      )}

      {inputModal.show && (
        <InputModal
          show={inputModal.show}
          title={inputModal.title}
          placeholder={inputModal.placeholder}
          initialValue={inputModal.initialValue}
          confirmLabel={inputModal.title === 'Rename' ? 'Rename' : 'Create'}
          cancelLabel="Cancel"
          onConfirm={inputModal.onConfirm}
          onCancel={() => setInputModal(prev => ({ ...prev, show: false }))}
        />
      )}
    </div>
  );
}
