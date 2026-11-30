import { useEffect, useState } from 'react';

export const TOKEN_STRIP_KEY = 'tline-chat-token-strip';
export const MODEL_KEY = 'tline-chat-show-model';
export const TIMESTAMP_KEY = 'tline-chat-show-timestamp';
export const CHAT_META_PREF_EVENT = 'tline-chat-meta-preference-change';

export type ChatMetaPreference = 'tokenStrip' | 'model' | 'timestamp';

export type ChatMetaPreferences = Record<ChatMetaPreference, boolean>;

export interface ChatMetaPreferenceChangeDetail {
  key: ChatMetaPreference;
  enabled: boolean;
}

const STORAGE_KEYS: Record<ChatMetaPreference, string> = {
  tokenStrip: TOKEN_STRIP_KEY,
  model: MODEL_KEY,
  timestamp: TIMESTAMP_KEY,
};

const PREFERENCE_KEYS: ChatMetaPreference[] = ['tokenStrip', 'model', 'timestamp'];

function isChatMetaPreference(value: unknown): value is ChatMetaPreference {
  return typeof value === 'string' && PREFERENCE_KEYS.includes(value as ChatMetaPreference);
}

export function readChatMetaPreference(key: ChatMetaPreference): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(STORAGE_KEYS[key]) !== 'off';
  } catch {
    return true;
  }
}

export function readChatMetaPreferences(): ChatMetaPreferences {
  return {
    tokenStrip: readChatMetaPreference('tokenStrip'),
    model: readChatMetaPreference('model'),
    timestamp: readChatMetaPreference('timestamp'),
  };
}

export function setChatMetaPreference(key: ChatMetaPreference, enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEYS[key], enabled ? 'on' : 'off');
  } catch {
    // Storage can be unavailable in private mode; the live event still applies.
  }
  window.dispatchEvent(
    new CustomEvent<ChatMetaPreferenceChangeDetail>(CHAT_META_PREF_EVENT, {
      detail: { key, enabled },
    })
  );
}

export const CHAT_META_DEFAULTS: ChatMetaPreferences = {
  tokenStrip: true,
  model: true,
  timestamp: true,
};

export function resetChatMetaPreferences(): void {
  PREFERENCE_KEYS.forEach((key) => setChatMetaPreference(key, CHAT_META_DEFAULTS[key]));
}

export function isTokenStripEnabled(): boolean {
  return readChatMetaPreference('tokenStrip');
}

export function setTokenStripEnabled(enabled: boolean): void {
  setChatMetaPreference('tokenStrip', enabled);
}

function syncPreferencesFromEvent(
  event: Event,
  apply: (key: ChatMetaPreference, enabled: boolean) => void,
  resync: () => void
): void {
  const detail = (event as CustomEvent<Partial<ChatMetaPreferenceChangeDetail>>).detail;
  if (detail && isChatMetaPreference(detail.key) && typeof detail.enabled === 'boolean') {
    apply(detail.key, detail.enabled);
    return;
  }
  resync();
}

export function useChatMetaPreferences(): ChatMetaPreferences {
  const [preferences, setPreferences] = useState<ChatMetaPreferences>(readChatMetaPreferences);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const resync = () => setPreferences(readChatMetaPreferences());
    const apply = (key: ChatMetaPreference, enabled: boolean) =>
      setPreferences((previous) => ({ ...previous, [key]: enabled }));
    const onPreferenceEvent = (event: Event) => syncPreferencesFromEvent(event, apply, resync);
    window.addEventListener(CHAT_META_PREF_EVENT, onPreferenceEvent);
    window.addEventListener('storage', resync);
    return () => {
      window.removeEventListener(CHAT_META_PREF_EVENT, onPreferenceEvent);
      window.removeEventListener('storage', resync);
    };
  }, []);

  return preferences;
}

export function useTokenStripEnabled(): boolean {
  return useChatMetaPreferences().tokenStrip;
}
