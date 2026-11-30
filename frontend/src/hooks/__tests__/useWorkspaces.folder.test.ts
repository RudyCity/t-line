import { useWorkspaces } from '../useWorkspaces';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

type CreateResult = { ok: boolean; path?: string; error?: string };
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

const mountHook = () => renderHook(() => useWorkspaces(false, 'test-token', showAlert));

const browseIntoProjects = async (result: ReturnType<typeof mountHook>['result']) => {
  await act(async () => {
    await result.current.fetchDirectoryList('D:\\projects');
  });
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
    routeFetch(async () => jsonResponse({ error: 'Path already exists.' }, { ok: false, status: 409 }));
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
