/**
 * The desktop shell embeds a browser view, so an unhandled right-click shows
 * the WebView menu (Back, Reload, Save as, Print) instead of app actions.
 * Every covered surface already prevents the default itself; this guard covers
 * the remaining chrome while leaving text fields on their native edit menu.
 */

export function isEditableTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  const tag = element.tagName?.toLowerCase();
  if (tag === 'input' || tag === 'textarea') return true;
  if (element.isContentEditable === true) return true;
  // A node nested inside a contenteditable host still belongs to that editor.
  const editableHost = element.closest?.('input, textarea, [contenteditable]');
  if (!editableHost) return false;
  return editableHost.getAttribute('contenteditable') !== 'false';
}

export interface NativeContextMenuEvent {
  target: EventTarget | null;
  defaultPrevented: boolean;
}

export function shouldSuppressNativeContextMenu(event: NativeContextMenuEvent): boolean {
  if (event.defaultPrevented) return false;
  const target = event.target as HTMLElement | null;
  if (isEditableTarget(event.target)) return false;
  // Explicit escape hatch for embeds that own their context menu.
  if (target?.closest?.('[data-native-context-menu]')) return false;
  return true;
}

export function installNativeContextMenuSuppression(): () => void {
  if (typeof window === 'undefined') return () => {};

  const handler = (event: MouseEvent) => {
    if (shouldSuppressNativeContextMenu(event)) event.preventDefault();
  };

  window.addEventListener('contextmenu', handler);
  return () => window.removeEventListener('contextmenu', handler);
}
