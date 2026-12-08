import { useCallback, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import { isEditableTarget } from '../../utils/nativeContextMenu';

export interface ContextMenuState<T> {
  x: number;
  y: number;
  payload: T;
  /** True when the menu was opened with Shift+F10 instead of the mouse. */
  viaKeyboard: boolean;
}

/** True when the event target owns its own native editing menu. */
export { isEditableTarget };

/** Shift+F10 is the standard keyboard replacement for a right-click. */
export function isContextMenuKey(event: { key: string; shiftKey: boolean }): boolean {
  return event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
}

/** Anchor a keyboard-opened menu just under the focused row. */
export function contextMenuAnchorFromElement(element: HTMLElement): { x: number; y: number } {
  const rect = element.getBoundingClientRect();
  return {
    x: Math.round(rect.left + Math.min(24, Math.max(0, rect.width / 2))),
    y: Math.round(rect.top + Math.min(Math.max(rect.height, 0), 28)),
  };
}

/**
 * Cursor-anchored context-menu state. Callers decide what the menu renders;
 * this hook only captures the position and the row being acted on.
 */
export function useContextMenu<T>() {
  const [contextMenu, setContextMenu] = useState<ContextMenuState<T> | null>(null);

  const openContextMenuAt = useCallback((x: number, y: number, payload: T, viaKeyboard = false) => {
    setContextMenu({ x, y, payload, viaKeyboard });
  }, []);

  const openContextMenu = useCallback((event: ReactMouseEvent, payload: T) => {
    if (isEditableTarget(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    openContextMenuAt(event.clientX, event.clientY, payload);
  }, [openContextMenuAt]);

  const closeContextMenu = useCallback(() => setContextMenu(null), []);

  return { contextMenu, openContextMenu, openContextMenuAt, closeContextMenu } as const;
}

/** Keyboard entry point shared by every row that supports a context menu. */
export function openContextMenuFromKeyboard<T>(
  event: ReactKeyboardEvent<HTMLElement>,
  openAt: (x: number, y: number, payload: T, viaKeyboard?: boolean) => void,
  payload: T
): void {
  if (!isContextMenuKey(event)) return;
  event.preventDefault();
  const { x, y } = contextMenuAnchorFromElement(event.currentTarget);
  openAt(x, y, payload, true);
}
