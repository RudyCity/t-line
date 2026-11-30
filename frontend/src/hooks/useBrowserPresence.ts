import { useSyncExternalStore } from 'react';
import { browserPresence, type BrowserPresence } from '../services/browserPresence';

/** Subscribes desktop surfaces to the mirrored embedded-browser state. */
export function useBrowserPresence(): ReadonlyMap<string, BrowserPresence> {
  return useSyncExternalStore(
    browserPresence.subscribe,
    browserPresence.getSnapshot,
    browserPresence.getSnapshot,
  );
}
