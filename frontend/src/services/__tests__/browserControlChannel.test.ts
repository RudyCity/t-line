import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserControlChannel } from '../browserControlChannel';

describe('browserControlChannel', () => {
  afterEach(() => {
    browserControlChannel.reset();
  });

  it('delivers a typed control request to local listeners', () => {
    const handler = vi.fn();
    const unsubscribe = browserControlChannel.onAction(handler);

    browserControlChannel.emitAction({ type: 'set_control_mode', profileId: 'pbrowser1', mode: 'human' });

    expect(handler).toHaveBeenCalledWith({ type: 'set_control_mode', profileId: 'pbrowser1', mode: 'human' });
    unsubscribe();
  });

  it('drops malformed profile ids and unknown modes', () => {
    const handler = vi.fn();
    browserControlChannel.onAction(handler);

    browserControlChannel.emitAction({ type: 'set_control_mode', profileId: '../escape', mode: 'human' });
    browserControlChannel.emitAction({ type: 'set_control_mode', profileId: '', mode: 'human' });
    browserControlChannel.emitAction({
      type: 'set_control_mode', profileId: 'pbrowser1', mode: 'root' as never,
    });

    expect(handler).not.toHaveBeenCalled();
  });

  it('stops delivering after unsubscribe', () => {
    const handler = vi.fn();
    const unsubscribe = browserControlChannel.onAction(handler);
    unsubscribe();

    browserControlChannel.emitAction({ type: 'set_control_mode', profileId: 'pbrowser1', mode: 'agent' });

    expect(handler).not.toHaveBeenCalled();
  });
});
