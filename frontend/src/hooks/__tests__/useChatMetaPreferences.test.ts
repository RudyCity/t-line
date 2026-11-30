import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  CHAT_META_PREF_EVENT,
  TOKEN_STRIP_KEY,
  isTokenStripEnabled,
  setTokenStripEnabled,
  useTokenStripEnabled,
} from '../useChatMetaPreferences';

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('useChatMetaPreferences', () => {
  it('defaults to enabled when nothing has been stored', () => {
    expect(isTokenStripEnabled()).toBe(true);
    const { result } = renderHook(() => useTokenStripEnabled());
    expect(result.current).toBe(true);
  });

  it('persists the off value and updates mounted consumers', () => {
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
    const { result } = renderHook(() => useTokenStripEnabled());
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    try {
      act(() => setTokenStripEnabled(false));
      expect(result.current).toBe(false);
      expect(localStorage.getItem(TOKEN_STRIP_KEY)).toBeNull();
    } finally {
      setItemSpy.mockRestore();
    }
  });

  it('reacts to a storage event written by another window', () => {
    const { result } = renderHook(() => useTokenStripEnabled());

    act(() => {
      localStorage.setItem(TOKEN_STRIP_KEY, 'off');
      window.dispatchEvent(new StorageEvent('storage', { key: TOKEN_STRIP_KEY, newValue: 'off' }));
    });

    expect(result.current).toBe(false);
  });

  it('broadcasts the new preference through the shared custom event', () => {
    const listener = vi.fn();
    window.addEventListener(CHAT_META_PREF_EVENT, listener);

    setTokenStripEnabled(false);

    expect(listener).toHaveBeenCalledTimes(1);
    const event = listener.mock.calls[0][0] as CustomEvent<{ tokenStripEnabled: boolean }>;
    expect(event.detail.tokenStripEnabled).toBe(false);

    window.removeEventListener(CHAT_META_PREF_EVENT, listener);
  });
});
