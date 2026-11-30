import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DisplayPreferences } from '../settings/DisplayPreferences';
import {
  CHAT_META_DEFAULTS,
  MODEL_KEY,
  TIMESTAMP_KEY,
  TOKEN_STRIP_KEY,
} from '../../hooks/useChatMetaPreferences';

beforeEach(() => localStorage.clear());

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function renderPreferences(theme = 'default', onCalmDensityChange = vi.fn()) {
  render(
    <DisplayPreferences
      theme={theme}
      calmDensity="comfortable"
      onCalmDensityChange={onCalmDensityChange}
    />
  );
  return { onCalmDensityChange };
}

function switchState() {
  return screen.getAllByRole('switch').map((element) => element.getAttribute('aria-checked'));
}

describe('conversation preferences', () => {
  it('renders the three switches at their defaults with no changed marker or reset', () => {
    renderPreferences();

    expect(screen.getAllByRole('switch')).toHaveLength(3);
    expect(switchState()).toEqual(['true', 'true', 'true']);
    expect(screen.queryAllByText('changed')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Reset to defaults' })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('marks only the changed switch and offers a reset once a value drifts', () => {
    renderPreferences();

    fireEvent.click(screen.getByRole('switch', { name: 'Model name in the strip' }));

    expect(localStorage.getItem(MODEL_KEY)).toBe('off');
    expect(switchState()).toEqual(['true', 'false', 'true']);
    expect(screen.getAllByText('changed')).toHaveLength(1);

    const changedSwitch = screen.getByRole('switch', { name: 'Model name in the strip' });
    const hintId = changedSwitch.getAttribute('aria-describedby');
    expect(hintId).toBeTruthy();
    expect(document.getElementById(hintId as string)?.textContent).toBe('Changed from default');

    expect(
      screen.getByRole('switch', { name: 'Token usage and cost strip' }).hasAttribute(
        'aria-describedby'
      )
    ).toBe(false);
    expect(screen.getByRole('button', { name: 'Reset to defaults' })).toBeTruthy();
  });

  it('restores every default from the reset button and hides itself again', () => {
    renderPreferences();

    fireEvent.click(screen.getByRole('switch', { name: 'Token usage and cost strip' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Model name in the strip' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Last turn timestamp' }));

    expect(switchState()).toEqual(['false', 'false', 'false']);
    expect(screen.getAllByText('changed')).toHaveLength(3);

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }));
    });

    expect(switchState()).toEqual(['true', 'true', 'true']);
    expect(screen.queryAllByText('changed')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Reset to defaults' })).toBeNull();
    expect(localStorage.getItem(TOKEN_STRIP_KEY)).toBe('on');
    expect(localStorage.getItem(MODEL_KEY)).toBe('on');
    expect(localStorage.getItem(TIMESTAMP_KEY)).toBe('on');
    expect(CHAT_META_DEFAULTS).toEqual({ tokenStrip: true, model: true, timestamp: true });
  });

  it('renders the componentized information density select for calm palettes', () => {
    const { onCalmDensityChange } = renderPreferences('calm-dark');

    const density = screen.getByRole('combobox', { name: 'Information density' });
    expect(density.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(density);
    fireEvent.click(screen.getByRole('option', { name: 'Compact' }));

    expect(onCalmDensityChange).toHaveBeenCalledWith('compact');
  });

  it('keeps a reset reachable by keyboard', () => {
    renderPreferences();

    fireEvent.click(screen.getByRole('switch', { name: 'Last turn timestamp' }));
    const reset = screen.getByRole('button', { name: 'Reset to defaults' });

    expect(reset.getAttribute('tabindex')).toBeNull();
    expect(reset.className).toContain('focus-visible:outline');
    expect(reset.className).toContain('motion-reduce:transition-none');

    fireEvent.click(reset);

    expect(screen.queryByRole('button', { name: 'Reset to defaults' })).toBeNull();
  });
});
