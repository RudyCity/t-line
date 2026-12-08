// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SuperAgentToolItem } from '../SuperAgentToolItem';

const baseMsg = {
  role: 'tool' as const,
  text: 'Tool completed',
  toolName: 'read_file',
  args: { path: 'src/App.tsx' },
  result: { content: 'export default function App() {}' },
};

const renderTool = (msg: typeof baseMsg | { [key: string]: unknown }) => {
  const view = render(<SuperAgentToolItem msg={msg as never} />);
  return { ...view, root: view.container.firstElementChild as Element };
};

describe('SuperAgentToolItem right-click menu', () => {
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

  it('copies the tool call from the menu', () => {
    const { root } = renderTool(baseMsg);

    fireEvent.contextMenu(root);
    expect(screen.getByRole('menu', { name: 'Tool actions' })).toBeDefined();

    fireEvent.click(screen.getByRole('menuitem', { name: /Copy tool call/ }));

    expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1);
    const copied = (navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(copied).toContain('read_file');
    expect(copied).toContain('src/App.tsx');
  });

  it('copies the tool result and keeps the result item disabled without one', () => {
    const first = renderTool(baseMsg);

    fireEvent.contextMenu(first.root);
    fireEvent.click(screen.getByRole('menuitem', { name: /Copy tool result/ }));
    expect((navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mock.calls[0][0]).toContain(
      'export default function App()'
    );

    cleanup();

    const second = renderTool({ ...baseMsg, result: undefined });
    fireEvent.contextMenu(second.root);
    expect(screen.getByRole('menuitem', { name: /Copy tool result/ })).toBeDisabled();
  });

  it('toggles the details from the menu', () => {
    const { root } = renderTool(baseMsg);

    fireEvent.contextMenu(root);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show details' }));

    expect(screen.getByRole('button', { name: /Show .* tool details/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Arguments:')).toBeDefined();
  });

  it('opens the menu with Shift+F10 from the focused tool line', () => {
    renderTool(baseMsg);
    const line = screen.getByRole('button', { name: /tool details/ });

    line.focus();
    fireEvent.keyDown(line, { key: 'F10', shiftKey: true });

    expect(screen.getByRole('menu', { name: 'Tool actions' })).toBeDefined();
  });
});
