import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AssistantActivityCenter } from '../AssistantActivityCenter';
import { loadAssistantTurns, resumeAssistantTurns } from '../AssistantTurnApi';
import { getCoreAgentTimeline } from '../CoreAgentTimelineApi';

vi.mock('../AssistantTurnApi', async original => ({
  ...await original<typeof import('../AssistantTurnApi')>(),
  loadAssistantTurns: vi.fn(), resumeAssistantTurns: vi.fn(),
}));
vi.mock('../CoreAgentTimelineApi', () => ({ getCoreAgentTimeline: vi.fn() }));
vi.mock('../CoreAgentTimelineStream', () => ({ streamCoreAgentTimeline: vi.fn(() => new Promise(() => {})) }));
vi.mock('../SuperAgentConsoleUtils', () => ({
  getAuthHeader: () => ({ Authorization: 'Bearer activity-test' }),
}));

const turns = [
  { turnId: 'turn-one', state: 'running' as const, createdAt: 1, startedAt: 1, finishedAt: null },
  { turnId: 'turn-two', state: 'queued' as const, createdAt: 2, startedAt: null, finishedAt: null },
  { turnId: 'turn-three', state: 'recoverable' as const, createdAt: 3, startedAt: null, finishedAt: null },
];

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(loadAssistantTurns).mockResolvedValue(turns);
  vi.mocked(getCoreAgentTimeline).mockResolvedValue({ events: [], nextCursor: 0, gap: false });
  vi.mocked(resumeAssistantTurns).mockResolvedValue(1);
  vi.stubGlobal('crypto', { randomUUID: () => 'request-one' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Unified Activity Center', () => {
  it('aggregates verified source-specific statuses and renders one collapsed center', async () => {
    render(<AssistantActivityCenter workspace="D:/project" sessionId="sess_1"/>);
    await waitFor(() => expect(screen.getByText('Activity Center')).toBeTruthy());
    await waitFor(() => expect(screen.getByText('1 active')).toBeTruthy());
    expect(screen.getByText(/1 queued chat/)).toBeTruthy();
    expect(screen.getByText('1 review')).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByRole('button', { name: 'Toggle Activity Center' }).getAttribute('aria-expanded'))
      .toBe('false');
    expect(vi.mocked(loadAssistantTurns).mock.calls[0].slice(0,2)).toEqual(['D:/project', 'sess_1']);
  });

  it('shows both sources via tabs and retains the selected view', async () => {
    render(<AssistantActivityCenter workspace="D:/project" sessionId="sess_1"/>);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Activity Center' }));
    await waitFor(() => expect(screen.getByRole('tabpanel', { name: /Chat queue/ })).toBeTruthy());
    const chatPanel = screen.getByRole('tabpanel', { name: /Chat queue/ });
    await waitFor(() => expect(within(chatPanel).getByText('turn-one', { exact: false })).toBeTruthy());
    expect(within(chatPanel).getByText(/Same-session messages execute in order/)).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Agent timeline/ }));
    await waitFor(() => expect(screen.getByRole('tabpanel', { name: /Agent timeline/ })).toBeTruthy());
    fireEvent.click(screen.getByRole('tab', { name: /Chat queue/ }));
    expect(within(screen.getByRole('tabpanel', { name: /Chat queue/ })).getByText('turn-one', { exact: false })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Activity Center' }));
    expect(screen.queryByRole('tablist')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Activity Center' }));
    expect(screen.getByRole('tabpanel', { name: /Chat queue/ })).toBeTruthy();
  });

  it('opens the agent timeline on a real pending permission and delegates to Core decision handler', async () => {
    const onPermissionDecision = vi.fn();
    const permission = {
      permissionId: 'permission-11',
      toolCall: { name: 'write_file', args: { path: 'README.md', content: 'Test edit' } },
      description: 'Edit the README',
    };
    render(<AssistantActivityCenter workspace="D:/project" sessionId="sess_1"
      messages={[]} subagents={[]} pendingPermission={permission}
      connected onPermissionDecision={onPermissionDecision}/>);
    const panel = await screen.findByRole('tabpanel', { name: /Agent timeline/ });
    expect(screen.getByRole('button', { name: 'Toggle Activity Center' }).getAttribute('aria-expanded'))
      .toBe('true');
    expect(within(panel).getByText('Action pending approval · Main Agent')).toBeTruthy();
    expect(screen.getByText('2 review')).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: /Deny/ }));
    expect(onPermissionDecision).toHaveBeenCalledOnce();
    expect(onPermissionDecision).toHaveBeenCalledWith(false);
  });

  it('keeps approval view but disables action when Core connection is unavailable', async () => {
    const onPermissionDecision = vi.fn();
    render(<AssistantActivityCenter workspace="D:/project" sessionId="sess_1"
      pendingPermission={{ permissionId: 'p2', toolCall: { name: 'shell' }, description: 'Run shell' }}
      connected={false} onPermissionDecision={onPermissionDecision}/>);
    const panel = await screen.findByRole('tabpanel', { name: /Agent timeline/ });
    expect(within(panel).getByText(/Connection unavailable/)).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: /Allow Once/ })).toBeNull();
    expect(onPermissionDecision).not.toHaveBeenCalled();
  });

  it('reads durable Core events only in timeline view, scoped to active session and advances cursor', async () => {
    const transitions = [
      { seq: 1, at: 1792960000000, actor: 'main', kind: 'tool_start' as const, tool: 'read_files', status: 'running' },
      { seq: 2, at: 1792960100000, actor: 'main', kind: 'tool_end' as const, tool: 'read_files', status: 'completed' },
    ];
    vi.mocked(getCoreAgentTimeline)
      .mockResolvedValueOnce({ events: transitions, nextCursor: 2, gap: false })
      .mockResolvedValue({ events: [], nextCursor: 2, gap: false });
    render(<AssistantActivityCenter workspace="D:/project" sessionId="sess_1"/>);
    await waitFor(() => expect(loadAssistantTurns).toHaveBeenCalled());
    expect(getCoreAgentTimeline).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Activity Center' }));
    fireEvent.click(screen.getByRole('tab', { name: /Agent timeline/ }));
    await waitFor(() => expect(getCoreAgentTimeline).toHaveBeenCalledWith(
      'D:/project', 'sess_1', 0, expect.any(Function), expect.anything()));
    const timeline = screen.getByRole('list', { name: 'Timeline for Main Agent' });
    await waitFor(() => expect(within(timeline).getByText('Tool started · read_files')).toBeTruthy());
    expect(within(timeline).getByText('Tool finished · read_files')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Activity Center' }));
    expect(screen.queryByRole('tablist')).toBeNull();
  });

  it('keeps last known summaries and reports partial service degradation', async () => {
    const ui = render(<AssistantActivityCenter workspace="D:/project" sessionId="sess_1"/>);
    await waitFor(() => expect(screen.getByText('1 active')).toBeTruthy());
    vi.mocked(loadAssistantTurns).mockRejectedValue(new Error('Chat queue offline'));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh Activity Center' }));
    await waitFor(() => expect(screen.getByLabelText('Activity status delayed')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Activity Center' }));
    expect(screen.getByText(/Chat queue status unavailable/)).toBeTruthy();
    expect(screen.getByText('1 active')).toBeTruthy();
    ui.unmount();
  });
});
