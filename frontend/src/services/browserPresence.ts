/**
 * Read-only projection of the embedded real browsers, keyed by browser profile.
 *
 * The native browser keeps ownership of rendering and input. This store only
 * mirrors the identity, current navigation, and the verified SuperAgent claim so
 * desktop surfaces (tab strip, assistant panel) can show which browser tab an
 * agent is genuinely attached to. Nothing here can drive the browser.
 */

import type { ControlMode, GatewayClaim } from '../components/browser/browserTypes';

export interface BrowserPresence {
  tabId: string;
  profileId: string;
  generation: string;
  targetId: string;
  title: string;
  url: string;
  claim: GatewayClaim | null;
  controlMode: ControlMode | null;
  registeredUntil: number | null;
  /** The owned window is docked, so another surface may host it natively. */
  docked: boolean;
  updatedAt: number;
}

export type BrowserPresenceInput = Omit<BrowserPresence, 'updatedAt'>;

type Listener = () => void;

const entries = new Map<string, BrowserPresence>();
const listeners = new Set<Listener>();
let snapshot: ReadonlyMap<string, BrowserPresence> = new Map();

function sameAgent(left: GatewayClaim | null, right: GatewayClaim | null): boolean {
  if (left === null || right === null) return left === right;
  return left.agentId === right.agentId && left.mode === right.mode && left.participants === right.participants;
}

function isUnchanged(current: BrowserPresence | undefined, next: BrowserPresenceInput): boolean {
  if (!current) return false;
  return current.tabId === next.tabId &&
    current.profileId === next.profileId &&
    current.generation === next.generation &&
    current.targetId === next.targetId &&
    current.title === next.title &&
    current.url === next.url &&
    current.controlMode === next.controlMode &&
    current.registeredUntil === next.registeredUntil &&
    current.docked === next.docked &&
    sameAgent(current.claim, next.claim);
}

function commit(): void {
  snapshot = new Map(entries);
  for (const listener of listeners) {
    try {
      listener();
    } catch (error) {
      console.error('[browserPresence] listener failed', error);
    }
  }
}

export const browserPresence = {
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  getSnapshot(): ReadonlyMap<string, BrowserPresence> {
    return snapshot;
  },

  /** Publishes the latest observed state for one profile. Field-identical
   * publishes are ignored so 3-second target polling never re-renders the UI. */
  publish(input: BrowserPresenceInput): void {
    if (!input.profileId) return;
    if (isUnchanged(entries.get(input.profileId), input)) return;
    entries.set(input.profileId, { ...input, updatedAt: Date.now() });
    commit();
  },

  /** Drops a profile when its browser tab stops or unmounts. */
  clear(profileId: string): void {
    if (!entries.delete(profileId)) return;
    commit();
  },

  /** Test isolation only. */
  reset(): void {
    entries.clear();
    listeners.clear();
    snapshot = new Map();
  },
};

/** The agent actually holding a CDP claim on this browser tab. */
export function attachedClaim(presence: BrowserPresence | undefined): GatewayClaim | null {
  return presence?.claim ?? null;
}
