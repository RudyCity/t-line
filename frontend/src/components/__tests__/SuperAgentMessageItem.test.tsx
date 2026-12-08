// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { SuperAgentMessageItem } from '../SuperAgentMessageItem';

describe('SuperAgentMessageItem - Thought Accordion & Message Rendering', () => {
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

  it('renders thought accordion with collapsible toggle', () => {
    const thoughtText = 'Analyzing codebase architecture to locate ACP hooks...';
    render(
      <SuperAgentMessageItem
        index={0}
        msg={{
          role: 'thought',
          text: thoughtText,
        }}
      />
    );

    // Header exists
    expect(screen.getByText('Thought Process')).toBeDefined();
    expect(screen.getByText(`(${thoughtText.length} chars)`)).toBeDefined();

    // Body content is rendered initially (defaultOpen = true)
    expect(screen.getByText(thoughtText)).toBeDefined();

    // Toggle button collapses the accordion
    const toggleBtn = screen.getByRole('button');
    fireEvent.click(toggleBtn);

    // After click, content should no longer be visible
    expect(screen.queryByText(thoughtText)).toBeNull();

    // Click again to reopen
    fireEvent.click(toggleBtn);
    expect(screen.getByText(thoughtText)).toBeDefined();
  });

  it('renders standard assistant message', () => {
    render(
      <SuperAgentMessageItem
        index={1}
        msg={{
          role: 'assistant',
          text: 'Here is the completed implementation plan.',
        }}
      />
    );

    expect(screen.getByText('Assistant')).toBeDefined();
    expect(screen.getByText('Here is the completed implementation plan.')).toBeDefined();
  });

  it('renders standard user message as a sent bubble with a copy action', async () => {
    render(
      <SuperAgentMessageItem
        index={2}
        msg={{
          role: 'user',
          text: 'Please start the server.',
        }}
      />
    );

    expect(screen.getByText('You')).toBeDefined();
    expect(screen.queryByText('❯ USER')).toBeNull();
    expect(screen.getByText('Please start the server.')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Prompt copied' })).toBeDefined();
    });
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('Please start the server.');
  });

  it('intercepts file:/// markdown links and triggers onOpenFile', () => {
    let openedPath = '';
    let openedName = '';

    render(
      <SuperAgentMessageItem
        index={3}
        msg={{
          role: 'assistant',
          text: 'Check this out: [demo.mp4](file:///D:/assets/demo.mp4) and [app.tsx](file:///D:/src/app.tsx#L45)',
        }}
        onOpenFile={(path, name) => {
          openedPath = path;
          openedName = name || '';
        }}
      />
    );

    const videoLink = screen.getByText('demo.mp4');
    expect(videoLink).toBeDefined();

    fireEvent.click(videoLink);
    expect(openedPath).toBe('D:/assets/demo.mp4');
    expect(openedName).toBe('demo.mp4');

    const codeLink = screen.getByText('app.tsx');
    expect(codeLink).toBeDefined();

    fireEvent.click(codeLink);
    expect(openedPath).toBe('D:/src/app.tsx');
    expect(openedName).toBe('app.tsx');
  });

  it('renders standard external https links with target="_blank"', () => {
    let called = false;
    render(
      <SuperAgentMessageItem
        index={4}
        msg={{
          role: 'assistant',
          text: 'Visit [Google](https://google.com) for details.',
        }}
        onOpenFile={() => {
          called = true;
        }}
      />
    );

    const link = screen.getByText('Google');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('href')).toBe('https://google.com');

    fireEvent.click(link);
    expect(called).toBe(false);
  });
});
