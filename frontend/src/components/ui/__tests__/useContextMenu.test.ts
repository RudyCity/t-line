// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  contextMenuAnchorFromElement,
  isContextMenuKey,
  isEditableTarget,
} from '../useContextMenu';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('keyboard context menu entry', () => {
  it('recognises Shift+F10 and the context-menu key', () => {
    expect(isContextMenuKey({ key: 'F10', shiftKey: true })).toBe(true);
    expect(isContextMenuKey({ key: 'ContextMenu', shiftKey: false })).toBe(true);
    expect(isContextMenuKey({ key: 'F10', shiftKey: false })).toBe(false);
    expect(isContextMenuKey({ key: 'Enter', shiftKey: true })).toBe(false);
  });

  it('anchors the menu just under the focused row', () => {
    const element = document.createElement('div');
    element.getBoundingClientRect = () =>
      ({ left: 100, top: 200, width: 300, height: 40 }) as DOMRect;

    expect(contextMenuAnchorFromElement(element)).toEqual({ x: 124, y: 228 });
  });

  it('does not treat plain chrome or text fields the same way', () => {
    expect(isEditableTarget(document.createElement('textarea'))).toBe(true);
    expect(isEditableTarget(document.createElement('div'))).toBe(false);
  });
});
