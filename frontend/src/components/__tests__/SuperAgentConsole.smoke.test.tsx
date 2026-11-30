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

  readyState = FakeWebSocket.CONNECTING;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  constructor(
    public readonly url: string,
    public readonly protocols?: string | string[],
  ) {}

  send(_data: string): void {}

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

const originalScrollIntoView = Element.prototype.scrollIntoView;

/** Let the mount-time fetches settle inside act so late state updates stay hermetic. */
const flushMountEffects = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('fetch', vi.fn(async () => offlineResponse()));
  // jsdom has no layout engine; the chat thread scrolls on mount.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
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
});
