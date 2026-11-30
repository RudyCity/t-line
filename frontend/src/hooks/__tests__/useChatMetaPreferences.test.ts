import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  CHAT_META_DEFAULTS,
  CHAT_META_PREF_EVENT,
  MODEL_KEY,
  TIMESTAMP_KEY,
  TOKEN_STRIP_KEY,
  isTokenStripEnabled,
  readChatMetaPreference,
  readChatMetaPreferences,
  resetChatMetaPreferences,
  setChatMetaPreference,
  setTokenStripEnabled,
  useChatMetaPreferences,
  useTokenStripEnabled,
} from '../useChatMetaPreferences';

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('useChatMetaPreferences', () => {
  it('defaults every chat meta preference to on', () => {
    expect(TOKEN_STRIP_KEY).toBe('tline-chat-token-strip');
    expect(readChatMetaPreferences()).toEqual({ tokenStrip: true, model: true, timestamp: true });
    expect(isTokenStripEnabled()).toBe(true);

    const { result } = renderHook(() => useChatMetaPreferences());
    expect(result.current).toEqual({ tokenStrip: true, model: true, timestamp: true });
  });

  it('keeps every preference on its own legacy-compatible storage key', () => {
    localStorage.setItem(TOKEN_STRIP_KEY, 'off');
    expect(readChatMetaPreference('tokenStrip')).toBe(false);
    expect(readChatMetaPreference('model')).toBe(true);
    expect(readChatMetaPreference('timestamp')).toBe(true);

    localStorage.setItem(MODEL_KEY, 'off');
    expect(readChatMetaPreferences()).toEqual({ tokenStrip: false, model: false, timestamp: true });

    localStorage.setItem(TIMESTAMP_KEY, 'off');
    expect(readChatMetaPreferences()).toEqual({ tokenStrip: false, model: false, timestamp: false });
  });

  it('updates mounted consumers per key without touching the other preferences', () => {
    const { result } = renderHook(() => useChatMetaPreferences());

    act(() => setChatMetaPreference('model', false));
    expect(localStorage.getItem(MODEL_KEY)).toBe('off');
    expect(result.current).toEqual({ tokenStrip: true, model: false, timestamp: true });

    act(() => setChatMetaPreference('model', true));
    expect(localStorage.getItem(MODEL_KEY)).toBe('on');
    expect(result.current).toEqual({ tokenStrip: true, model: true, timestamp: true });
  });

  it('keeps the token strip helpers backwards compatible', () => {
    const { result } = renderHook(() => useTokenStripEnabled());

    act(() => setTokenStripEnabled(false));
    expect(localStorage.getItem(TOKEN_STRIP_KEY)).toBe('off');
    expect(isTokenStripEnabled()).toBe(false);
    expect(result.current).toBe(false);

    act(() => setTokenStripEnabled(true));
    expect(localStorage.getItem(TOKEN_STRIP_KEY)).toBe('on');
    expect(result.current).toBe(true);
  });

  it('honours the event detail when storage writes are rejected', () => {
    const { result } = renderHook(() => useChatMetaPreferences());
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    try {
      act(() => setChatMetaPreference('timestamp', false));
      expect(result.current).toEqual({ tokenStrip: true, model: true, timestamp: false });
      expect(localStorage.getItem(TIMESTAMP_KEY)).toBeNull();
    } finally {
      setItemSpy.mockRestore();
    }
  });

  it('reacts to a storage event written by another window', () => {
    const { result } = renderHook(() => useChatMetaPreferences());

    act(() => {
      localStorage.setItem(MODEL_KEY, 'off');
      window.dispatchEvent(new StorageEvent('storage', { key: MODEL_KEY, newValue: 'off' }));
    });

    expect(result.current).toEqual({ tokenStrip: true, model: false, timestamp: true });
  });

  it('broadcasts the changed key through the shared custom event', () => {
    const listener = vi.fn();
    window.addEventListener(CHAT_META_PREF_EVENT, listener);

    setChatMetaPreference('model', false);

    expect(listener).toHaveBeenCalledTimes(1);
    const event = listener.mock.calls[0][0] as CustomEvent<{ key: string; enabled: boolean }>;
    expect(event.detail).toEqual({ key: 'model', enabled: false });

    window.removeEventListener(CHAT_META_PREF_EVENT, listener);
  });

  it('restores every default through resetChatMetaPreferences', () => {
    const listener = vi.fn();
    window.addEventListener(CHAT_META_PREF_EVENT, listener);
    const { result } = renderHook(() => useChatMetaPreferences());

    act(() => {
      setChatMetaPreference('tokenStrip', false);
      setChatMetaPreference('model', false);
      setChatMetaPreference('timestamp', false);
    });
    expect(result.current).toEqual({ tokenStrip: false, model: false, timestamp: false });

    act(() => resetChatMetaPreferences());

    expect(CHAT_META_DEFAULTS).toEqual({ tokenStrip: true, model: true, timestamp: true });
    expect(result.current).toEqual(CHAT_META_DEFAULTS);
    expect(localStorage.getItem(TOKEN_STRIP_KEY)).toBe('on');
    expect(localStorage.getItem(MODEL_KEY)).toBe('on');
    expect(localStorage.getItem(TIMESTAMP_KEY)).toBe('on');
    expect(readChatMetaPreferences()).toEqual(CHAT_META_DEFAULTS);

    const details = listener.mock.calls.map(
      (call) => (call[0] as CustomEvent<{ key: string; enabled: boolean }>).detail
    );
    expect(details.slice(-3)).toEqual([
      { key: 'tokenStrip', enabled: true },
      { key: 'model', enabled: true },
      { key: 'timestamp', enabled: true },
    ]);

    window.removeEventListener(CHAT_META_PREF_EVENT, listener);
  });
});
