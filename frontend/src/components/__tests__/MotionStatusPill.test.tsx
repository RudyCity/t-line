import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MotionStatusPill } from '../MotionStatusPill';
import { applyCalmPreferences } from '../../hooks/useThemeAndFonts';
import { MOTION_STORAGE_KEY } from '../../utils/motionPreference';

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = '';
  delete document.documentElement.dataset.calmMotion;
  delete document.documentElement.dataset.calmDensity;
});

afterEach(() => {
  cleanup();
});

describe('motion status pill', () => {
  it('explains a saved off preference', () => {
    localStorage.setItem(MOTION_STORAGE_KEY, 'off');
    applyCalmPreferences();

    render(<MotionStatusPill />);

    expect(screen.getByText('Motion off')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveAttribute(
      'title',
      expect.stringContaining('saved preference'),
    );
  });

  it('renders nothing while motion is on', () => {
    localStorage.setItem(MOTION_STORAGE_KEY, 'minimal');
    applyCalmPreferences();

    const { container } = render(<MotionStatusPill />);

    expect(container).toBeEmptyDOMElement();
  });

  it('opens appearance settings when the pill is clicked', () => {
    localStorage.setItem(MOTION_STORAGE_KEY, 'off');
    applyCalmPreferences();
    const onOpenPreferences = vi.fn();

    render(<MotionStatusPill onOpenPreferences={onOpenPreferences} />);
    fireEvent.click(screen.getByRole('button', { name: /Ambient animation is off/i }));

    expect(onOpenPreferences).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
