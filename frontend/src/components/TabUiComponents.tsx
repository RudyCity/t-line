import React from 'react';
import { GitBranchIcon } from './GitBranchIcon';
import { ContextMenu, type ContextMenuItem } from './ui/ContextMenu';

interface TabTooltipProps {
  activeTooltip: {
    x: number;
    y: number;
    title: string;
    branch?: string;
    path: string;
  } | null;
  tabContextMenu: any;
}

export const TabTooltip: React.FC<TabTooltipProps> = ({ activeTooltip, tabContextMenu }) => {
  if (!activeTooltip || tabContextMenu) return null;

  return (
    <div 
      className="tab-tooltip"
      style={{
        position: 'fixed',
        left: `${activeTooltip.x}px`,
        top: `${activeTooltip.y}px`,
        transform: 'translateX(-50%)',
        zIndex: 9999,
        pointerEvents: 'none'
      }}
    >
      <div className="tab-tooltip-title">{activeTooltip.title}</div>
      {activeTooltip.branch && (
        <div className="tab-tooltip-branch">
          <GitBranchIcon size={11} className="shrink-0" />
          <span>{activeTooltip.branch}</span>
        </div>
      )}
      <div className="tab-tooltip-path">{activeTooltip.path}</div>
    </div>
  );
};

interface TabContextMenuProps {
  tabContextMenu: {
    x: number;
    y: number;
    tabId: string;
  } | null;
  tabs: any[];
  filteredTabs: any[];
  moveTab: (tabId: string, direction: 'left' | 'right') => void;
  closeTerminal: (tabId: string) => void;
  handleCloseOtherTabs: (tabId: string) => void;
  handleCloseAllTabs: () => void;
  setActiveTabId: (tabId: string) => void;
  splitFocusedTerminal: (direction: 'vertical' | 'horizontal') => void;
  onSavePromptShortcut?: (tabId: string) => void;
  onDetachTab?: (tabId: string) => void;
  onReattachTab?: (tabId: string) => void;
}

export const TabContextMenu: React.FC<TabContextMenuProps> = ({
  tabContextMenu,
  tabs,
  filteredTabs,
  moveTab,
  closeTerminal,
  handleCloseOtherTabs,
  handleCloseAllTabs,
  setActiveTabId,
  splitFocusedTerminal,
  onSavePromptShortcut,
  onDetachTab,
  onReattachTab
}) => {
  if (!tabContextMenu) return null;

  const { tabId, x, y } = tabContextMenu;
  const targetTab = tabs.find(t => t.id === tabId);
  const targetIndex = filteredTabs.findIndex(t => t.id === tabId);
  const canMoveLeft = targetIndex > 0;
  const canMoveRight = targetIndex !== -1 && targetIndex < filteredTabs.length - 1;

  const items: ContextMenuItem[] = [
    { id: 'close-tab', label: 'Close Tab', onSelect: () => closeTerminal(tabId) },
    { id: 'close-others', label: 'Close Other Tabs', onSelect: () => handleCloseOtherTabs(tabId) },
    { id: 'close-all', label: 'Close All Tabs', onSelect: handleCloseAllTabs },
  ];

  let startsNewGroup = true;
  if ((window as any).__TAURI__) {
    items.push({
      id: targetTab?.isDetached ? 'reattach-tab' : 'detach-tab',
      label: targetTab?.isDetached ? 'Re-attach Tab' : 'Detach Tab (Dual Screen)',
      dividerBefore: startsNewGroup,
      onSelect: () => {
        if (targetTab?.isDetached) onReattachTab?.(tabId);
        else onDetachTab?.(tabId);
      },
    });
    startsNewGroup = false;
  }

  if (canMoveLeft || canMoveRight) {
    if (canMoveLeft) {
      items.push({
        id: 'move-left',
        label: 'Move Tab Left',
        dividerBefore: startsNewGroup,
        onSelect: () => moveTab(tabId, 'left'),
      });
    }
    if (canMoveRight) {
      items.push({
        id: 'move-right',
        label: 'Move Tab Right',
        dividerBefore: startsNewGroup && !canMoveLeft,
        onSelect: () => moveTab(tabId, 'right'),
      });
    }
    startsNewGroup = false;
  }

  if (targetTab?.type === 'terminal') {
    items.push(
      {
        id: 'save-shortcut',
        label: 'Save as Shortcut…',
        dividerBefore: startsNewGroup,
        onSelect: () => onSavePromptShortcut?.(tabId),
      },
      {
        id: 'split-vertical',
        label: 'Split Pane Vertically',
        onSelect: () => {
          setActiveTabId(tabId);
          setTimeout(() => splitFocusedTerminal('vertical'), 50);
        },
      },
      {
        id: 'split-horizontal',
        label: 'Split Pane Horizontally',
        onSelect: () => {
          setActiveTabId(tabId);
          setTimeout(() => splitFocusedTerminal('horizontal'), 50);
        },
      }
    );
  }

  return (
    <ContextMenu
      x={x}
      y={y}
      title={targetTab?.name}
      ariaLabel="Tab actions"
      items={items}
      onClose={() => window.dispatchEvent(new Event('tline-close-tab-menu'))}
    />
  );
};
