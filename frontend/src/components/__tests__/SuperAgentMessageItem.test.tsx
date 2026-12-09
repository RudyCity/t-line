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

  it('renders standard user message as a sent bubble with a timestamp and copy action', async () => {
    const sentAt = Date.now();
    render(
      <SuperAgentMessageItem
        index={2}
        msg={{
          role: 'user',
          text: 'Please start the server.',
          timestamp: sentAt,
        }}
      />
    );

    expect(screen.queryByText('You')).toBeNull();
    expect(screen.queryByText('❯ USER')).toBeNull();
    expect(screen.getByText('Please start the server.')).toBeDefined();

    const bubble = screen.getByText('Please start the server.').closest('.sa-user-message') as HTMLElement;
    const timestamp = bubble.querySelector('time');
    expect(timestamp).not.toBeNull();
    expect(timestamp?.getAttribute('datetime')).toBe(new Date(sentAt).toISOString());
    expect(timestamp?.textContent).toMatch(/^\d{2}:\d{2}$/);

    // The copy affordance floats in the bubble's own bottom-right corner.
    const copyButton = screen.getByRole('button', { name: 'Copy prompt' });
    expect(copyButton.closest('.sa-user-message')).not.toBeNull();
    fireEvent.click(copyButton);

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

  it('renders ```chart fences as charts and falls back to code for bad specs', () => {
    render(
      <SuperAgentMessageItem
        index={5}
        msg={{
          role: 'assistant',
          text: 'Status\n```chart\n{"type":"sparkline","title":"Latency","data":[{"label":"a","value":3},{"label":"b","value":8}]}\n```',
        }}
      />
    );
    expect(screen.getByRole('img', { name: /Latency/ })).toBeTruthy();
    cleanup();

    render(
      <SuperAgentMessageItem
        index={6}
        msg={{ role: 'assistant', text: 'Broken\n```chart\n{not-json}\n```' }}
      />
    );
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('{not-json}')).toBeTruthy();
  });

  it('renders markdown images inline and routes local paths to onOpenFile', () => {
    const onOpenFile = vi.fn();
    render(
      <SuperAgentMessageItem
        index={7}
        msg={{
          role: 'assistant',
          text: 'Trend: ![latency](https://cdn.example.com/l.png) and ![local](file:///D:/shots/local.png)',
        }}
        onOpenFile={onOpenFile}
      />
    );

    expect(screen.getByRole('img', { name: 'latency' })).toBeTruthy();
    fireEvent.click(screen.getByText('local'));
    expect(onOpenFile).toHaveBeenCalledWith('D:/shots/local.png', 'local');
  });

  it('renders card, flowchart and svg fences from assistant markdown', () => {
    const text = [
      '```card',
      '{"type":"facts","items":[{"label":"owner","value":"platform"}]}',
      '```',
      '```mermaid',
      'graph LR',
      '  A[Start] --> B[End]',
      '```',
      '```svg',
      '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" /></svg>',
      '```',
    ].join('\n');

    render(<SuperAgentMessageItem index={8} msg={{ role: 'assistant', text }} />);

    expect(screen.getByText('owner')).toBeTruthy();
    expect(screen.getByRole('img', { name: /Flowchart: Start/ })).toBeTruthy();
    expect(document.querySelector('.sa-chat-svg svg circle')).toBeTruthy();
  });

  it('renders sequence diagrams and multi-series charts from fences', () => {
    const text = [
      '```mermaid',
      'sequenceDiagram',
      '  participant U as User',
      '  participant A as API',
      '  U->>A: POST /chat',
      '  A-->>U: 200 OK',
      '```',
      '```chart',
      '{"type":"line","title":"Latency","labels":["a","b"],"series":[{"name":"p50","values":[1,2]},{"name":"p95","values":[5,4]}]}',
      '```',
    ].join('\n');

    render(<SuperAgentMessageItem index={9} msg={{ role: 'assistant', text }} />);

    expect(screen.getByRole('img', { name: /Sequence: U to A: POST \/chat/ })).toBeTruthy();
    expect(screen.getByText('POST /chat')).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Chart series' }).textContent).toContain('p95');
  });
});
