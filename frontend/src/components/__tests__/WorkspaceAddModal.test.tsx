import type { WorkspaceAddModalProps } from '../WorkspaceAddModal';
import { WorkspaceAddModal } from '../WorkspaceAddModal';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

type User = ReturnType<typeof userEvent.setup>;
type FolderCreate = WorkspaceAddModalProps['createWorkspaceFolder'];
type FolderPreparationResult = { ok: boolean; suggestedName?: string; error?: string };
type FolderPrepare = () => Promise<FolderPreparationResult>;

const CREATED_PATH = 'D:\\projects\\my-app';
const PATH_FIELD_LABEL = 'Workspace Directory Path (Local or SSH)';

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
  prepareWorkspaceFolderCreation: vi.fn<FolderPrepare>().mockResolvedValue({ ok: true }),
  folderPreparing: false,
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

/** The path field's FormField wrapper: label + input row + the error slot. */
const pathField = (): HTMLElement => screen.getByText(PATH_FIELD_LABEL).parentElement as HTMLElement;

/** "New Folder" in the path row next to Browse; rendered only while the explorer is closed. */
const pathRowNewFolderButton = (): HTMLElement =>
  within(pathField()).getByRole('button', { name: 'New Folder' });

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

  it('creates from a typed path through the New Folder button next to Browse', async () => {
    const user = userEvent.setup();
    const prepare = vi.fn<FolderPrepare>().mockResolvedValue({ ok: true, suggestedName: 'my-app' });
    const { rerenderWith } = renderModal({
      showFolderExplorer: false,
      prepareWorkspaceFolderCreation: prepare
    });

    const browse = screen.getByRole('button', { name: 'Browse' });
    const trigger = within(browse.parentElement as HTMLElement).getByRole('button', { name: 'New Folder' });
    expect(trigger).toBeEnabled();
    expect(screen.queryByLabelText('New folder name')).not.toBeInTheDocument();

    await user.click(trigger);
    await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));

    // The hook opens the explorer first and the controlling parent renders that prop change.
    rerenderWith({ showFolderExplorer: true });
    const input = await screen.findByLabelText('New folder name');
    expect(input).toHaveValue('my-app');
  });

  it('shows a typed-path preparation error in the path field instead of the create row', async () => {
    const user = userEvent.setup();
    const error = 'That location cannot be opened. Pick a different folder.';
    const prepare = vi.fn<FolderPrepare>().mockResolvedValue({ ok: false, error });
    renderModal({ showFolderExplorer: false, prepareWorkspaceFolderCreation: prepare });

    await user.click(pathRowNewFolderButton());

    await waitFor(() => expect(within(pathField()).getByText(error)).toBeInTheDocument());
    expect(screen.queryByLabelText('New folder name')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('disables the path-row New Folder button while a typed path is being prepared', async () => {
    const user = userEvent.setup();
    const prepare = vi.fn<FolderPrepare>();
    renderModal({
      showFolderExplorer: false,
      prepareWorkspaceFolderCreation: prepare,
      folderPreparing: true
    });

    const trigger = pathRowNewFolderButton();
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveAttribute('aria-busy', 'true');
    expect(trigger).toHaveAttribute('title', 'Preparing the folder location...');

    await user.click(trigger);
    expect(prepare).not.toHaveBeenCalled();
  });

  it('reports unavailable folder creation when the optional prepare prop is absent', async () => {
    const user = userEvent.setup();
    renderModal({ showFolderExplorer: false, prepareWorkspaceFolderCreation: undefined });

    expect(pathRowNewFolderButton()).toBeInTheDocument();
    await user.click(pathRowNewFolderButton());

    await waitFor(() =>
      expect(within(pathField()).getByText('Folder creation is unavailable.')).toBeInTheDocument()
    );
    expect(screen.queryByLabelText('New folder name')).not.toBeInTheDocument();
  });

  it('passes a nested relative path to createWorkspaceFolder once', async () => {
    const user = userEvent.setup();
    const createWorkspaceFolder = vi.fn<FolderCreate>().mockResolvedValue({
      ok: true,
      path: 'D:\\projects\\clients\\my-app'
    });
    renderModal({ createWorkspaceFolder });

    const input = await openNewFolderRow(user);
    await user.type(input, 'clients/my-app');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(createWorkspaceFolder).toHaveBeenCalledTimes(1));
    expect(createWorkspaceFolder).toHaveBeenCalledWith('clients/my-app');
  });

  it('renders the create row inside the same sticky wrapper as the explorer header', async () => {
    const user = userEvent.setup();
    renderModal();
    await openNewFolderRow(user);

    const header = document.querySelector<HTMLElement>('.folder-explorer-header');
    const stickyTop = document.querySelector<HTMLElement>('.folder-explorer-top');
    const row = screen.getByRole('group', { name: 'Create new folder' });

    // jsdom cannot compute `position: sticky`, so the sticky pairing is asserted structurally:
    // the header and the create row must be siblings inside the `.folder-explorer-top` wrapper.
    expect(stickyTop).not.toBeNull();
    expect(stickyTop).toContainElement(header);
    expect(stickyTop).toContainElement(row);
    expect(header).not.toContainElement(row);
  });

  it('disables the inline create controls while a typed path is being prepared', async () => {
    // Known contract gap, reported instead of patched: the create row derives its busy state
    // from `folderCreating` only (WorkspaceAddModal.tsx aria-busy/disabled), so `folderPreparing`
    // leaves the inline controls enabled. No user flow reaches this combination today, because
    // the path-row trigger disappears once the explorer is open and the row opens only after
    // preparation finishes. Flip this back to a normal test when the component is fixed.
    const user = userEvent.setup();
    const { rerenderWith } = renderModal();
    await openNewFolderRow(user);

    rerenderWith({ folderPreparing: true });

    const row = screen.getByRole('group', { name: 'Create new folder' });
    expect(row).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByLabelText('New folder name')).toBeDisabled();
    expect(within(row).getByRole('button', { name: 'Create' })).toBeDisabled();
    expect(within(row).getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });
});

describe('WorkspaceAddModal folder explorer search', () => {
  const searchableDirs = [
    { name: 'web-app', path: 'D:\\projects\\web-app' },
    { name: 'mobile-client', path: 'D:\\projects\\mobile-client' },
    { name: 'backend-service', path: 'D:\\projects\\backend-service' }
  ];

  it('filters the directory list as the user types', async () => {
    const user = userEvent.setup();
    renderModal({ explorerDirs: searchableDirs });

    const input = screen.getByLabelText('Search folders in this directory');
    expect(screen.getByRole('button', { name: 'mobile-client' })).toBeInTheDocument();

    await user.type(input, 'web');

    expect(screen.getByRole('button', { name: 'web-app' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'mobile-client' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'backend-service' })).not.toBeInTheDocument();
  });

  it('matches folder names case-insensitively', async () => {
    const user = userEvent.setup();
    renderModal({ explorerDirs: searchableDirs });

    await user.type(screen.getByLabelText('Search folders in this directory'), 'BACKEND');

    expect(screen.getByRole('button', { name: 'backend-service' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'web-app' })).not.toBeInTheDocument();
  });

  it('restores the full list when the search is cleared', async () => {
    const user = userEvent.setup();
    renderModal({ explorerDirs: searchableDirs });

    await user.type(screen.getByLabelText('Search folders in this directory'), 'web');
    await user.click(screen.getByRole('button', { name: 'Clear search' }));

    expect(screen.getByLabelText('Search folders in this directory')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'web-app' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'mobile-client' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'backend-service' })).toBeInTheDocument();
  });

  it('shows a no-match message instead of the empty-directory hint', async () => {
    const user = userEvent.setup();
    renderModal({ explorerDirs: searchableDirs });

    await user.type(screen.getByLabelText('Search folders in this directory'), 'nothing-matches');

    expect(screen.getByText('No folders match the search.')).toBeInTheDocument();
    expect(screen.queryByText('(Empty or Access Denied)')).not.toBeInTheDocument();
    expect(document.querySelectorAll('.folder-explorer-item')).toHaveLength(0);
  });

  it('hides the search field while the folder-create row is open', async () => {
    const user = userEvent.setup();
    renderModal({ explorerDirs: searchableDirs });

    await openNewFolderRow(user);
    expect(screen.queryByLabelText('Search folders in this directory')).not.toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.getByLabelText('Search folders in this directory')).toBeInTheDocument();
  });

  it('resets the search when the modal is closed and reopened', async () => {
    const user = userEvent.setup();
    const { rerenderWith } = renderModal({ explorerDirs: searchableDirs });

    await user.type(screen.getByLabelText('Search folders in this directory'), 'web');
    rerenderWith({ show: false });
    rerenderWith({ show: true });

    const input = screen.getByLabelText('Search folders in this directory');
    expect(input).toHaveValue('');
    expect(screen.getByRole('button', { name: 'web-app' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'mobile-client' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'backend-service' })).toBeInTheDocument();
  });
});
