import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StudioRecoveryPanel } from '../StudioRecoveryPanel';
import { studioApi } from '../../services/studioApi';

vi.mock('../../services/studioApi', () => ({
  studioApi: { history: vi.fn() },
}));
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(studioApi.history).mockResolvedValue({
    snapshots: [{ revision: 2, name: 'Original', updatedAt: '2026-10-22T02:00:00Z' },
      { revision: 1, name: 'Original', updatedAt: '2026-10-22T01:00:00Z' }],
  });
});
afterEach(() => cleanup());

describe('Studio revision manager UI', () => {
  it('loads checkpoints newest first and restores only when explicitly asked', async () => {
    const onRestore = vi.fn();
    render(<StudioRecoveryPanel workspacePath="D:/workspace" projectId={'motion-' + 'a'.repeat(20)}
      revision={3} busy={false} onRestore={onRestore} />);
    await screen.findByText('2 checkpoints');
    expect(screen.getByText('now r3')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Revision history'));
    expect(screen.getByText('r2')).toBeInTheDocument();
    expect(screen.getByText('r1')).toBeInTheDocument();
    expect(screen.getByText('latest')).toBeInTheDocument();
    expect(screen.getByText('1 edit behind')).toBeInTheDocument();
    expect(screen.getByText('2 edits behind')).toBeInTheDocument();
    expect(onRestore).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Restore Studio revision 2' }));
    expect(onRestore).toHaveBeenCalledWith(2);
  });

  it('sorts unsorted snapshots and explains that a restore appends a revision', async () => {
    vi.mocked(studioApi.history).mockResolvedValueOnce({
      snapshots: [{ revision: 1, name: 'Original', updatedAt: '2026-10-22T01:00:00Z' },
        { revision: 4, name: 'Original', updatedAt: '2026-10-22T04:00:00Z' },
        { revision: 3, name: 'Original', updatedAt: '2026-10-22T03:00:00Z' }],
    });
    render(<StudioRecoveryPanel workspacePath="D:/workspace" projectId={'motion-' + 'a'.repeat(20)}
      revision={5} busy={false} onRestore={() => {}} />);
    await screen.findByText('3 checkpoints');
    fireEvent.click(screen.getByText('Revision history'));
    const rows = screen.getAllByText(/^r\d+$/).map(item => item.textContent);
    expect(rows).toEqual(['r4', 'r3', 'r1']);
    expect(screen.getByText('Restore saves a new revision · Ctrl+Z undoes it')).toBeInTheDocument();
  });

  it('reloads history when committed revision changes and disables buttons while saving', async () => {
    const projectId = 'motion-' + 'a'.repeat(20);
    const onRestore = vi.fn();
    const ui = render(<StudioRecoveryPanel workspacePath="D:/workspace" projectId={projectId}
      revision={3} busy onRestore={onRestore} />);
    await screen.findByText('2 checkpoints');
    fireEvent.click(screen.getByText('Revision history'));
    expect(screen.getByRole('button', { name: 'Restore Studio revision 2' })).toBeDisabled();
    ui.rerender(<StudioRecoveryPanel workspacePath="D:/workspace" projectId={projectId}
      revision={4} busy={false} onRestore={onRestore} />);
    await waitFor(() => expect(studioApi.history).toHaveBeenCalledTimes(2));
  });
});
