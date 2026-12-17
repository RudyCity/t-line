// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { ActiveTasksBar, ChecklistTaskItem } from '../ActiveTasksBar';

const renderBar = (checklistTasks: ChecklistTaskItem[]) => render(
  <ActiveTasksBar
    subagents={[]}
    procs={[]}
    checklistTasks={checklistTasks}
    onSelectSubAgent={() => {}}
  />
);

describe('ActiveTasksBar - real tasks only', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders nothing when there are no real tasks or running agents', () => {
    const { container } = renderBar([]);

    expect(screen.queryByText('TASKS')).toBeNull();
    expect(container.innerHTML).toBe('');
  });

  it('renders a pending checklist task as QUEUED', () => {
    renderBar([{ id: 't1', text: 'Inspect bridge reconnect policy', status: 'pending' }]);

    expect(screen.getByText('TASKS')).toBeDefined();
    expect(screen.getByText('Inspect bridge reconnect policy')).toBeDefined();
    expect(screen.getByText('[QUEUED]:')).toBeDefined();
  });

  it('renders an in-progress checklist task as RUNNING', () => {
    renderBar([{ id: 't2', text: 'Run focused regression suite', status: '/' }]);

    expect(screen.getByText('[RUNNING]:')).toBeDefined();
    expect(screen.getByText('Run focused regression suite')).toBeDefined();
  });

  it('filters out completed and x tasks', () => {
    const { container } = renderBar([
      { id: 't3', text: 'Already finished step', status: 'completed' },
      { id: 't4', text: 'Cancelled step', status: 'x' },
    ]);

    expect(container.innerHTML).toBe('');
    expect(screen.queryByText('TASKS')).toBeNull();
  });

});
