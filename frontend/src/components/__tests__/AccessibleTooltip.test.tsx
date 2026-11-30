import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AccessibleTooltip } from '../chatMeta/AccessibleTooltip';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderTooltip() {
  render(
    <AccessibleTooltip content={<span className="break-all">Full session identifier</span>}>
      <button type="button">Session identifier</button>
    </AccessibleTooltip>
  );
  return screen.getByRole('button', { name: 'Session identifier' });
}

describe('AccessibleTooltip reveal', () => {
  it('still opens when requestAnimationFrame is unavailable', () => {
    vi.stubGlobal('requestAnimationFrame', undefined);
    const trigger = renderTooltip();

    act(() => {
      trigger.focus();
    });

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.className).toContain('opacity-100');
    expect(trigger.getAttribute('aria-describedby')).toBe(tooltip.id);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('reveals through the default requestAnimationFrame path', async () => {
    expect(typeof requestAnimationFrame).toBe('function');
    const trigger = renderTooltip();

    act(() => {
      trigger.focus();
    });

    expect(screen.getByRole('tooltip').className).toContain('opacity-0');

    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });

    expect(screen.getByRole('tooltip').className).toContain('opacity-100');
  });
});
