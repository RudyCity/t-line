import React from 'react';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu';

export interface StudioMenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onClick: () => void;
}

export interface StudioContextMenuProps {
  x: number;
  y: number;
  title?: string;
  items: StudioMenuItem[];
  onClose: () => void;
}

/**
 * Studio keeps its own item contract; the behaviour (portal, clamping,
 * keyboard navigation, focus restore) comes from the shared context menu.
 */
export function StudioContextMenu({ x, y, title, items, onClose }: StudioContextMenuProps) {
  const menuItems: ContextMenuItem[] = items.map(({ onClick, ...item }) => ({
    ...item,
    onSelect: onClick,
  }));

  return (
    <ContextMenu
      x={x}
      y={y}
      title={title}
      ariaLabel={title || 'Studio context menu'}
      items={menuItems}
      onClose={onClose}
    />
  );
}
