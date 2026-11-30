import { useEffect } from 'react';
import { browserTabChannel } from '../services/browserTabChannel';
import type { TabData } from './useTerminals';

interface BrowserTabHandoffOptions {
  tabs: TabData[];
  setActiveTabId: (tabId: string) => void;
}

/**
 * Focuses a browser tab requested by the assistant panel.
 *
 * Fails closed: an unknown, non-browser, or detached target is ignored instead
 * of falling back to whatever tab is currently active.
 */
export function useBrowserTabHandoff({ tabs, setActiveTabId }: BrowserTabHandoffOptions): void {
  useEffect(() => {
    return browserTabChannel.onAction(action => {
      if (action.type !== 'focus_tab') return;
      const tab = tabs.find(candidate => candidate.id === action.tabId);
      if (!tab || tab.type !== 'browser' || tab.isDetached) return;
      setActiveTabId(tab.id);
    });
  }, [tabs, setActiveTabId]);
}
