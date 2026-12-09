import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ChatMermaid, ChatSvg, layoutFlowchart, parseFlowchart, sanitizeSvg } from '../superAgent/ChatDiagram';

afterEach(cleanup);

const flow = `graph LR
  A[Start] --> B{Ready?}
  B -->|yes| C[Ship it]
  B -->|no| D[Fix it]
  style A fill:#fff
`;

describe('parseFlowchart', () => {
  it('reads nodes, edge labels and shape hints', () => {
    const graph = parseFlowchart(flow);
    expect(graph?.direction).toBe('LR');
    expect(graph?.nodes.map(node => node.label)).toEqual(['Start', 'Ready?', 'Ship it', 'Fix it']);
    expect(graph?.edges).toHaveLength(3);
    expect(graph?.edges[1]).toMatchObject({ label: 'yes' });
    expect(graph?.nodes[1].shape).toBe('diamond');
  });

  it('rejects unsupported syntax instead of guessing', () => {
    expect(parseFlowchart('sequenceDiagram\nA->>B: hi')).toBeNull();
    expect(parseFlowchart('graph TD\nA --> ???')).toBeNull();
  });

  it('lays nodes out without overlap and with positive bounds', () => {
    const layout = layoutFlowchart(parseFlowchart(flow)!);
    expect(layout.width).toBeGreaterThan(0);
    expect(layout.height).toBeGreaterThan(0);
    expect(new Set(layout.nodes.map(node => `${node.x}:${node.y}`)).size).toBe(layout.nodes.length);
    expect(layout.edges).toHaveLength(3);
  });
});

describe('ChatMermaid', () => {
  it('renders an accessible flowchart with visible node labels', () => {
    render(<ChatMermaid graph={parseFlowchart(flow)!} />);
    expect(screen.getByRole('img', { name: /Flowchart: Start/ })).toBeTruthy();
    expect(screen.getByText('Start')).toBeTruthy();
    expect(screen.getByText('Ship it')).toBeTruthy();
    expect(screen.getByText('yes')).toBeTruthy();
  });
});

describe('sanitizeSvg', () => {
  it('keeps safe svg markup', () => {
    const clean = sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="8" /></svg>');
    expect(clean).toContain('<circle');
  });

  it('strips scripts and inline handlers', () => {
    const clean = sanitizeSvg('<svg onload="alert(1)"><script>alert(1)</script><rect width="4" height="4" /></svg>');
    expect(clean).not.toContain('script');
    expect(clean).not.toContain('onload');
  });

  it('rejects non-svg payloads', () => {
    expect(sanitizeSvg('<div>not svg</div>')).toBeNull();
    expect(sanitizeSvg('')).toBeNull();
  });

  it('renders sanitised markup inside a labelled region', () => {
    const clean = sanitizeSvg('<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" /></svg>')!;
    render(<ChatSvg markup={clean} />);
    expect(screen.getByRole('img', { name: 'Inline diagram' })).toBeTruthy();
    expect(document.querySelector('.sa-chat-svg svg circle')).toBeTruthy();
  });
});
