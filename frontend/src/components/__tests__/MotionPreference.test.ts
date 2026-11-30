import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyCalmPreferences } from '../../hooks/useThemeAndFonts';
import {
  MOTION_STORAGE_KEY,
  describeMotionOrigin,
  primeDeviceMotionHint,
  resolveDefaultMotion,
  resetMotionHintsForTest,
} from '../../utils/motionPreference';

type MediaListener = () => void;

interface ReducedMotionStub {
  setMatches: (matches: boolean) => void;
  emit: () => void;
}

function stubReducedMotion(initial: boolean): ReducedMotionStub {
  const listeners = new Set<MediaListener>();
  let matches = initial;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) =>
      ({
        get matches() {
          return query.includes('prefers-reduced-motion') ? matches : false;
        },
        media: query,
        onchange: null,
        addEventListener: (_event: string, listener: MediaListener) => {
          listeners.add(listener);
        },
        removeEventListener: (_event: string, listener: MediaListener) => {
          listeners.delete(listener);
        },
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  });
  return {
    setMatches: (next: boolean) => {
      matches = next;
    },
    emit: () => {
      for (const listener of listeners) listener();
    },
  };
}

function stubBattery(present: boolean | 'unavailable'): void {
  if (present === 'unavailable') {
    Reflect.deleteProperty(navigator, 'getBattery');
    return;
  }
  Object.defineProperty(navigator, 'getBattery', {
    configurable: true,
    value: () => Promise.resolve(present ? { charging: false } : null),
  });
}

async function flushProbe(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.calmMotion;
  resetMotionHintsForTest();
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, 'matchMedia');
  Reflect.deleteProperty(navigator, 'getBattery');
  resetMotionHintsForTest();
});

describe('device default for interface motion', () => {
  it('keeps the richer default on a mains-powered machine', () => {
    stubReducedMotion(false);
    stubBattery(false);

    expect(resolveDefaultMotion()).toBe('minimal');
  });

  it('defaults to off when the operating system asks for reduced motion', () => {
    stubReducedMotion(true);
    stubBattery(false);

    expect(resolveDefaultMotion()).toBe('off');
  });

  it('defaults to off on a battery-powered machine once the probe resolves', async () => {
    stubReducedMotion(false);
    stubBattery(true);
    const onResolved = vi.fn();

    primeDeviceMotionHint(onResolved);
    await flushProbe();

    expect(onResolved).toHaveBeenCalledTimes(1);
    expect(resolveDefaultMotion()).toBe('off');
  });

  it('treats an unavailable battery probe as mains powered', async () => {
    stubReducedMotion(false);
    stubBattery('unavailable');

    primeDeviceMotionHint(() => undefined);
    await flushProbe();

    expect(resolveDefaultMotion()).toBe('minimal');
  });

  it('applies the device default to the document when the user has not chosen', async () => {
    stubReducedMotion(false);
    stubBattery(true);

    primeDeviceMotionHint(() => undefined);
    await flushProbe();
    applyCalmPreferences();

    expect(document.documentElement.dataset.calmMotion).toBe('off');
  });

  it('never overrides an explicit preference saved by the user', async () => {
    stubReducedMotion(true);
    stubBattery(true);
    localStorage.setItem(MOTION_STORAGE_KEY, 'minimal');
    const onResolved = vi.fn();

    primeDeviceMotionHint(onResolved);
    await flushProbe();
    applyCalmPreferences();

    expect(onResolved).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.calmMotion).toBe('minimal');
  });

  it('re-applies the default when the OS preference changes at runtime', async () => {
    const media = stubReducedMotion(false);
    stubBattery('unavailable');
    const onResolved = vi.fn();

    primeDeviceMotionHint(onResolved);
    await flushProbe();
    expect(resolveDefaultMotion()).toBe('minimal');

    media.setMatches(true);
    media.emit();

    expect(onResolved).toHaveBeenCalledTimes(1);
    expect(resolveDefaultMotion()).toBe('off');
  });

  it('ignores runtime preference changes once the user has chosen', async () => {
    const media = stubReducedMotion(false);
    stubBattery(true);
    localStorage.setItem(MOTION_STORAGE_KEY, 'minimal');
    const onResolved = vi.fn();

    primeDeviceMotionHint(onResolved);
    await flushProbe();

    media.setMatches(true);
    media.emit();
    applyCalmPreferences();

    expect(onResolved).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.calmMotion).toBe('minimal');
  });
});

describe('motion origin reporting', () => {
  it('reports the operating-system reason', () => {
    stubReducedMotion(true);
    stubBattery(false);

    expect(describeMotionOrigin()).toEqual({ motion: 'off', origin: 'reduced-motion' });
  });

  it('reports the battery reason once the probe resolves', async () => {
    stubReducedMotion(false);
    stubBattery(true);

    primeDeviceMotionHint(() => undefined);
    await flushProbe();

    expect(describeMotionOrigin()).toEqual({ motion: 'off', origin: 'battery' });
  });

  it('reports a saved preference as its own origin', () => {
    stubReducedMotion(true);
    stubBattery(true);
    localStorage.setItem(MOTION_STORAGE_KEY, 'minimal');

    expect(describeMotionOrigin()).toEqual({ motion: 'minimal', origin: 'preference' });
  });

  it('falls back to the desktop default when nothing restricts motion', () => {
    stubReducedMotion(false);
    stubBattery(false);

    expect(describeMotionOrigin()).toEqual({ motion: 'minimal', origin: 'desktop' });
  });
});
