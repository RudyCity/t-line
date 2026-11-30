import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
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
});
