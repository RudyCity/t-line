export interface ActiveTabCandidate {
  id: string;
  isDetached?: boolean;
}

/**
 * Choose the tab that must become active when the strip already shows tabs but
 * the persisted selection is empty or stale.
 *
 * A restored or re-synced session can arrive with open tabs and no
 * `activeTabId`; the tab strip then renders above a blank content area because
 * every viewer is hidden. `preferredId` is the workspace's remembered tab and
 * wins while it is still visible. Detached tabs are never chosen: their body is
 * rendered by the separate window, not by this one.
 */
export function selectFallbackActiveTab(
  tabs: readonly ActiveTabCandidate[],
  preferredId?: string | null,
): string | null {
  const attached = tabs.filter(tab => !tab.isDetached);
  if (preferredId && attached.some(tab => tab.id === preferredId)) {
    return preferredId;
  }
  return attached.length > 0 ? attached[attached.length - 1].id : null;
}
