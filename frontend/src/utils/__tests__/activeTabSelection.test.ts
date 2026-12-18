import { describe, expect, it } from 'vitest';
import { selectFallbackActiveTab } from '../activeTabSelection';

describe('selectFallbackActiveTab', () => {
  it('returns null when there is nothing to activate', () => {
    expect(selectFallbackActiveTab([])).toBeNull();
  });

  it('picks the newest attached tab when there is no preference', () => {
    expect(
      selectFallbackActiveTab([{ id: 'file-1' }, { id: 'file-2' }, { id: 'file-3' }]),
    ).toBe('file-3');
  });

  it('keeps the remembered workspace tab when it is still visible', () => {
    expect(
      selectFallbackActiveTab([{ id: 'file-1' }, { id: 'file-2' }], 'file-1'),
    ).toBe('file-1');
  });

  it('ignores a remembered tab that was closed and falls back to the newest tab', () => {
    expect(
      selectFallbackActiveTab([{ id: 'file-1' }, { id: 'file-2' }], 'file-9'),
    ).toBe('file-2');
  });

  it('never activates a detached tab whose body lives in another window', () => {
    expect(
      selectFallbackActiveTab([
        { id: 'file-1' },
        { id: 'file-2', isDetached: true },
      ]),
    ).toBe('file-1');
    expect(selectFallbackActiveTab([{ id: 'file-2', isDetached: true }])).toBeNull();
  });
});
