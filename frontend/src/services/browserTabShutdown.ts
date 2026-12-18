/**
 * Stops the owned real-browser process when its T-Line browser tab is gone.
 *
 * Closing a browser tab only removed the tab itself: the native browser
 * process kept running because nothing called the `browser_stop` command on
 * that path. Tab closures originate from several surfaces (main window tab
 * strip, detached windows, tray menu), so this service is self-contained: any
 * window that can close a tab asks it to stop the browser profile first. It
 * re-checks `browser_sessions` so a fresh generation that already reused the
 * profile is never killed, and a stale-generation attempt is retried once.
 */
import { browserPresence } from './browserPresence';
import { isBrowserSession, tabProfileId } from '../components/browser/browserTypes';

type Invoke = (name: string, args?: Record<string, unknown>) => Promise<unknown>;

function tauriInvoke(): Invoke | null {
  const host = (window as unknown as { __TAURI__?: { core?: { invoke?: unknown } } }).__TAURI__;
  const invoke = host?.core?.invoke;
  return typeof invoke === 'function' ? (invoke as Invoke) : null;
}

const inFlight = new Map<string, Promise<void>>();

/** DOM event any window can fire when it removes a browser tab. useTerminals
 * is a frozen-length file, so its close path dispatches this event and the
 * service installs its own listener instead of hooking import-side code. */
const TAB_CLOSED_EVENT = 'tline-browser-tab-closed';

/** Installs the tab-closed listener once per window. Detached windows run
 * their own App instance and may only close a tab they host; the main window
 * also prunes globally via browserPresence (App.tsx). */
function ensureTabCloseListener(): void {
  const host = window as unknown as { __tlineBrowserTabShutdown?: boolean };
  if (host.__tlineBrowserTabShutdown) return;
  host.__tlineBrowserTabShutdown = true;
  window.addEventListener(TAB_CLOSED_EVENT, (event) => {
    const detail = (event as CustomEvent<{ tabId?: string }>).detail;
    const tabId = detail?.tabId;
    if (!tabId) return;
    fetch(`/api/preview-proxy/purge-tab/${encodeURIComponent(tabId)}`, { method: 'DELETE' }).catch(() => {});
    stopOrphanedBrowser(tabProfileId(tabId));
  });
}

/** Fire-and-forget: stops the owned browser of a closed tab's profile.
 * Callers that know the live generation pass it; unknown-generation callers
 * omit it and the stop retries once with the session's current generation. */
export function stopOrphanedBrowser(profileId: string, generation?: string): void {
  if (!profileId) return;
  const invoke = tauriInvoke();
  if (!invoke) return;
  if (inFlight.has(profileId)) return;
  const run = (async () => {
    try {
      await stopOrphanedBrowserNow(invoke, profileId, generation);
    } finally {
      inFlight.delete(profileId);
    }
  })();
  inFlight.set(profileId, run);
}

ensureTabCloseListener();

async function stopOrphanedBrowserNow(invoke: Invoke, profileId: string, generation?: string): Promise<void> {
  let attempted = generation ?? '';
  if (attempted) {
    const current = await currentGeneration(invoke, profileId);
    if (current !== null && current !== attempted) return;
  } else {
    // Without a known generation, stop whatever single session this profile
    // still owns; the tab that launched it is already gone.
    attempted = (await currentGeneration(invoke, profileId)) ?? '';
    if (!attempted) return;
  }
  try {
    await invoke('browser_stop', { profileId, generation: attempted });
    browserPresence.clear(profileId);
    return;
  } catch {
    // Fall through: the session may have ended on its own or moved generations.
  }
  const retryGeneration = await currentGeneration(invoke, profileId);
  if (retryGeneration === null || retryGeneration === attempted) return;
  try {
    await invoke('browser_stop', { profileId, generation: retryGeneration });
    browserPresence.clear(profileId);
  } catch {
    // The profile is owned by a new session now; leave it running.
  }
}

async function currentGeneration(invoke: Invoke, profileId: string): Promise<string | null> {
  try {
    const raw = await invoke('browser_sessions');
    if (!Array.isArray(raw)) return null;
    const current = raw.filter(isBrowserSession).find(item => item.profileId === profileId);
    return current ? current.generation : null;
  } catch {
    return null;
  }
}
