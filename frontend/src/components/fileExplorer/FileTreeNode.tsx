import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Folder, FolderOpen, Loader2 } from 'lucide-react';
import { GitFileStatus } from '../GitChanges';
import { getAuthToken } from '../../utils/tokenStorage';
import { fetchExplore, type TreeNode } from './explorerApi';
import { getFileVisual, getRelativePath, statusConfig } from './fileVisuals';
import { FileTypeIcon } from './fileTypeIcon';
import { isContextMenuKey } from '../ui/useContextMenu';

export interface FileTreeNodeProps {
  node: TreeNode;
  depth: number;
  token: string;
  onFileClick: (path: string, name: string) => void;
  rootPath: string;
  changedFiles?: GitFileStatus[];
  refreshTrigger?: number;
  onContextMenu: (e: React.MouseEvent, node: TreeNode) => void;
  onContextMenuKey?: (node: TreeNode, element: HTMLElement) => void;
  selectedPaths: string[];
  onItemClick: (node: TreeNode, e: React.MouseEvent) => void;
  activeFilePath?: string;
}

export function FileTreeNode({
  node,
  depth,
  token,
  onFileClick,
  rootPath,
  changedFiles = [],
  refreshTrigger = 0,
  onContextMenu,
  onContextMenuKey,
  selectedPaths,
  onItemClick,
  activeFilePath
}: FileTreeNodeProps) {
  const authToken = token || getAuthToken() || '';
  const [expanded, setExpanded] = useState(false);
  const [children, setChildren] = useState<TreeNode[]>([]);
  const [loading, setLoading] = useState(false);

  const lastTriggerRef = useRef(refreshTrigger);
  const lastProcessedActivePathRef = useRef<string | null>(null);
  const elementRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (activeFilePath && activeFilePath !== lastProcessedActivePathRef.current && node.isDirectory) {
      const normNodePath = node.path.replace(/\\/g, '/').toLowerCase();
      const normActivePath = activeFilePath.replace(/\\/g, '/').toLowerCase();
      if (normActivePath.startsWith(normNodePath + '/')) {
        if (!expanded) {
          setExpanded(true);
          if (children.length === 0 && !loading) {
            setLoading(true);
            fetchExplore(node.path, authToken)
              .then(items => {
                setChildren(items.map(i => ({ ...i })));
              })
              .catch(() => {})
              .finally(() => setLoading(false));
          }
        }
      }
      lastProcessedActivePathRef.current = activeFilePath;
    }
  }, [activeFilePath, node.path, node.isDirectory, authToken, expanded, children.length, loading]);

  useEffect(() => {
    if (activeFilePath && node.path === activeFilePath && elementRef.current) {
      elementRef.current.scrollIntoView({ behavior: 'auto', block: 'nearest' });
    }
  }, [activeFilePath, node.path]);

  useEffect(() => {
    if (expanded && refreshTrigger !== lastTriggerRef.current) {
      lastTriggerRef.current = refreshTrigger;
      const reloadChildren = async () => {
        try {
          const items = await fetchExplore(node.path, authToken, true);
          setChildren(items.map(i => ({ ...i })));
        } catch {
          // ignore
        }
      };
      reloadChildren();
    }
  }, [refreshTrigger, expanded, node.path, authToken]);

  const handleItemClick = async (e: React.MouseEvent) => {
    onItemClick(node, e);

    const isCtrlOrCmd = e.ctrlKey || e.metaKey;
    if (!isCtrlOrCmd) {
      if (!node.isDirectory) {
        onFileClick(node.path, node.name);
      } else {
        if (!expanded && children.length === 0) {
          setLoading(true);
          try {
            const items = await fetchExplore(node.path, authToken);
            setChildren(items.map(i => ({ ...i })));
          } catch {
            // ignore
          } finally {
            setLoading(false);
          }
        }
        setExpanded(prev => !prev);
      }
    }
  };

  const indent = depth * 14;

  const relPath = getRelativePath(rootPath, node.path).toLowerCase();

  const fileGitStatus = !node.isDirectory
    ? changedFiles.find(f => f.path.replace(/\\/g, '/').toLowerCase() === relPath)
    : null;

  const dirChangesCount = node.isDirectory
    ? changedFiles.filter(f => {
        const fPath = f.path.replace(/\\/g, '/').toLowerCase();
        return fPath.startsWith(relPath + '/');
      }).length
    : 0;

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onContextMenu(e, node);
  };

  const isSelected = selectedPaths.includes(node.path);
  const isDotFile = node.name.startsWith('.');
  // The selected row keeps the accent color instead: stacking a 12% accent tint
  // under a type color drops several hues below the 4.5:1 text ratio.
  const nameColor = node.isDirectory || isSelected ? undefined : getFileVisual(node.name).color;

  return (
    <div>
      <button
        ref={elementRef}
        className={`explorer-item${isSelected ? ' explorer-item-active' : ''}${isDotFile ? ' explorer-item-muted' : ''}`}
        style={{ paddingLeft: `${8 + indent}px` }}
        onClick={handleItemClick}
        onContextMenu={handleContextMenu}
        onKeyDown={event => {
          if (!isContextMenuKey(event)) return;
          event.preventDefault();
          onContextMenuKey?.(node, event.currentTarget);
        }}
        aria-haspopup="menu"
        title={node.path}
        data-path={node.path}
        data-name={node.name}
        data-isdir={node.isDirectory}
      >
        <span className="explorer-item-arrow">
          {node.isDirectory
            ? loading
              ? <Loader2 size={12} className="animate-spin" />
              : expanded
              ? <ChevronDown size={12} />
              : <ChevronRight size={12} />
            : null}
        </span>
        {node.isDirectory ? (
          expanded
            ? <FolderOpen size={14} style={{ color: '#60a5fa', flexShrink: 0 }} />
            : <Folder size={14} style={{ color: '#60a5fa', flexShrink: 0 }} />
        ) : (
          <FileTypeIcon name={node.name} size={14} />
        )}
        <span className="explorer-item-name" style={nameColor ? { color: nameColor } : undefined}>
          {node.name}
        </span>

        {!node.isDirectory && fileGitStatus && statusConfig[fileGitStatus.status] && (
          <span
            style={{
              fontSize: '0.62rem',
              fontWeight: 700,
              padding: '1px 5px',
              borderRadius: '4px',
              display: 'inline-flex',
              alignItems: 'center',
              lineHeight: 1,
              color: statusConfig[fileGitStatus.status].color,
              background: statusConfig[fileGitStatus.status].bg,
              border: statusConfig[fileGitStatus.status].border,
              flexShrink: 0
            }}
          >
            {statusConfig[fileGitStatus.status].label}
          </span>
        )}

        {node.isDirectory && dirChangesCount > 0 && (
          <span
            style={{
              fontSize: '0.62rem',
              fontWeight: 700,
              padding: '1px 4px',
              borderRadius: '999px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              minWidth: '14px',
              height: '14px',
              lineHeight: 1,
              color: '#fbbf24',
              background: 'rgba(251, 191, 36, 0.15)',
              border: '1px solid rgba(251, 191, 36, 0.2)',
              flexShrink: 0
            }}
            title={`${dirChangesCount} changed file(s) inside`}
          >
            {dirChangesCount}
          </span>
        )}
      </button>
      {expanded && children.length > 0 && (
        <div>
          {children.map(child => (
            <FileTreeNode
              key={child.path}
              node={child}
              depth={depth + 1}
              token={authToken}
              onFileClick={onFileClick}
              rootPath={rootPath}
              changedFiles={changedFiles}
              refreshTrigger={refreshTrigger}
              onContextMenu={onContextMenu}
              onContextMenuKey={onContextMenuKey}
              selectedPaths={selectedPaths}
              onItemClick={onItemClick}
              activeFilePath={activeFilePath}
            />
          ))}
        </div>
      )}
    </div>
  );
}
