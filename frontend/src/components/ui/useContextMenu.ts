import { useCallback, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';

export interface ContextMenuState<T> {
  x: number;
  y: number;
  payload: T;
}

/** True when the event target owns its own native editing menu. */
export function isEditableTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  const tag = element.tagName?.toLowerCase();
  return tag === 'input' || tag === 'textarea' || element.isContentEditable === true;
}

/**
 * Cursor-anchored context-menu state. Callers decide what the menu renders;
 * this hook only captures the position and the row being acted on.
 */
export function useContextMenu<T>() {
  const [contextMenu, setContextMenu] = useState<ContextMenuState<T> | null>(null);

  const openContextMenu = useCallback((event: ReactMouseEvent, payload: T) => {
    if (isEditableTarget(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ x: event.clientX, y: event.clientY, payload });
  }, []);

  const closeContextMenu = useCallback(() => setContextMenu(null), []);

  return { contextMenu, openContextMenu, closeContextMenu } as const;
}
