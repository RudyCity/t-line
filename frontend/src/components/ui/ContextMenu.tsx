import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onSelect: () => void;
}

export interface ContextMenuProps {
  /** Viewport X coordinate of the originating right-click. */
  x: number;
  /** Viewport Y coordinate of the originating right-click. */
  y: number;
  items: ContextMenuItem[];
  /** Optional heading that names the target being acted on. */
  title?: string;
  ariaLabel?: string;
  /** Keyboard-opened menus start on the first action instead of nothing. */
  initialActiveFirst?: boolean;
  onClose: () => void;
}

const VIEWPORT_PADDING = 8;

/**
 * App-wide right-click menu. Rendered in a portal so scroll containers cannot
 * clip it, clamped to the viewport, and navigable with the keyboard.
 */
export function ContextMenu({
  x,
  y,
  items,
  title,
  ariaLabel,
  initialActiveFirst = false,
  onClose,
}: ContextMenuProps) {
  const menuId = useId();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const [position, setPosition] = useState({ x, y });
  const [activeId, setActiveId] = useState<string | null>(() => {
    if (!initialActiveFirst) return null;
    return items.find(item => !item.disabled)?.id ?? null;
  });

  const enabledItems = useMemo(() => items.filter(item => !item.disabled), [items]);
  const activeIndex = enabledItems.findIndex(item => item.id === activeId);

  useLayoutEffect(() => {
    restoreFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const menu = menuRef.current;
    if (!menu) return;

    const rect = menu.getBoundingClientRect();
    const maxX = Math.max(VIEWPORT_PADDING, window.innerWidth - rect.width - VIEWPORT_PADDING);
    const maxY = Math.max(VIEWPORT_PADDING, window.innerHeight - rect.height - VIEWPORT_PADDING);
    const nextX = Math.min(Math.max(VIEWPORT_PADDING, x), maxX);
    const nextY = Math.min(Math.max(VIEWPORT_PADDING, y), maxY);

    if (nextX !== x || nextY !== y) {
      setPosition({ x: nextX, y: nextY });
    }
    menu.focus({ preventScroll: true });

    return () => {
      const previous = restoreFocusRef.current;
      if (previous?.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [x, y]);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      onClose();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Tab') {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (enabledItems.length === 0) return;
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const nextIndex =
          activeIndex < 0
            ? step === 1
              ? 0
              : enabledItems.length - 1
            : (activeIndex + step + enabledItems.length) % enabledItems.length;
        setActiveId(enabledItems[nextIndex].id);
        return;
      }

      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        if (enabledItems.length === 0) return;
        setActiveId(
          event.key === 'Home'
            ? enabledItems[0].id
            : enabledItems[enabledItems.length - 1].id
        );
        return;
      }

      if (event.key === 'Enter' || event.key === ' ') {
        if (activeIndex < 0) return;
        event.preventDefault();
        enabledItems[activeIndex].onSelect();
        onClose();
      }
    };

    const handleWindowChange = () => onClose();

    window.addEventListener('mousedown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleWindowChange);
    window.addEventListener('blur', handleWindowChange);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleWindowChange);
      window.removeEventListener('blur', handleWindowChange);
    };
  }, [enabledItems, activeIndex, onClose]);

  const menu = (
    <div
      ref={menuRef}
      role="menu"
      tabIndex={-1}
      aria-label={ariaLabel || title || 'Context menu'}
      aria-activedescendant={activeId ? `${menuId}-${activeId}` : undefined}
      className="app-context-menu"
      style={{ left: position.x, top: position.y }}
      onContextMenu={event => event.preventDefault()}
    >
      {title && <div className="app-context-menu-title">{title}</div>}

      {items.map(item => (
        <React.Fragment key={item.id}>
          {item.dividerBefore && <div className="app-context-menu-separator" role="separator" />}
          <button
            type="button"
            role="menuitem"
            id={`${menuId}-${item.id}`}
            tabIndex={-1}
            disabled={item.disabled}
            aria-disabled={item.disabled || undefined}
            className={[
              'app-context-item',
              item.danger ? 'is-danger' : '',
              item.id === activeId ? 'is-active' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            onMouseEnter={() => {
              if (!item.disabled) setActiveId(item.id);
            }}
            onClick={() => {
              if (item.disabled) return;
              item.onSelect();
              onClose();
            }}
          >
            {item.icon && (
              <span className="app-context-item-icon" aria-hidden="true">
                {item.icon}
              </span>
            )}
            <span className="app-context-item-label">{item.label}</span>
            {item.shortcut && <span className="app-context-item-shortcut">{item.shortcut}</span>}
          </button>
        </React.Fragment>
      ))}
    </div>
  );

  return createPortal(menu, document.body);
}
