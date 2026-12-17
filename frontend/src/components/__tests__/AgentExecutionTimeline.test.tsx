import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AgentExecutionTimeline, buildAgentTimeline } from '../AgentExecutionTimeline';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const mainMessages = [
  { role: 'user' as const, text: 'Check repo' },
  { role: 'tool' as const, text: 'Invoking tool', toolName: 'read_files' },
  { role: 'tool' as const, text: 'Done', toolName: 'web_search', result: ['found'] },
];
const agent = {
  id: 'agent-1', role: 'Researcher', status: 'RUNNING', startedAt: '2026-10-26T02:00:00Z',
  prompt: 'Research original sources',
  logs: ['[9:00] Started research', '[9:01] Checked citations'],
};
const approval = {
  permissionId: 'perm-1', toolCall: { name: 'write_file', args: { path: 'README.md', content: 'Hello' } },
  description: 'Write README',
};

describe('Per-agent timeline evidence and approval', () => {
  it('shows only observed tool action state, not invented timestamps or hidden reasoning', () => {
    const timeline = buildAgentTimeline(mainMessages, [], null);
    expect(timeline).toHaveLength(1);
    expect(timeline[0].events.map(step => step.state)).toEqual(['running', 'completed']);
    expect(timeline[0].events.every(step => step.timestamp === undefined)).toBe(true);
  });

  it('builds separate per-subagent traces', () => {
    const timeline = buildAgentTimeline([], [agent], null);
    expect(timeline).toHaveLength(2);
    expect(timeline[1].id).toBe('sub:agent-1');
    expect(timeline[1].events.map(event => event.label)).toEqual([
      'Agent started', 'Instruction received', 'Log entry 1', 'Log entry 2', 'Current status: Running',
    ]);
    expect(timeline[1].events[0].timestamp).toBe(Date.parse(agent.startedAt));
    expect(timeline[1].events[2].timestamp).toBeUndefined();
  });

  it('replays actual main and subagent tool actions from the Core journal without enabling old approvals', () => {
    const hash = 'abcdef0123456789abcd';
    const core = [
      { seq: 1, kind: 'tool_start' as const, actor: 'main', tool: 'read_files',
        at: 1792960000000, status: 'running' },
      { seq: 2, kind: 'permission_requested' as const, actor: 'main', tool: 'write_file',
        at: 1792960001000, status: 'queued' },
      { seq: 3, kind: 'permission_decided' as const, actor: 'main',
        at: 1792960003000, status: 'denied' },
      { seq: 4, kind: 'tool_start' as const, actor: 'sub:' + hash, tool: 'web_search',
        at: 1792960005000, status: 'running' },
      { seq: 5, kind: 'tool_end' as const, actor: 'sub:' + hash, tool: 'web_search',
        at: 1792960009000, status: 'completed' },
    ];
    const items = buildAgentTimeline(mainMessages, [], null, core);
    expect(items[0].events.map(e => e.label)).toEqual([
      'Tool started · read_files', 'Approval requested · write_file',
      'Approval decision · denied',
    ]);
    expect(items[0].events).toHaveLength(3); // No duplicate from live message history.
    expect(items[1].events.map(e => e.label)).toEqual([
      'Tool started · web_search', 'Tool finished · web_search',
    ]);
    expect(items[1].events.map(e => e.timestamp)).toEqual([1792960005000, 1792960009000]);
    render(<AgentExecutionTimeline messages={mainMessages} subagents={[]}
      coreEvents={core}/>);
    expect(screen.queryByRole('button', { name: /Allow Once/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Subagent history/ }));
    expect(screen.getByRole('list', { name: /Timeline for Subagent history/ })).toBeTruthy();
  });

  it('renders a distinct agent view and allows switching to a single agent', () => {
    render(<AgentExecutionTimeline messages={mainMessages} subagents={[agent]}/>);
    expect(screen.getByRole('region', { name: 'Per-agent execution timeline' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Researcher/ }));
    const events = screen.getByRole('list', { name: 'Timeline for Researcher' });
    expect(within(events).getByText('Agent started')).toBeTruthy();
    expect(within(events).getByText('Log entry 1')).toBeTruthy();
    expect(within(events).queryByText('web_search')).toBeNull();
  });

  it('shows actual live tool permission decisions and does not launch tools on timeline click', () => {
    const decide = vi.fn();
    render(<AgentExecutionTimeline messages={mainMessages} subagents={[]}
      pendingPermission={approval} onPermissionDecision={decide} connected/>);
    const region = screen.getByRole('region', { name: 'Per-agent execution timeline' });
    expect(within(region).getByText('Action pending approval · Main Agent')).toBeTruthy();
    expect(within(region).getByText('Approval required · write_file')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Allow Once/ }));
    expect(decide).toHaveBeenCalledExactlyOnceWith(true);
    fireEvent.click(screen.getByRole('button', { name: /Deny/ }));
    expect(decide).toHaveBeenCalledWith(false);
  });

  it('fails closed for disconnected Core even if a permission was received before disconnect', () => {
    const decide = vi.fn();
    render(<AgentExecutionTimeline messages={[]} subagents={[]}
      pendingPermission={approval} onPermissionDecision={decide} connected={false}/>);
    expect(screen.queryByRole('button', { name: /Allow Once/ })).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Connection unavailable');
    expect(decide).not.toHaveBeenCalled();
  });

  it('filters agents and actions, shows dashboard and keeps tool controls non-automatic', () => {
    render(<AgentExecutionTimeline messages={mainMessages} subagents={[agent]}
/>);
    expect(screen.getByLabelText('Agent dashboard')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search agents and actions'),
      { target: { value: 'Researcher' } });
    expect(screen.getByRole('button', { name: /Researcher/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Summarize policy/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Search agents and actions'), { target: {value:''} });
    fireEvent.change(screen.getByLabelText('Agent type filter'), { target: {value:'subagent'} });
    expect(screen.getByRole('button', { name: /Researcher/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  });

  it('does not show fabricated approval controls for ordinary process actions', () => {
    render(<AgentExecutionTimeline messages={mainMessages} subagents={[]}/>);
    expect(screen.queryByRole('button', { name: /Allow Once/ })).toBeNull();
    expect(screen.queryByText('Action pending approval · Main Agent')).toBeNull();
  });

  it('copies a timeline step from its right-click menu', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

    render(<AgentExecutionTimeline messages={mainMessages} subagents={[]}/>);

    fireEvent.contextMenu(screen.getByText('read_files'));
    expect(screen.getByRole('menu', { name: 'Timeline step actions' })).toBeTruthy();

    fireEvent.click(screen.getAllByRole('menuitem')[0]);

    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toContain('read_files');
  });

  it('opens a step menu with Shift+F10 on the focused step', () => {
    render(<AgentExecutionTimeline messages={mainMessages} subagents={[]}/>);

    const step = screen.getByText('read_files').closest('li') as HTMLElement;
    step.focus();
    fireEvent.keyDown(step, { key: 'F10', shiftKey: true });

    expect(screen.getByRole('menu', { name: 'Timeline step actions' })).toBeTruthy();
  });
});
