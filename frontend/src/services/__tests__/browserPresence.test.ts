import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachedClaim, browserPresence, type BrowserPresenceInput } from '../browserPresence';

const base: BrowserPresenceInput = {
  tabId: 'browser-1',
  profileId: 'pbrowser1',
  generation: 'gen-1',
  targetId: 'TARGET_1',
  title: 'Example',
  url: 'https://example.com/',
  claim: null,
  controlMode: null,
  registeredUntil: null,
  docked: true,
};

describe('browserPresence', () => {
  afterEach(() => {
    browserPresence.reset();
    vi.restoreAllMocks();
  });

  it('publishes an entry and exposes it to subscribers', () => {
    const listener = vi.fn();
    browserPresence.subscribe(listener);

    browserPresence.publish(base);

    expect(listener).toHaveBeenCalledTimes(1);
    expect(browserPresence.getSnapshot().get('pbrowser1')?.tabId).toBe('browser-1');
  });

  it('ignores a field-identical publish so polling never churns the UI', () => {
    const listener = vi.fn();
    browserPresence.subscribe(listener);

    browserPresence.publish(base);
    browserPresence.publish({ ...base });
    browserPresence.publish({ ...base });

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('emits when the verified claim changes', () => {
    const listener = vi.fn();
    browserPresence.publish(base);
    browserPresence.subscribe(listener);

    browserPresence.publish({
      ...base,
      claim: { agentId: 'superagent:main', mode: 'isolated', participants: 2 },
    });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(attachedClaim(browserPresence.getSnapshot().get('pbrowser1'))?.agentId).toBe('superagent:main');
  });

  it('clears an entry when its browser tab stops', () => {
    const listener = vi.fn();
    browserPresence.publish(base);
    browserPresence.subscribe(listener);

    browserPresence.clear('pbrowser1');

    expect(listener).toHaveBeenCalledTimes(1);
    expect(browserPresence.getSnapshot().size).toBe(0);
    expect(attachedClaim(browserPresence.getSnapshot().get('pbrowser1'))).toBeNull();
  });

  it('rejects an entry without a profile id', () => {
    browserPresence.publish({ ...base, profileId: '' });
    expect(browserPresence.getSnapshot().size).toBe(0);
  });
});
