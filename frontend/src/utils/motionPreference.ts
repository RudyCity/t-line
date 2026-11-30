/**
 * Device-aware default for T-Line's ambient-motion switch.
 *
 * Ambient animation is what keeps the transparent desktop window recompositing
 * while idle (see styles/motion.css and AGENTS.md), so a battery-powered
 * machine starts with it off, and so does any machine whose OS asks for
 * reduced motion. An explicit choice saved by the user always wins: this module
 * only ever answers "what would the default be if nobody had chosen yet".
 */
export type MotionPreference = 'minimal' | 'off';

export const MOTION_STORAGE_KEY = 'tline-calm-motion';

/** Fired by applyCalmPreferences so surfaces such as the footer can follow it. */
export const MOTION_CHANGE_EVENT = 'tline-motion-change';

export type MotionOrigin = 'preference' | 'reduced-motion' | 'battery' | 'desktop';

export interface MotionStatus {
  motion: MotionPreference;
  origin: MotionOrigin;
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

type BatteryLike = { charging?: boolean };
type NavigatorWithBattery = Navigator & { getBattery?: () => Promise<BatteryLike> };

/** null = not probed yet, false = mains powered, true = battery present. */
let batteryPoweredDevice: boolean | null = null;

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

export function hasExplicitMotionPreference(): boolean {
  try {
    const stored = localStorage.getItem(MOTION_STORAGE_KEY);
    return stored === 'minimal' || stored === 'off';
  } catch {
    return false;
  }
}

/** Synchronous default. Uses the cached battery hint so callers stay cheap. */
export function resolveDefaultMotion(): MotionPreference {
  if (prefersReducedMotion()) return 'off';
  return batteryPoweredDevice === true ? 'off' : 'minimal';
}

/**
 * Probes the device once and reports when the resolved default changes.
 *
 * `onResolved` runs only when the user has not saved a preference, so the
 * probe can never overwrite an explicit choice. A missing Battery Status API is
 * treated as a mains-powered machine, which keeps the richer default.
 */
export function primeDeviceMotionHint(onResolved: () => void): () => void {
  let cancelled = false;

  const probe = async () => {
    const batteryApi = (navigator as NavigatorWithBattery).getBattery;
    if (typeof batteryApi !== 'function') return;
    try {
      const battery = await batteryApi.call(navigator);
      if (cancelled || hasExplicitMotionPreference()) return;
      const batteryPresent = battery !== null && battery !== undefined;
      if (batteryPresent === batteryPoweredDevice) return;
      batteryPoweredDevice = batteryPresent;
      onResolved();
    } catch {
      // Fail-safe: an unavailable probe keeps the desktop default.
    }
  };

  void probe();

  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {
      cancelled = true;
    };
  }

  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  const onChange = () => {
    if (cancelled || hasExplicitMotionPreference()) return;
    onResolved();
  };
  query.addEventListener?.('change', onChange);

  return () => {
    cancelled = true;
    query.removeEventListener?.('change', onChange);
  };
}

/** Test seam: clears the cached device hint. */
export function resetMotionHintsForTest(): void {
  batteryPoweredDevice = null;
}

/** Current preference plus the reason it was chosen, for read-only surfaces. */
export function describeMotionOrigin(): MotionStatus {
  if (hasExplicitMotionPreference()) {
    let stored: MotionPreference = 'minimal';
    try {
      stored = localStorage.getItem(MOTION_STORAGE_KEY) === 'off' ? 'off' : 'minimal';
    } catch {
      stored = 'minimal';
    }
    return { motion: stored, origin: 'preference' };
  }
  if (prefersReducedMotion()) return { motion: 'off', origin: 'reduced-motion' };
  if (batteryPoweredDevice === true) return { motion: 'off', origin: 'battery' };
  return { motion: 'minimal', origin: 'desktop' };
}
