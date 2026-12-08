// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SuperAgentHistorySidebar, type ChatSession } from '../SuperAgentHistorySidebar';

const sessions: ChatSession[] = [
  { id: 's-1', title: 'Fix parser bug', createdAt: 1, updatedAt: 2 },
  { id: 's-2', title: 'Write release notes', createdAt: 3, updatedAt: 4 },
];

const renderSidebar = (overrides: Partial<React.ComponentProps<typeof SuperAgentHistorySidebar>> = {}) => {
  const props: React.ComponentProps<typeof SuperAgentHistorySidebar> = {
    sessions,
    activeSessionId: 's-1',
    pinnedSessionIds: [],
    onTogglePinSession: vi.fn(),
    onSelectSession: vi.fn(),
    onNewChat: vi.fn(),
    onDeleteSession: vi.fn(),
    onRenameSession: vi.fn(),
    ...overrides,
  };
  return { ...render(<SuperAgentHistorySidebar {...props} />), props };
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SuperAgentHistorySidebar right-click menu', () => {
  it('offers pin, rename, export and delete for a session', () => {
    renderSidebar();

    fireEvent.contextMenu(screen.getByText('Fix parser bug'));

    const menu = screen.getByRole('menu', { name: 'Chat history actions' });
    expect(menu).toBeDefined();
    expect(screen.getByText('Pin chat')).toBeDefined();
    expect(screen.getByText('Rename chat')).toBeDefined();
    expect(screen.getByText('Export as JSON')).toBeDefined();
    expect(screen.getByText('Export as Markdown')).toBeDefined();
    expect(screen.getByText('Delete chat')).toBeDefined();
  });

  it('pins the session from the menu', () => {
    const { props } = renderSidebar();

    fireEvent.contextMenu(screen.getByText('Write release notes'));
    fireEvent.click(screen.getByRole('menuitem', { name: /Pin chat/ }));

    expect(props.onTogglePinSession).toHaveBeenCalledWith('s-2');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('switches an unpinned session to unpin when it is already pinned', () => {
    renderSidebar({ pinnedSessionIds: ['s-1'] });

    fireEvent.contextMenu(screen.getByText('Fix parser bug'));

    expect(screen.getByText('Unpin chat')).toBeDefined();
  });

  it('starts the inline delete confirmation from the menu', () => {
    renderSidebar();

    fireEvent.contextMenu(screen.getByText('Fix parser bug'));
    fireEvent.click(screen.getByRole('menuitem', { name: /Delete chat/ }));

    expect(screen.getByText('Hapus chat?')).toBeDefined();
  });

  it('starts inline rename from the menu', () => {
    renderSidebar();

    fireEvent.contextMenu(screen.getByText('Fix parser bug'));
    fireEvent.click(screen.getByRole('menuitem', { name: /Rename chat/ }));

    expect(screen.getByDisplayValue('Fix parser bug')).toBeDefined();
  });

  it('opens the session menu with Shift+F10 on a focused row', () => {
    renderSidebar();
    const card = screen.getByText('Fix parser bug').closest('.app-context-target') as HTMLElement;

    card.focus();
    fireEvent.keyDown(card, { key: 'F10', shiftKey: true });

    expect(screen.getByRole('menu', { name: 'Chat history actions' })).toBeDefined();
  });
});
