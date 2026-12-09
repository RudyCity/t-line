import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SuperAgentConsole } from '../SuperAgentConsole';

/** Smoke-render guard for the split assistant console composition.
 *
 * The console delegates its toolbar, chat thread and right activity/monitor
 * sidebar to dedicated `superAgent/` modules. A composition break (unwired prop,
 * module-level crash, import cycle) only shows up once the whole console mounts,
 * so this test mounts the real component in jsdom against an offline network and
 * a fake bridge socket, then asserts each delegated surface exists. It asserts
 * structure the console owns, never user-facing copy. */

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  /** Every socket the console opened in this test; the last one is the live bridge. */
  static readonly instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  /** Frames the console actually dispatched through this socket. */
  readonly sent: string[] = [];
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  constructor(
    public readonly url: string,
    public readonly protocols?: string | string[],
  ) {
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = FakeWebSocket.CLOSED;
  }

  addEventListener(): void {}

  removeEventListener(): void {}

  dispatchEvent(): boolean {
    return false;
  }
}

/** Offline bridge shape: callers only act on `ok`, so every REST effect is a no-op. */
const offlineResponse = () => ({
  ok: false,
  status: 0,
  statusText: 'stubbed offline',
  json: async () => ({}),
  text: async () => '',
  headers: new Headers(),
  body: null,
});

/** Server-owned model config: the only read the composer needs to become sendable. */
const presetConfig = {
  presets: { single: [{ id: 'smoke-preset', name: 'Smoke Preset' }], multi: [] },
  activePresetId: { single: 'smoke-preset', multi: '' },
};

const stubConfigFetch = () =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      if (String(input).includes('/api/superagent/config')) {
        return { ...offlineResponse(), ok: true, status: 200, json: async () => presetConfig };
      }
      return offlineResponse();
    }),
  );

const SEEDED_SESSION_ID = 'sess-smoke-send';

/** Seed one workspace session so a send targets an existing chat instead of a new one. */
const seedExistingSession = () =>
  localStorage.setItem(
    'superagent_sessions_default',
    JSON.stringify([{ id: SEEDED_SESSION_ID, title: 'Smoke session', createdAt: 1, updatedAt: 1 }]),
  );

const latestSocket = (): FakeWebSocket => {
  const socket = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
  if (!socket) throw new Error('the console never opened a bridge socket');
  return socket;
};

/** Flip the fake socket to OPEN and run the console's real onopen handler. */
const openBridge = async (socket: FakeWebSocket) => {
  await act(async () => {
    socket.readyState = FakeWebSocket.OPEN;
    socket.onopen?.(new Event('open'));
  });
};

/** Deliver one bridge frame to the console's real onmessage handler. */
const deliverFrame = async (socket: FakeWebSocket, payload: unknown) => {
  await act(async () => {
    socket.onmessage?.(new MessageEvent('message', { data: JSON.stringify(payload) }));
  });
};

const originalScrollIntoView = Element.prototype.scrollIntoView;

/** Let the mount-time fetches settle inside act so late state updates stay hermetic. */
const flushMountEffects = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  FakeWebSocket.instances.length = 0;
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('fetch', vi.fn(async () => offlineResponse()));
  // jsdom has no layout engine; the chat thread scrolls on mount.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  FakeWebSocket.instances.length = 0;
  Element.prototype.scrollIntoView = originalScrollIntoView;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('SuperAgentConsole composition', () => {
  it('mounts the chat thread, toolbar and right sidebar without throwing', async () => {
    const { container } = render(<SuperAgentConsole />);
    await flushMountEffects();

    expect(container.querySelector('.sa-chat-thread')).not.toBeNull();
    expect(screen.getByTitle('Toggle Chat History Sidebar')).toBeInTheDocument();
    expect(container.querySelector('.superagent-monitor-panel')).not.toBeNull();
  });

  it('mounts the delegated composition again after an unmount (no leaked module state)', async () => {
    const first = render(<SuperAgentConsole />);
    await flushMountEffects();
    expect(first.container.querySelector('.sa-chat-thread')).not.toBeNull();
    first.unmount();

    const second = render(<SuperAgentConsole />);
    await flushMountEffects();
    expect(second.container.querySelector('.sa-chat-thread')).not.toBeNull();
    expect(screen.getByTitle('Toggle Chat History Sidebar')).toBeInTheDocument();
    expect(second.container.querySelector('.superagent-monitor-panel')).not.toBeNull();
  });

  it('renders the composer textarea and keeps typed input in its value', async () => {
    const { container } = render(<SuperAgentConsole />);
    await flushMountEffects();

    const composerIsland = container.querySelector('.sa-input-floating-island');
    expect(composerIsland).not.toBeNull();

    const composer = within(composerIsland as HTMLElement).getByRole('textbox');
    expect(composer.tagName).toBe('TEXTAREA');

    fireEvent.change(composer, { target: { value: 'Review the last turn' } });
    expect(composer).toHaveValue('Review the last turn');
  });

  it('keeps an unsent draft inside the chat it was typed in', async () => {
    localStorage.setItem(
      'superagent_sessions_default',
      JSON.stringify([
        { id: 'sess-draft-a', title: 'Draft chat A', createdAt: 1, updatedAt: 1 },
        { id: 'sess-draft-b', title: 'Draft chat B', createdAt: 2, updatedAt: 2 },
      ]),
    );
    const { container } = render(<SuperAgentConsole />);
    await flushMountEffects();

    const sidebar = container.querySelector('.superagent-history-panel') as HTMLElement;
    const composerIsland = container.querySelector('.sa-input-floating-island') as HTMLElement;
    const composer = within(composerIsland).getByRole('textbox');

    fireEvent.change(composer, { target: { value: 'unsent draft for A' } });
    expect(composer).toHaveValue('unsent draft for A');

    await act(async () => {
      fireEvent.click(within(sidebar).getByText('Draft chat B'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    // The other chat must start empty instead of inheriting A's draft.
    expect(composer).toHaveValue('');

    fireEvent.change(composer, { target: { value: 'unsent draft for B' } });

    await act(async () => {
      fireEvent.click(within(sidebar).getByText('Draft chat A'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(composer).toHaveValue('unsent draft for A');

    await act(async () => {
      fireEvent.click(within(sidebar).getByText('Draft chat B'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(composer).toHaveValue('unsent draft for B');
  });

  it('toggles the history sidebar surface from the toolbar control', async () => {
    const { container } = render(<SuperAgentConsole />);
    await flushMountEffects();

    const toggle = screen.getByTitle('Toggle Chat History Sidebar');
    expect(container.querySelector('.superagent-history-panel')).not.toBeNull();

    fireEvent.click(toggle);
    expect(container.querySelector('.superagent-history-panel')).toBeNull();

    fireEvent.click(toggle);
    expect(container.querySelector('.superagent-history-panel')).not.toBeNull();
  });

  it('dispatches the typed composer text as one bridge prompt frame', async () => {
    seedExistingSession();
    stubConfigFetch();
    const { container } = render(<SuperAgentConsole />);
    await flushMountEffects();

    const socket = latestSocket();
    await openBridge(socket);
    // The bridge reports this session READY; a prompt is only dispatched to a ready socket.
    await deliverFrame(socket, { type: 'session_lifecycle', sessionId: SEEDED_SESSION_ID, state: 'READY' });

    const composerIsland = container.querySelector('.sa-input-floating-island');
    expect(composerIsland).not.toBeNull();
    const composer = within(composerIsland as HTMLElement).getByRole('textbox');
    expect((composer as HTMLTextAreaElement).disabled).toBe(false);

    fireEvent.change(composer, { target: { value: 'Summarize the failing build' } });
    await act(async () => {
      fireEvent.keyDown(composer, { key: 'Enter', code: 'Enter', shiftKey: false });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const sentPayloads = socket.sent.map((frame) => JSON.parse(frame));
    const promptPayload = sentPayloads.find((payload) => payload.type === 'prompt');
    expect(promptPayload).toBeDefined();
    expect(promptPayload.text).toBe('Summarize the failing build');
    expect(promptPayload.sessionId).toBe(SEEDED_SESSION_ID);
  });

  it('mounts the settings menu surface from the toolbar trigger and dismisses it on outside click', async () => {
    render(<SuperAgentConsole />);
    await flushMountEffects();

    expect(screen.queryByTitle('Close menu')).toBeNull();
    fireEvent.click(screen.getByTitle('SuperAgent Menu'));
    expect(screen.getByTitle('Close menu')).toBeInTheDocument();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByTitle('Close menu')).toBeNull();
  });
});
