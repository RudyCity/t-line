/**
 * Single-writer arbitration for the one native browser window.
 *
 * The embedded browser is a real OS child window, so exactly one on-screen
 * surface may host it at a time: a browser tab, or the assistant's live card.
 * Every dock writer claims ownership before it reports bounds or visibility.
 */

const owners = new Map<string, string>();

export function claimDock(profileId: string, owner: string): void {
  if (!profileId || !owner) return;
  owners.set(profileId, owner);
}

export function releaseDock(profileId: string, owner: string): void {
  if (owners.get(profileId) === owner) owners.delete(profileId);
}

export function dockOwner(profileId: string): string | null {
  return owners.get(profileId) ?? null;
}

export function ownsDock(profileId: string, owner: string): boolean {
  return owners.get(profileId) === owner;
}

/** Test isolation only. */
export function resetDockOwnership(): void {
  owners.clear();
}
