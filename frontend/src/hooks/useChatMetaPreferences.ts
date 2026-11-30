import { useEffect, useState } from 'react';

export const TOKEN_STRIP_KEY = 'tline-chat-token-strip';
export const CHAT_META_PREF_EVENT = 'tline-chat-meta-preference-change';

export function isTokenStripEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(TOKEN_STRIP_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setTokenStripEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TOKEN_STRIP_KEY, enabled ? 'on' : 'off');
  } catch {
    // Storage can be unavailable in private mode; the live event still applies.
  }
  window.dispatchEvent(
    new CustomEvent(CHAT_META_PREF_EVENT, { detail: { tokenStripEnabled: enabled } })
  );
}

export function useTokenStripEnabled(): boolean {
  const [enabled, setEnabled] = useState(isTokenStripEnabled);

  useEffect(() => {
    const syncFromStorage = () => setEnabled(isTokenStripEnabled());
    const syncFromEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ tokenStripEnabled?: boolean }>).detail;
      if (typeof detail?.tokenStripEnabled === 'boolean') {
        setEnabled(detail.tokenStripEnabled);
        return;
      }
      syncFromStorage();
    };
    window.addEventListener(CHAT_META_PREF_EVENT, syncFromEvent);
    window.addEventListener('storage', syncFromStorage);
    return () => {
      window.removeEventListener(CHAT_META_PREF_EVENT, syncFromEvent);
      window.removeEventListener('storage', syncFromStorage);
    };
  }, []);

  return enabled;
}
