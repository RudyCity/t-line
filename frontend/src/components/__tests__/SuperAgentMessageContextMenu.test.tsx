// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SuperAgentMessageItem } from '../SuperAgentMessageItem';

describe('SuperAgentMessageItem right-click menu', () => {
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

  it('opens on an assistant message and copies its text', () => {
    render(
      <SuperAgentMessageItem
        index={0}
        msg={{ role: 'assistant', text: 'Implementation finished.' }}
      />
    );

    fireEvent.contextMenu(screen.getByText('Implementation finished.'));

    expect(screen.getByRole('menu', { name: 'Assistant' })).toBeDefined();
    fireEvent.click(screen.getByRole('menuitem', { name: /Copy message/ }));

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('Implementation finished.');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('quotes a message into the composer through the app event', () => {
    const listener = vi.fn();
    window.addEventListener('tline-composer-quote', listener);

    render(
      <SuperAgentMessageItem index={1} msg={{ role: 'assistant', text: 'Run the migration.' }} />
    );

    fireEvent.contextMenu(screen.getByText('Run the migration.'));
    fireEvent.click(screen.getByRole('menuitem', { name: /Quote in composer/ }));

    expect(listener).toHaveBeenCalledTimes(1);
    const event = listener.mock.calls[0][0] as CustomEvent<{ text: string }>;
    expect(event.detail.text).toBe('Run the migration.');

    window.removeEventListener('tline-composer-quote', listener);
  });

  it('labels the menu for the operator prompt', () => {
    render(
      <SuperAgentMessageItem index={2} msg={{ role: 'user', text: 'Ship it.' }} />
    );

    fireEvent.contextMenu(screen.getByText('Ship it.'));

    expect(screen.getByRole('menu', { name: 'You' })).toBeDefined();
    expect(screen.getByRole('menuitem', { name: /Copy prompt/ })).toBeDefined();
  });
});
