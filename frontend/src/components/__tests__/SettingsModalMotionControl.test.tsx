import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SettingsModal } from '../SettingsModal';

/** Picks a value whether the setting renders as a native select or as the
 * WAI-ARIA combobox from the design system, so a control refactor cannot turn
 * this regression test into noise. */
function chooseMotion(value: 'minimal' | 'off'): void {
  const control = screen.getByRole('combobox', { name: /Interface motion/ });
  if (control.tagName === 'SELECT') {
    fireEvent.change(control, { target: { value } });
    return;
  }
  fireEvent.click(control);
  fireEvent.click(screen.getByRole('option', { name: value === 'off' ? 'Off' : 'Minimal' }));
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = '';
  delete document.documentElement.dataset.calmMotion;
  delete document.documentElement.dataset.calmDensity;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('interface motion control outside the calm palettes', () => {
  it('offers the switch for a non-calm theme and persists the choice', () => {
    render(
      <SettingsModal
        show
        token="test"
        workspacesCount={0}
        onClose={() => undefined}
        showAlert={() => undefined}
        theme="default"
        setTheme={() => undefined}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Appearance/ }));

    const motion = screen.getByRole('combobox', { name: /Interface motion/ });
    expect(motion).toBeTruthy();
    // The calm-only reading density control must stay hidden on a non-calm palette.
    expect(screen.queryByRole('combobox', { name: /Information density/ })).toBeNull();

    chooseMotion('off');

    expect(localStorage.getItem('tline-calm-motion')).toBe('off');
    expect(document.documentElement.dataset.calmMotion).toBe('off');
  });
});
