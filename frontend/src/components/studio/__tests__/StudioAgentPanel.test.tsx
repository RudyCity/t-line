// @vitest-environment jsdom
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const chat = {
  messages: [] as Array<{ id: string; role: 'user' | 'assistant' | 'tool' | 'system'; text: string; toolName?: string; done?: boolean }>,
  connection: 'ready' as 'idle' | 'connecting' | 'ready' | 'closed',
  running: false,
  error: '',
  permission: null as null | { permissionId: string; description: string },
  send: vi.fn(),
  abort: vi.fn(),
  respondPermission: vi.fn(),
  clearError: vi.fn(),
};

vi.mock('../useStudioAgentChat', () => ({
  useStudioAgentChat: () => chat,
}));

import { StudioAgentPanel } from '../StudioAgentPanel';

describe('StudioAgentPanel', () => {
  beforeEach(() => {
    chat.messages = [
      { id: 'u1', role: 'user', text: 'Trim the intro' },
      { id: 't1', role: 'tool', text: 'studio_inspect_project', toolName: 'studio_inspect_project', done: true },
      { id: 'a1', role: 'assistant', text: 'Trimmed clip-2 to 3 seconds.' },
    ];
    chat.connection = 'ready';
    chat.running = false;
    chat.error = '';
    chat.permission = null;
    chat.send.mockClear();
    chat.abort.mockClear();
    chat.respondPermission.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders the conversation, tool activity and active project context', () => {
    render(
      <StudioAgentPanel
        workspacePath="C:/work/demo"
        project={{ id: 'studio-abc', name: 'Promo', revision: 7 }}
      />
    );

    expect(screen.getByLabelText('Studio agent')).toBeInTheDocument();
    expect(screen.getByText('Trim the intro')).toBeInTheDocument();
    expect(screen.getByText('studio_inspect_project')).toBeInTheDocument();
    expect(screen.getByText('Trimmed clip-2 to 3 seconds.')).toBeInTheDocument();
    expect(screen.getByText('Promo · r7')).toBeInTheDocument();
    expect(screen.getByText('ready')).toBeInTheDocument();
  });

  it('sends a suggested prompt and the typed composer text', () => {
    chat.messages = [];
    render(<StudioAgentPanel workspacePath="C:/work/demo" project={{ id: 'studio-abc', revision: 7 }} />);

    fireEvent.click(screen.getByRole('button', { name: /Describe the current timeline/i }));
    expect(chat.send).toHaveBeenCalledWith('Describe the current timeline and what still needs work');

    const composer = screen.getByLabelText('Message the Studio agent');
    fireEvent.change(composer, { target: { value: 'Make the outro 2s' } });
    fireEvent.keyDown(composer, { key: 'Enter' });
    expect(chat.send).toHaveBeenCalledWith('Make the outro 2s');
    expect(composer).toHaveValue('');
  });

  it('keeps Shift+Enter as a newline instead of sending', () => {
    render(<StudioAgentPanel workspacePath="C:/work/demo" />);
    const composer = screen.getByLabelText('Message the Studio agent');
    fireEvent.change(composer, { target: { value: 'line one' } });
    fireEvent.keyDown(composer, { key: 'Enter', shiftKey: true });
    expect(chat.send).not.toHaveBeenCalled();
    expect(composer).toHaveValue('line one');
  });

  it('swaps send for stop while running and answers a permission card', () => {
    chat.running = true;
    chat.permission = { permissionId: 'perm-1', description: 'Render MP4 at 1080p' };
    const { rerender } = render(<StudioAgentPanel workspacePath="C:/work/demo" />);

    fireEvent.click(screen.getByRole('button', { name: 'Stop the Studio agent' }));
    expect(chat.abort).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(chat.respondPermission).toHaveBeenCalledWith(true);

    chat.running = false;
    chat.permission = null;
    chat.error = 'Session rejected';
    rerender(<StudioAgentPanel workspacePath="C:/work/demo" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Session rejected');
  });
});
