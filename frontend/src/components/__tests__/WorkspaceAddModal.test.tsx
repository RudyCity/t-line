import type { WorkspaceAddModalProps } from '../WorkspaceAddModal';
import { WorkspaceAddModal } from '../WorkspaceAddModal';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

type User = ReturnType<typeof userEvent.setup>;
type FolderCreate = WorkspaceAddModalProps['createWorkspaceFolder'];

const CREATED_PATH = 'D:\\projects\\my-app';

const buildProps = (overrides: Partial<WorkspaceAddModalProps> = {}): WorkspaceAddModalProps => ({
  show: true,
  onClose: vi.fn<WorkspaceAddModalProps['onClose']>(),
  onSubmit: vi.fn<WorkspaceAddModalProps['onSubmit']>(),
  newWorkspacePath: '',
  setNewWorkspacePath: vi.fn<WorkspaceAddModalProps['setNewWorkspacePath']>(),
  newWorkspaceShell: 'powershell',
  setNewWorkspaceShell: vi.fn<WorkspaceAddModalProps['setNewWorkspaceShell']>(),
  handleFolderBrowse: vi.fn<WorkspaceAddModalProps['handleFolderBrowse']>(),
  showFolderExplorer: true,
  setShowFolderExplorer: vi.fn<WorkspaceAddModalProps['setShowFolderExplorer']>(),
  explorerPath: 'D:\\projects',
  explorerParent: 'D:\\',
  explorerDirs: [],
  fetchDirectoryList: vi.fn<WorkspaceAddModalProps['fetchDirectoryList']>(),
  createWorkspaceFolder: vi.fn<FolderCreate>().mockResolvedValue({ ok: true, path: CREATED_PATH }),
  folderCreating: false,
  ...overrides
});

const renderModal = (overrides: Partial<WorkspaceAddModalProps> = {}) => {
  const props = buildProps(overrides);
  const view = render(<WorkspaceAddModal {...props} />);
  const rerenderWith = (next: Partial<WorkspaceAddModalProps>) => {
    const nextProps = { ...props, ...next };
    view.rerender(<WorkspaceAddModal {...nextProps} />);
    return nextProps;
  };
  return { ...view, props, rerenderWith };
};

const openNewFolderRow = async (user: User): Promise<HTMLElement> => {
  await user.click(screen.getByRole('button', { name: 'New Folder' }));
  return screen.getByLabelText('New folder name');
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('WorkspaceAddModal new folder creation', () => {
  it('creates a folder when a name is confirmed with Enter', async () => {
    const user = userEvent.setup();
    const createWorkspaceFolder = vi.fn<FolderCreate>().mockResolvedValue({ ok: true, path: CREATED_PATH });
    const { props } = renderModal({ createWorkspaceFolder });

    const trigger = screen.getByRole('button', { name: 'New Folder' });
    expect(trigger).toBeEnabled();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('New folder name')).not.toBeInTheDocument();

    const input = await openNewFolderRow(user);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(input).toHaveFocus();

    await user.type(input, 'my-app');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(createWorkspaceFolder).toHaveBeenCalledTimes(1));
    expect(createWorkspaceFolder).toHaveBeenCalledWith('my-app');
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it('closes the create row after success and keeps the modal usable', async () => {
    const user = userEvent.setup();
    const createWorkspaceFolder = vi.fn<FolderCreate>().mockResolvedValue({ ok: true, path: CREATED_PATH });
    renderModal({ createWorkspaceFolder });

    const input = await openNewFolderRow(user);
    await user.type(input, 'my-app');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(screen.queryByLabelText('New folder name')).not.toBeInTheDocument());
    expect(createWorkspaceFolder).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Track New Workspace')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Track Workspace' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'New Folder' }));
    expect(screen.getByLabelText('New folder name')).toHaveValue('');
  });

  it('keeps the row open and shows the error when creation is rejected', async () => {
    const user = userEvent.setup();
    const createWorkspaceFolder = vi.fn<FolderCreate>().mockResolvedValue({
      ok: false,
      error: 'Path already exists.'
    });
    renderModal({ createWorkspaceFolder });

    const input = await openNewFolderRow(user);
    await user.type(input, 'my-app');
    await user.keyboard('{Enter}');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Path already exists.');
    expect(createWorkspaceFolder).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('New folder name')).toHaveValue('my-app');
    expect(screen.getByRole('group', { name: 'Create new folder' })).toBeInTheDocument();
  });

  it('disables folder creation in the drives list with an explanatory title', () => {
    renderModal({ explorerPath: '', explorerParent: null });

    const trigger = screen.getByRole('button', { name: 'New Folder' });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveAttribute('title', 'Open a folder first');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText(/Path: Drives/)).toBeInTheDocument();
  });

  it('locks the create row while a folder is being created', async () => {
    const user = userEvent.setup();
    const createWorkspaceFolder = vi.fn<FolderCreate>().mockResolvedValue({ ok: true, path: CREATED_PATH });
    const { rerenderWith } = renderModal({ createWorkspaceFolder });

    const input = await openNewFolderRow(user);
    await user.type(input, 'my-app');

    rerenderWith({ folderCreating: true });

    const row = screen.getByRole('group', { name: 'Create new folder' });
    expect(row).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByLabelText('New folder name')).toBeDisabled();
    expect(within(row).getByRole('button', { name: 'Creating...' })).toBeDisabled();
    expect(within(row).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'New Folder' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'New Folder' })).toHaveAttribute('title', 'Creating a folder...');
    expect(createWorkspaceFolder).not.toHaveBeenCalled();
  });

  it('surfaces the empty-name error instead of silently ignoring Enter', async () => {
    const user = userEvent.setup();
    const createWorkspaceFolder = vi.fn<FolderCreate>().mockResolvedValue({ ok: true, path: CREATED_PATH });
    renderModal({ createWorkspaceFolder });

    const input = await openNewFolderRow(user);
    await user.type(input, '   ');
    await user.keyboard('{Enter}');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Enter a folder name.');
    expect(createWorkspaceFolder).not.toHaveBeenCalled();
  });

  it('cancels the create row on Escape without creating anything', async () => {
    const user = userEvent.setup();
    const createWorkspaceFolder = vi.fn<FolderCreate>().mockResolvedValue({ ok: true, path: CREATED_PATH });
    renderModal({ createWorkspaceFolder });

    const input = await openNewFolderRow(user);
    await user.type(input, 'my-app');
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByLabelText('New folder name')).not.toBeInTheDocument());
    expect(createWorkspaceFolder).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'New Folder' })).toHaveAttribute('aria-expanded', 'false');

    await user.click(screen.getByRole('button', { name: 'New Folder' }));
    expect(screen.getByLabelText('New folder name')).toHaveValue('');
  });

  it('resets the create row when the modal is closed and reopened', async () => {
    const user = userEvent.setup();
    const { rerenderWith } = renderModal();

    const input = await openNewFolderRow(user);
    await user.type(input, 'draft');

    rerenderWith({ show: false });
    expect(screen.queryByRole('group', { name: 'Create new folder' })).not.toBeInTheDocument();

    rerenderWith({ show: true });
    expect(screen.queryByLabelText('New folder name')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'New Folder' }));
    expect(screen.getByLabelText('New folder name')).toHaveValue('');
  });
});
