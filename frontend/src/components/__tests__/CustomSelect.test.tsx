import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CustomSelect } from '../CustomSelect';
import type { SelectOption } from '../CustomSelect';

afterEach(cleanup);

const OPTIONS: SelectOption[] = [
  { value: 'alpha', label: 'Alpha' },
  { value: 'beta', label: 'Beta' },
  { value: 'gamma', label: 'Gamma' },
];

function renderSelect(ariaLabel?: string) {
  const onChange = vi.fn();
  render(
    <CustomSelect
      ariaLabel={ariaLabel}
      value=""
      onChange={onChange}
      options={OPTIONS}
      placeholder="Pick a signal"
    />
  );
  return {
    onChange,
    trigger: ariaLabel ? screen.getByRole('combobox', { name: ariaLabel }) : screen.getByRole('button'),
  };
}

function activeDescendant(trigger: HTMLElement): string | null {
  return trigger.getAttribute('aria-activedescendant');
}

describe('CustomSelect accessible combobox', () => {
  it('exposes the WAI-ARIA combobox, listbox and option semantics', () => {
    const { trigger } = renderSelect('Signal profile');

    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
    expect(trigger.getAttribute('aria-describedby')).toBeTruthy();
    expect(activeDescendant(trigger)).toBeNull();

    fireEvent.click(trigger);

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const listbox = screen.getByRole('listbox', { name: 'Signal profile' });
    expect(trigger.getAttribute('aria-controls')).toBe(listbox.id);

    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);
    expect(options.map((option) => option.getAttribute('aria-selected'))).toEqual([
      'false',
      'false',
      'false',
    ]);
  });

  it('points aria-activedescendant at the highlighted option and follows arrow keys', () => {
    const { trigger } = renderSelect('Signal profile');

    fireEvent.click(trigger);

    const firstId = activeDescendant(trigger);
    expect(firstId).toBeTruthy();
    const firstOption = document.getElementById(firstId as string);
    expect(firstOption).not.toBeNull();
    expect(firstOption?.getAttribute('role')).toBe('option');
    expect(firstOption?.textContent).toContain('Alpha');

    fireEvent.keyDown(trigger, { key: 'ArrowDown' });

    const secondId = activeDescendant(trigger);
    expect(secondId).toBeTruthy();
    expect(secondId).not.toBe(firstId);
    const secondOption = document.getElementById(secondId as string);
    expect(secondOption?.textContent).toContain('Beta');
    expect(screen.getByRole('listbox', { name: 'Signal profile' }).contains(secondOption)).toBe(true);

    fireEvent.keyDown(trigger, { key: 'ArrowUp' });

    expect(activeDescendant(trigger)).toBe(firstId);
  });

  it('clears aria-activedescendant when the list closes', () => {
    const { trigger } = renderSelect('Signal profile');

    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(activeDescendant(trigger)).toBeTruthy();

    fireEvent.keyDown(trigger, { key: 'Escape' });

    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(activeDescendant(trigger)).toBeNull();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('selects the active option with Enter and reports the value', () => {
    const { onChange, trigger } = renderSelect('Signal profile');

    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });

    expect(document.getElementById(activeDescendant(trigger) as string)?.textContent).toContain('Beta');

    fireEvent.keyDown(trigger, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('beta');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('leaves the plain trigger free of combobox plumbing without an ariaLabel', () => {
    const { trigger } = renderSelect();

    expect(screen.queryByRole('combobox')).toBeNull();
    expect(trigger.hasAttribute('aria-expanded')).toBe(false);
    expect(trigger.hasAttribute('aria-haspopup')).toBe(false);
    expect(trigger.hasAttribute('aria-controls')).toBe(false);
    expect(trigger.hasAttribute('aria-describedby')).toBe(false);
    expect(trigger.hasAttribute('aria-activedescendant')).toBe(false);

    fireEvent.click(trigger);

    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(trigger.hasAttribute('aria-activedescendant')).toBe(false);
  });
});
