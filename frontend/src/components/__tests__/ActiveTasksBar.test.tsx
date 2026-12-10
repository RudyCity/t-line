// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { ActiveTasksBar, ChecklistTaskItem } from '../ActiveTasksBar';
import type { AssistantDraftTask, AssistantTaskStats } from '../AssistantTaskDraftApi';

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

  const bgTask = (overrides: Partial<AssistantDraftTask> = {}): AssistantDraftTask => ({
    taskId: 'c7ba78d0-1719-4a8e-90b4-15832cf48114',
    goalId: 'goal-1',
    title: 'Deploy release build',
    domain: 'coding',
    status: 'running',
    revision: 1,
    priority: 'urgent',
    tags: ['backend', 'release'],
    createdAt: 1,
    updatedAt: 2,
    evidenceIds: [],
    ...overrides,
  });

  const bgStats: AssistantTaskStats = {
    total: 7,
    byStatus: { running: 1 },
    byDomain: { coding: 1 },
    byPriority: { urgent: 1 },
    events: 3,
    nextEventSeq: 4,
    capacity: { tasks: 100, events: 1000 },
  };

  const renderBackground = (task: AssistantDraftTask, onSelect?: (t: AssistantDraftTask) => void) => render(
    <ActiveTasksBar
      subagents={[]}
      procs={[]}
      checklistTasks={[]}
      backgroundTasks={[task]}
      backgroundStats={bgStats}
      onSelectBackgroundTask={onSelect}
      onSelectSubAgent={() => {}}
    />
  );

  it('renders a running background task with status, priority badge, tags and stats total', () => {
    renderBackground(bgTask());

    expect(screen.getByText('[BG]:')).toBeDefined();
    expect(screen.getByText('Deploy release build')).toBeDefined();
    expect(screen.getByText('running')).toBeDefined();
    expect(screen.getByText('urgent')).toBeDefined();
    expect(screen.getByText('#backend')).toBeDefined();
    expect(screen.getByText('#release')).toBeDefined();
    expect(screen.getByText(/7 total/)).toBeDefined();
  });

  it('omits the priority badge for normal priority background tasks', () => {
    renderBackground(bgTask({ title: 'Routine cleanup', priority: 'normal' }));

    expect(screen.getByText('Routine cleanup')).toBeDefined();
    expect(screen.queryByText('normal')).toBeNull();
  });

  it('filters out completed background tasks', () => {
    const { container } = renderBackground(bgTask({ title: 'Finished deploy', status: 'completed' }));

    expect(container.innerHTML).toBe('');
    expect(screen.queryByText('Finished deploy')).toBeNull();
  });

  it('calls onSelectBackgroundTask when a background row is clicked', () => {
    let selected: AssistantDraftTask | null = null;
    renderBackground(bgTask(), (task) => { selected = task; });

    fireEvent.click(screen.getByText('Deploy release build'));

    expect(selected).not.toBeNull();
    expect((selected as AssistantDraftTask | null)?.taskId).toBe('c7ba78d0-1719-4a8e-90b4-15832cf48114');
  });

});
