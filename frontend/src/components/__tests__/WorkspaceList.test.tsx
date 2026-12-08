import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceList, type WorkspaceListProps } from '../WorkspaceList';
import type { WorkspaceInfo } from '../../hooks/useTerminals';

/**
 * The sidebar project list is minimalist by hierarchy, not by dropping data:
 * the selected project carries its path and branches, an idle project is a
 * single row. These assertions protect that composition without pinning colors.
 */

const workspaces: WorkspaceInfo[] = [
  {
    id: 'ws-a',
    name: 'alpha',
    path: 'D:/work/alpha',
    isGit: true,
    worktrees: [{ path: 'D:/work/alpha', commit: 'abc1234', branch: 'main', isMain: true }],
    branches: ['main', 'release'],
  },
  {
    id: 'ws-b',
    name: 'beta',
    path: 'D:/work/beta',
    isGit: true,
    worktrees: [
      { path: 'D:/work/beta', commit: 'def5678', branch: 'main', isMain: true, isDirty: true, dirtyCount: 3 },
    ],
    branches: ['main', 'feature'],
  },
];

const renderList = (overrides: Partial<WorkspaceListProps> = {}) => {
  const props: WorkspaceListProps = {
    workspaces,
    tabs: [{ id: 'tab-a', name: 'readme', type: 'file', filePath: 'D:/work/alpha/readme.md', workspaceId: 'ws-a' }],
    activeTabId: 'tab-a',
    terminalInstances: {},
    workspaceActiveTab: { 'ws-a': 'tab-a' },
    onWorkspaceClick: vi.fn(),
    onWorktreeClick: vi.fn(),
    setPanelWorkspace: vi.fn(),
    setActivePanel: vi.fn(),
    handleOpenWorktreeModal: vi.fn(),
    openTerminal: vi.fn(),
    handleRemoveWorkspace: vi.fn(),
    handleRemoveWorktree: vi.fn(),
    onEditWorkspace: vi.fn(),
    panelWorktreePath: null,
    panelWorkspace: null,
    showSearch: false,
    ...overrides,
  };
  const view = render(<WorkspaceList {...props} />);
  return { ...view, props };
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('WorkspaceList minimalist composition', () => {
  it('renders one active project row with branches and leaves idle projects single-line', () => {
    const { container, queryAllByText } = renderList();

    expect(container.querySelectorAll('.ws-card')).toHaveLength(2);
    expect(container.querySelector('.ws-card-active')).not.toBeNull();

    // Only the selected project expands into its branch list.
    expect(container.querySelectorAll('.ws-branch-row')).toHaveLength(2);
    expect(queryAllByText('release')).toHaveLength(1);
    expect(queryAllByText('feature')).toHaveLength(0);
  });

  it('shows one status dot per state instead of the old process badge row', () => {
    const { container } = renderList();

    expect(container.querySelectorAll('.ws-active-process-badge')).toHaveLength(0);
    expect(container.querySelectorAll('.ws-status-dot')).toHaveLength(0);
    const dirty = container.querySelector('.ws-dirty-dot');
    expect(dirty).not.toBeNull();
    expect(dirty?.getAttribute('aria-label')).toBe('3 uncommitted changes');
  });

  it('keeps the actions menu mounted but out of the layout until interaction', () => {
    const { container } = renderList();
    expect(container.querySelectorAll('.ws-card-actions')).toHaveLength(2);
  });

  it('reports how many projects match the search', () => {
    const { container } = renderList({ showSearch: true });
    const input = container.querySelector('.ws-search-input') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'alpha' } });

    expect(container.querySelector('.ws-search-count')?.textContent).toBe('1 of 2');
  });

  it('opens the clicked project', () => {
    const onWorkspaceClick = vi.fn();
    const { container } = renderList({ onWorkspaceClick });
    // Dirty projects sort above the selection, so pick by state, not by index.
    const idleCard = container.querySelector('.ws-card:not(.ws-card-active)') as HTMLElement;

    fireEvent.click(idleCard);

    expect(onWorkspaceClick).toHaveBeenCalledWith('ws-b');
  });

  it('right-click opens the workspace action menu', () => {
    const openTerminal = vi.fn();
    const { container } = renderList({ openTerminal });
    const activeCard = container.querySelector('.ws-card-active') as HTMLElement;

    fireEvent.contextMenu(activeCard);

    expect(screen.getByRole('menu', { name: 'Workspace actions' })).toBeDefined();
    expect(screen.getByText('Open terminal here')).toBeDefined();
    expect(screen.getByText('Copy workspace path')).toBeDefined();

    fireEvent.click(screen.getByRole('menuitem', { name: /Open terminal here/ }));

    expect(openTerminal).toHaveBeenCalledWith('alpha', 'D:/work/alpha', undefined);
  });

  it('right-click closes the kebab dropdown before opening its own menu', () => {
    const { container } = renderList();
    const idleCard = container.querySelector('.ws-card:not(.ws-card-active)') as HTMLElement;
    const kebab = idleCard.querySelector('.ws-card-actions button') as HTMLButtonElement;

    fireEvent.click(kebab);
    expect(container.querySelector('.ws-card-dropdown-open')).not.toBeNull();

    fireEvent.contextMenu(idleCard);
    expect(container.querySelector('.ws-card-dropdown-open')).toBeNull();
  });

  it('opens the workspace menu with Shift+F10 on the focused card', () => {
    const { container } = renderList();
    const activeCard = container.querySelector('.ws-card-active') as HTMLElement;

    activeCard.focus();
    fireEvent.keyDown(activeCard, { key: 'F10', shiftKey: true });

    expect(screen.getByRole('menu', { name: 'Workspace actions' })).toBeDefined();
  });

  it('runs the first action with Enter right after Shift+F10', () => {
    const openTerminal = vi.fn();
    const { container } = renderList({ openTerminal });
    const activeCard = container.querySelector('.ws-card-active') as HTMLElement;

    activeCard.focus();
    fireEvent.keyDown(activeCard, { key: 'F10', shiftKey: true });
    fireEvent.keyDown(window, { key: 'Enter' });

    expect(openTerminal).toHaveBeenCalledWith('alpha', 'D:/work/alpha', undefined);
  });
});
