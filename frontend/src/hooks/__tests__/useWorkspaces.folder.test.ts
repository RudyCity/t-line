import { useWorkspaces } from '../useWorkspaces';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

type CreateResult = { ok: boolean; path?: string; error?: string };
type PreparationResult = { ok: boolean; suggestedName?: string; error?: string };
type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

const jsonResponse = (body: unknown, init: { ok?: boolean; status?: number } = {}): Response =>
  ({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => body
  } as unknown as Response);

const DIRECTORY_LISTING = { currentPath: 'D:\\projects', parentPath: 'D:\\', directories: [] };

const showAlert = vi.fn();

let fetchMock = vi.fn<FetchFn>();

const routeFetch = (createResponse: () => Promise<Response> = async () => jsonResponse({ success: true })) => {
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url.startsWith('/api/fs/list')) return jsonResponse(DIRECTORY_LISTING);
    if (url === '/api/fs/create') return createResponse();
    return jsonResponse({}, { ok: false, status: 404 });
  });
};

/** Path the fs list endpoint was asked to open, decoded from the query string. */
const requestedListPath = (url: string) => new URL(url, 'http://localhost').searchParams.get('path') ?? '';

const listCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/fs/list'));

/** Only the given directories answer the fs list probe; everything else is unopenable. */
const routeOpenableDirectories = (...openable: string[]) => {
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url.startsWith('/api/fs/list')) {
      const requested = requestedListPath(url);
      if (openable.includes(requested)) {
        return jsonResponse({ currentPath: requested, parentPath: '', directories: [] });
      }
      return jsonResponse({ error: 'Directory not found.' }, { ok: false, status: 400 });
    }
    if (url === '/api/fs/create') return jsonResponse({ success: true });
    return jsonResponse({}, { ok: false, status: 404 });
  });
};

const mountHook = () => renderHook(() => useWorkspaces(false, 'test-token', showAlert));

const browseIntoProjects = async (result: ReturnType<typeof mountHook>['result']) => {
  await act(async () => {
    await result.current.fetchDirectoryList('D:\\projects');
  });
};

const typeWorkspacePath = async (
  result: ReturnType<typeof mountHook>['result'],
  path: string
): Promise<void> => {
  await act(async () => {
    result.current.setNewWorkspacePath(path);
  });
};

const callPrepare = async (
  result: ReturnType<typeof mountHook>['result']
): Promise<PreparationResult | undefined> => {
  let outcome: PreparationResult | undefined;
  await act(async () => {
    outcome = await result.current.prepareWorkspaceFolderCreation();
  });
  return outcome;
};

const callCreate = async (
  result: ReturnType<typeof mountHook>['result'],
  name: string
): Promise<CreateResult | undefined> => {
  let outcome: CreateResult | undefined;
  await act(async () => {
    outcome = await result.current.createWorkspaceFolder(name);
  });
  return outcome;
};

const createFolderCalls = () => fetchMock.mock.calls.filter(([url]) => url === '/api/fs/create');

beforeEach(() => {
  fetchMock = vi.fn<FetchFn>();
  vi.stubGlobal('fetch', fetchMock);
  showAlert.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useWorkspaces.createWorkspaceFolder', () => {
  it('posts the joined path as a directory and adopts it as the workspace path', async () => {
    routeFetch();
    const { result } = mountHook();
    await browseIntoProjects(result);

    const outcome = await callCreate(result, 'my-app');

    expect(outcome).toEqual({ ok: true, path: 'D:\\projects\\my-app' });
    expect(result.current.newWorkspacePath).toBe('D:\\projects\\my-app');
    expect(result.current.folderCreating).toBe(false);

    const createCalls = createFolderCalls();
    expect(createCalls).toHaveLength(1);
    const [, init] = createCalls[0];
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({
      'Content-Type': 'application/json',
      Authorization: 'Bearer test-token'
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      path: 'D:\\projects\\my-app',
      isDirectory: true
    });
  });

  it('exposes folderCreating while the create request is in flight and refuses overlap', async () => {
    let releaseCreate!: (response: Response) => void;
    routeFetch(() => new Promise<Response>((resolve) => { releaseCreate = resolve; }));

    const { result } = mountHook();
    await browseIntoProjects(result);

    let pending!: Promise<CreateResult>;
    act(() => {
      pending = result.current.createWorkspaceFolder('my-app');
    });
    await waitFor(() => expect(result.current.folderCreating).toBe(true));

    const duplicate = await callCreate(result, 'other');
    expect(duplicate).toEqual({ ok: false, error: 'A folder is already being created.' });
    expect(createFolderCalls()).toHaveLength(1);

    await act(async () => {
      releaseCreate(jsonResponse({ success: true }));
      await pending;
    });
    expect(result.current.folderCreating).toBe(false);
    expect(result.current.newWorkspacePath).toBe('D:\\projects\\my-app');
  });

  it('rejects an invalid folder name without calling the create endpoint', async () => {
    routeFetch();
    const { result } = mountHook();
    await browseIntoProjects(result);

    const outcome = await callCreate(result, 'bad:name');

    expect(outcome).toEqual({ ok: false, error: expect.stringContaining('cannot contain') });
    expect(createFolderCalls()).toHaveLength(0);
    expect(result.current.folderCreating).toBe(false);
    expect(result.current.newWorkspacePath).toBe('');
  });

  it('refuses to create a folder before a directory has been browsed', async () => {
    routeFetch();
    const { result } = mountHook();

    const outcome = await callCreate(result, 'my-app');

    expect(outcome).toEqual({
      ok: false,
      error: 'Open a folder first, then create the new workspace folder inside it.'
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('surfaces the server error and leaves the workspace path untouched', async () => {
    // The real POST /api/fs/create answers an existing path with 400 (backend/tests/fsCreate.test.ts).
    routeFetch(async () => jsonResponse({ error: 'Path already exists.' }, { ok: false, status: 400 }));
    const { result } = mountHook();
    await browseIntoProjects(result);

    const outcome = await callCreate(result, 'my-app');

    expect(outcome).toEqual({ ok: false, error: 'Path already exists.' });
    expect(result.current.newWorkspacePath).toBe('');
    expect(result.current.folderCreating).toBe(false);
  });

  it('converts a thrown network failure into a typed error instead of throwing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    routeFetch(() => Promise.reject(new Error('network down')));
    const { result } = mountHook();
    await browseIntoProjects(result);

    const outcome = await callCreate(result, 'my-app');

    expect(outcome).toEqual({
      ok: false,
      error: 'Could not create the folder. Check that the location is writable.'
    });
    expect(result.current.folderCreating).toBe(false);
  });
});

describe('useWorkspaces.createWorkspaceFolder nested paths', () => {
  it('creates one directory per segment in order and adopts the final path', async () => {
    routeFetch();
    const { result } = mountHook();
    await browseIntoProjects(result);

    const outcome = await callCreate(result, 'clients/my-app');

    expect(outcome).toEqual({ ok: true, path: 'D:\\projects\\clients\\my-app' });
    expect(result.current.newWorkspacePath).toBe('D:\\projects\\clients\\my-app');
    expect(result.current.folderCreating).toBe(false);

    expect(createFolderCalls().map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
      { path: 'D:\\projects\\clients', isDirectory: true },
      { path: 'D:\\projects\\clients\\my-app', isDirectory: true }
    ]);
  });

  it('stops at the first failing segment and returns its backend error', async () => {
    let attempts = 0;
    routeFetch(async () => {
      attempts += 1;
      if (attempts === 1) return jsonResponse({ success: true });
      return jsonResponse({ error: 'Path already exists.' }, { ok: false, status: 400 });
    });
    const { result } = mountHook();
    await browseIntoProjects(result);

    const outcome = await callCreate(result, 'clients/my-app');

    expect(outcome).toEqual({ ok: false, error: 'Path already exists.' });
    expect(createFolderCalls()).toHaveLength(2);
    expect(result.current.newWorkspacePath).toBe('');
    expect(result.current.folderCreating).toBe(false);
  });
});

describe('useWorkspaces.prepareWorkspaceFolderCreation', () => {
  it('opens the explorer on a typed path that is an existing directory', async () => {
    routeOpenableDirectories('D:\\projects');
    const { result } = mountHook();
    await typeWorkspacePath(result, 'D:\\projects');

    const outcome = await callPrepare(result);

    expect(outcome).toEqual({ ok: true });
    expect(result.current.showFolderExplorer).toBe(true);
    expect(result.current.explorerPath).toBe('D:\\projects');
  });

  it('opens the parent and suggests the last segment when the typed path is missing', async () => {
    routeOpenableDirectories('D:\\projects');
    const { result } = mountHook();
    await typeWorkspacePath(result, 'D:\\projects\\my-app');

    const outcome = await callPrepare(result);

    expect(outcome).toEqual({ ok: true, suggestedName: 'my-app' });
    expect(result.current.showFolderExplorer).toBe(true);
    expect(result.current.explorerPath).toBe('D:\\projects');
  });

  it('reports an error when neither the typed path nor its parent can be opened', async () => {
    routeOpenableDirectories();
    const { result } = mountHook();
    await typeWorkspacePath(result, 'D:\\projects\\my-app');

    const outcome = await callPrepare(result);

    expect(outcome?.ok).toBe(false);
    expect(outcome?.error).toContain('cannot be opened');
    expect(result.current.showFolderExplorer).toBe(false);
    expect(result.current.explorerPath).toBe('');
    expect(listCalls()).toHaveLength(2);
  });

  it('rejects an empty typed path without probing the filesystem', async () => {
    routeFetch();
    const { result } = mountHook();

    const outcome = await callPrepare(result);

    expect(outcome).toEqual({
      ok: false,
      error: 'Type a folder path first, or open Browse to pick a location.'
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('exposes folderPreparing while the probe is in flight and clears it afterwards', async () => {
    let listAttempt = 0;
    let releaseProbe!: (response: Response) => void;
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (!url.startsWith('/api/fs/list')) return jsonResponse({}, { ok: false, status: 404 });
      listAttempt += 1;
      if (listAttempt === 1) {
        return new Promise<Response>((resolve) => {
          releaseProbe = resolve;
        });
      }
      return jsonResponse({ currentPath: 'D:\\projects', parentPath: 'D:\\', directories: [] });
    });

    const { result } = mountHook();
    await typeWorkspacePath(result, 'D:\\projects');

    let pending!: Promise<PreparationResult>;
    act(() => {
      pending = result.current.prepareWorkspaceFolderCreation();
    });
    await waitFor(() => expect(result.current.folderPreparing).toBe(true));

    await act(async () => {
      releaseProbe(jsonResponse({ currentPath: 'D:\\projects', parentPath: 'D:\\', directories: [] }));
      await pending;
    });

    expect(result.current.folderPreparing).toBe(false);
    expect(result.current.showFolderExplorer).toBe(true);
    expect(result.current.explorerPath).toBe('D:\\projects');
  });
});
