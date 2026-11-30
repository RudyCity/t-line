import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import SessionIdBadge, { SessionIdBadge as NamedSessionIdBadge } from '../SessionIdBadge';

const SESSION_ID = 'sess_01HZX8K4QW7Y3T9R2M6N5P4B';

beforeEach(() => {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SessionIdBadge caption strip', () => {
  it('renders the session id through the shared caption strip without sub-AA opacity', () => {
    const { container } = render(<SessionIdBadge sessionId={SESSION_ID} />);
    expect(screen.getByText(SESSION_ID)).toBeInTheDocument();
    expect(container.textContent).toContain(SESSION_ID);
    const strip = container.firstElementChild as HTMLElement;
    expect(strip.className).toContain('font-mono');
    expect(strip.className).toContain('tabular-nums');
    expect(strip.className).toContain('text-[var(--text-muted)]');
    expect(container.innerHTML).not.toContain('text-[10px]');
    expect(container.innerHTML).not.toContain('/50');
  });

  it('opens the full id in an accessible tooltip on focus and closes it on Escape', () => {
    const { container } = render(<SessionIdBadge sessionId={SESSION_ID} />);
    const idItem = screen.getByText(SESSION_ID);

    expect(idItem.getAttribute('title')).toBeNull();
    expect(container.querySelector('span[title]')).toBeNull();
    expect(idItem.getAttribute('tabindex')).toBe('0');
    expect(screen.queryByRole('tooltip')).toBeNull();

    act(() => {
      idItem.focus();
    });

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.textContent).toBe(SESSION_ID);
    expect(tooltip.querySelector('.break-all')).not.toBeNull();
    expect(idItem.getAttribute('aria-describedby')).toBe(tooltip.id);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(idItem.hasAttribute('aria-describedby')).toBe(false);
  });

  it('opens the copy hint in an accessible tooltip on focus', () => {
    const { container } = render(<SessionIdBadge sessionId={SESSION_ID} />);
    const button = screen.getByRole('button', { name: 'Copy session ID' });

    expect(button.getAttribute('title')).toBeNull();
    expect(container.querySelector('button[title]')).toBeNull();
    expect(container.querySelector('[title]')).toBeNull();
    expect(screen.queryByRole('tooltip')).toBeNull();

    act(() => {
      button.focus();
    });

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.textContent).toBe('Copy session ID');
    expect(button.getAttribute('aria-describedby')).toBe(tooltip.id);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('copies the session id and swaps the copy icon for a checkmark', async () => {
    render(<SessionIdBadge sessionId={SESSION_ID} />);
    const button = screen.getByRole('button', { name: 'Copy session ID' });
    expect(button.querySelector('.lucide-copy')).not.toBeNull();

    await act(async () => {
      fireEvent.click(button);
    });

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(SESSION_ID);
    const copiedButton = screen.getByRole('button', { name: 'Session ID copied' });
    expect(copiedButton.querySelector('.lucide-check')).not.toBeNull();
  });

  it('keeps the named and default exports interchangeable', () => {
    expect(NamedSessionIdBadge).toBe(SessionIdBadge);
  });
});
