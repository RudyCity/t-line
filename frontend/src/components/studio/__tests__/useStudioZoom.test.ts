import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import {
  clampStudioZoom,
  useStudioZoom,
  STUDIO_ZOOM_DEFAULT,
  STUDIO_ZOOM_MAX,
  STUDIO_ZOOM_MIN,
  STUDIO_ZOOM_STEP,
  STUDIO_ZOOM_STORAGE_KEY,
} from '../useStudioZoom';

function dispatchKeydown(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('konstanta zoom Studio', () => {
  it('memiliki nilai MIN/MAX/STEP/DEFAULT dan storage key sesuai kontrak', () => {
    expect(STUDIO_ZOOM_MIN).toBe(0.5);
    expect(STUDIO_ZOOM_MAX).toBe(2);
    expect(STUDIO_ZOOM_STEP).toBe(0.1);
    expect(STUDIO_ZOOM_DEFAULT).toBe(1);
    expect(STUDIO_ZOOM_STORAGE_KEY).toBe('tline-studio-zoom');
  });
});

describe('clampStudioZoom', () => {
  it('mengembalikan MIN untuk nilai di bawah MIN', () => {
    expect(clampStudioZoom(0.1)).toBe(STUDIO_ZOOM_MIN);
    expect(clampStudioZoom(0)).toBe(STUDIO_ZOOM_MIN);
    expect(clampStudioZoom(-3)).toBe(STUDIO_ZOOM_MIN);
    expect(clampStudioZoom(STUDIO_ZOOM_MIN)).toBe(STUDIO_ZOOM_MIN);
  });

  it('mengembalikan MAX untuk nilai di atas MAX', () => {
    expect(clampStudioZoom(2.5)).toBe(STUDIO_ZOOM_MAX);
    expect(clampStudioZoom(99)).toBe(STUDIO_ZOOM_MAX);
    expect(clampStudioZoom(STUDIO_ZOOM_MAX)).toBe(STUDIO_ZOOM_MAX);
  });

  it('mengembalikan DEFAULT untuk NaN dan Infinity', () => {
    expect(clampStudioZoom(NaN)).toBe(STUDIO_ZOOM_DEFAULT);
    expect(clampStudioZoom(Infinity)).toBe(STUDIO_ZOOM_DEFAULT);
    expect(clampStudioZoom(-Infinity)).toBe(STUDIO_ZOOM_DEFAULT);
  });

  it('membulatkan ke 2 desimal', () => {
    expect(clampStudioZoom(1.234)).toBe(1.23);
    expect(clampStudioZoom(1.236)).toBe(1.24);
    expect(clampStudioZoom(1.5)).toBe(1.5);
    expect(clampStudioZoom(1)).toBe(1);
  });
});

describe('useStudioZoom actions', () => {
  it('zoomIn menaikkan zoom sebesar STEP (0.1)', () => {
    const { result } = renderHook(() => useStudioZoom(true));
    expect(result.current.zoom).toBe(1);

    act(() => result.current.zoomIn());
    expect(result.current.zoom).toBe(1.1);

    act(() => result.current.zoomIn());
    expect(result.current.zoom).toBe(1.2);
  });

  it('zoomOut menurunkan zoom sebesar STEP (0.1)', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    act(() => result.current.zoomOut());
    expect(result.current.zoom).toBe(0.9);

    act(() => result.current.zoomOut());
    expect(result.current.zoom).toBe(0.8);
  });

  it('zoomIn berhenti di MAX', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    act(() => result.current.setZoom(1.95));
    act(() => result.current.zoomIn());
    expect(result.current.zoom).toBe(STUDIO_ZOOM_MAX);

    act(() => result.current.zoomIn());
    expect(result.current.zoom).toBe(STUDIO_ZOOM_MAX);
  });

  it('zoomOut berhenti di MIN', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    act(() => result.current.setZoom(0.55));
    act(() => result.current.zoomOut());
    expect(result.current.zoom).toBe(STUDIO_ZOOM_MIN);

    act(() => result.current.zoomOut());
    expect(result.current.zoom).toBe(STUDIO_ZOOM_MIN);
  });

  it('resetZoom mengembalikan zoom ke DEFAULT (1)', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    act(() => result.current.setZoom(1.8));
    expect(result.current.zoom).toBe(1.8);

    act(() => result.current.resetZoom());
    expect(result.current.zoom).toBe(STUDIO_ZOOM_DEFAULT);
  });

  it('setZoom menerapkan clamp dan rounding', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    act(() => result.current.setZoom(99));
    expect(result.current.zoom).toBe(STUDIO_ZOOM_MAX);

    act(() => result.current.setZoom(0));
    expect(result.current.zoom).toBe(STUDIO_ZOOM_MIN);

    act(() => result.current.setZoom(1.234));
    expect(result.current.zoom).toBe(1.23);

    act(() => result.current.setZoom(NaN));
    expect(result.current.zoom).toBe(STUDIO_ZOOM_DEFAULT);
  });
});

describe('useStudioZoom keyboard shortcuts', () => {
  it('Ctrl+= menaikkan zoom dan mencegah default', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    const event = dispatchKeydown({ key: '=', ctrlKey: true });

    expect(result.current.zoom).toBe(1.1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('Ctrl++ (key +) menaikkan zoom', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    const event = dispatchKeydown({ key: '+', ctrlKey: true, shiftKey: true });

    expect(result.current.zoom).toBe(1.1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('Ctrl+NumpadAdd menaikkan zoom', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    const event = dispatchKeydown({ code: 'NumpadAdd', ctrlKey: true });

    expect(result.current.zoom).toBe(1.1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('Cmd+= (metaKey) menaikkan zoom', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    const event = dispatchKeydown({ key: '=', metaKey: true });

    expect(result.current.zoom).toBe(1.1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('Ctrl+- menurunkan zoom dan mencegah default', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    const event = dispatchKeydown({ key: '-', ctrlKey: true });

    expect(result.current.zoom).toBe(0.9);
    expect(event.defaultPrevented).toBe(true);
  });

  it('Ctrl+NumpadSubtract menurunkan zoom', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    const event = dispatchKeydown({ code: 'NumpadSubtract', ctrlKey: true });

    expect(result.current.zoom).toBe(0.9);
    expect(event.defaultPrevented).toBe(true);
  });

  it('Ctrl+0 mereset zoom ke DEFAULT dan mencegah default', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    act(() => result.current.setZoom(1.6));
    const event = dispatchKeydown({ key: '0', ctrlKey: true });

    expect(result.current.zoom).toBe(STUDIO_ZOOM_DEFAULT);
    expect(event.defaultPrevented).toBe(true);
  });

  it('Ctrl+Numpad0 mereset zoom ke DEFAULT', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    act(() => result.current.setZoom(0.7));
    const event = dispatchKeydown({ code: 'Numpad0', ctrlKey: true });

    expect(result.current.zoom).toBe(STUDIO_ZOOM_DEFAULT);
    expect(event.defaultPrevented).toBe(true);
  });

  it('tombol tanpa modifier tidak mengubah zoom', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    const event = dispatchKeydown({ key: '=' });

    expect(result.current.zoom).toBe(1);
    expect(event.defaultPrevented).toBe(false);
  });

  it('Ctrl+Alt (AltGr) tidak mengubah zoom', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    const event = dispatchKeydown({ key: '=', ctrlKey: true, altKey: true });

    expect(result.current.zoom).toBe(1);
    expect(event.defaultPrevented).toBe(false);
  });
});

describe('useStudioZoom guard isActive', () => {
  it('shortcut tidak mengubah zoom saat isActive=false', () => {
    const { result } = renderHook(() => useStudioZoom(false));

    const eventIn = dispatchKeydown({ key: '=', ctrlKey: true });
    const eventOut = dispatchKeydown({ key: '-', ctrlKey: true });
    const eventReset = dispatchKeydown({ key: '0', ctrlKey: true });

    expect(result.current.zoom).toBe(1);
    expect(eventIn.defaultPrevented).toBe(false);
    expect(eventOut.defaultPrevented).toBe(false);
    expect(eventReset.defaultPrevented).toBe(false);
  });

  it('shortcut aktif mengikuti perubahan isActive (false→true→false)', () => {
    const { result, rerender } = renderHook(
      ({ isActive }: { isActive: boolean }) => useStudioZoom(isActive),
      { initialProps: { isActive: false } }
    );

    dispatchKeydown({ key: '=', ctrlKey: true });
    expect(result.current.zoom).toBe(1);

    rerender({ isActive: true });
    dispatchKeydown({ key: '=', ctrlKey: true });
    expect(result.current.zoom).toBe(1.1);

    rerender({ isActive: false });
    dispatchKeydown({ key: '=', ctrlKey: true });
    expect(result.current.zoom).toBe(1.1);
  });
});

describe('useStudioZoom persist localStorage', () => {
  it('menyimpan zoom ke localStorage key tline-studio-zoom setiap berubah', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    expect(localStorage.getItem(STUDIO_ZOOM_STORAGE_KEY)).toBe('1');

    act(() => result.current.zoomIn());
    expect(localStorage.getItem(STUDIO_ZOOM_STORAGE_KEY)).toBe('1.1');

    act(() => result.current.setZoom(1.5));
    expect(localStorage.getItem(STUDIO_ZOOM_STORAGE_KEY)).toBe('1.5');
  });

  it('membaca zoom awal dari localStorage bila valid', () => {
    localStorage.setItem(STUDIO_ZOOM_STORAGE_KEY, '1.5');

    const { result } = renderHook(() => useStudioZoom(true));

    expect(result.current.zoom).toBe(1.5);
  });

  it('fallback ke DEFAULT bila nilai tersimpan invalid/rusak', () => {
    localStorage.setItem(STUDIO_ZOOM_STORAGE_KEY, 'bukan-angka');

    const { result } = renderHook(() => useStudioZoom(true));

    expect(result.current.zoom).toBe(STUDIO_ZOOM_DEFAULT);
  });

  it('meng-clamp nilai awal dari localStorage yang di luar rentang', () => {
    localStorage.setItem(STUDIO_ZOOM_STORAGE_KEY, '99');
    const high = renderHook(() => useStudioZoom(true));
    expect(high.result.current.zoom).toBe(STUDIO_ZOOM_MAX);
    high.unmount();

    localStorage.setItem(STUDIO_ZOOM_STORAGE_KEY, '0.1');
    const low = renderHook(() => useStudioZoom(true));
    expect(low.result.current.zoom).toBe(STUDIO_ZOOM_MIN);
    low.unmount();
  });

  it('memakai DEFAULT bila belum ada nilai tersimpan', () => {
    const { result } = renderHook(() => useStudioZoom(true));

    expect(result.current.zoom).toBe(STUDIO_ZOOM_DEFAULT);
  });
});

describe('useStudioZoom cleanup', () => {
  it('melepas listener keyboard saat unmount', () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const { result, unmount } = renderHook(() => useStudioZoom(true));

    dispatchKeydown({ key: '=', ctrlKey: true });
    expect(result.current.zoom).toBe(1.1);

    unmount();

    expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function), { capture: true });

    const event = new KeyboardEvent('keydown', {
      key: '=',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    expect(() => window.dispatchEvent(event)).not.toThrow();
    expect(event.defaultPrevented).toBe(false);
  });
});
