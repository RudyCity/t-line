// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  installNativeContextMenuSuppression,
  shouldSuppressNativeContextMenu,
} from '../nativeContextMenu';

let uninstall = () => {};

const dispatchContextMenu = (target: Element): MouseEvent => {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
};

afterEach(() => {
  uninstall();
  uninstall = () => {};
  document.body.innerHTML = '';
});

describe('shouldSuppressNativeContextMenu', () => {
  it('suppresses the native menu on plain interface chrome', () => {
    expect(shouldSuppressNativeContextMenu({ target: document.createElement('div'), defaultPrevented: false })).toBe(true);
  });

  it('keeps the native edit menu for inputs and textareas', () => {
    expect(shouldSuppressNativeContextMenu({ target: document.createElement('input'), defaultPrevented: false })).toBe(false);
    expect(shouldSuppressNativeContextMenu({ target: document.createElement('textarea'), defaultPrevented: false })).toBe(false);
  });

  it('keeps the native menu for contenteditable hosts', () => {
    const host = document.createElement('div');
    host.setAttribute('contenteditable', 'true');
    expect(shouldSuppressNativeContextMenu({ target: host, defaultPrevented: false })).toBe(false);
  });

  it('treats nodes nested inside a contenteditable host as editable', () => {
    const host = document.createElement('div');
    host.setAttribute('contenteditable', 'true');
    const label = document.createElement('span');
    host.appendChild(label);

    expect(shouldSuppressNativeContextMenu({ target: label, defaultPrevented: false })).toBe(false);
  });

  it('respects an explicit opt-out and already-handled events', () => {
    const optedOut = document.createElement('div');
    optedOut.setAttribute('data-native-context-menu', '');
    const child = document.createElement('span');
    optedOut.appendChild(child);

    expect(shouldSuppressNativeContextMenu({ target: child, defaultPrevented: false })).toBe(false);
    expect(shouldSuppressNativeContextMenu({ target: document.createElement('div'), defaultPrevented: true })).toBe(false);
  });
});

describe('installNativeContextMenuSuppression', () => {
  it('prevents the default on chrome and leaves inputs alone', () => {
    uninstall = installNativeContextMenuSuppression();
    const div = document.createElement('div');
    const input = document.createElement('input');
    document.body.append(div, input);

    expect(dispatchContextMenu(div).defaultPrevented).toBe(true);
    expect(dispatchContextMenu(input).defaultPrevented).toBe(false);
  });

  it('stops listening after uninstall', () => {
    const remove = installNativeContextMenuSuppression();
    remove();
    const div = document.createElement('div');
    document.body.appendChild(div);

    expect(dispatchContextMenu(div).defaultPrevented).toBe(false);
  });
});
