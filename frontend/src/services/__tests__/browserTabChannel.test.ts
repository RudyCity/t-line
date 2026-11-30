import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserTabChannel } from '../browserTabChannel';

describe('browserTabChannel', () => {
  afterEach(() => {
    browserTabChannel.reset();
  });

  it('delivers a typed focus action to local listeners', () => {
    const handler = vi.fn();
    const unsubscribe = browserTabChannel.onAction(handler);

    browserTabChannel.emitAction({ type: 'focus_tab', tabId: 'browser-42' });

    expect(handler).toHaveBeenCalledWith({ type: 'focus_tab', tabId: 'browser-42' });
    expect(browserTabChannel.getRecentReceipts().at(-1)?.handlerCount).toBe(1);
    unsubscribe();
  });

  it('drops malformed actions instead of broadcasting them', () => {
    const handler = vi.fn();
    browserTabChannel.onAction(handler);

    browserTabChannel.emitAction({ type: 'focus_tab', tabId: '../escape' });
    browserTabChannel.emitAction({ type: 'focus_tab', tabId: '' });
    browserTabChannel.emitAction({ type: 'focus_tab', tabId: 'a'.repeat(129) });

    expect(handler).not.toHaveBeenCalled();
  });

  it('stops delivering after unsubscribe', () => {
    const handler = vi.fn();
    const unsubscribe = browserTabChannel.onAction(handler);
    unsubscribe();

    browserTabChannel.emitAction({ type: 'focus_tab', tabId: 'browser-7' });

    expect(handler).not.toHaveBeenCalled();
  });
});
