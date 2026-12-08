import { act, cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONSOLE_DRAWER_MAX_WIDTH,
  CONSOLE_NARROW_MAX_WIDTH,
  useConsolePanelLayout,
  type SuperAgentConsoleLayout,
} from '../superAgent/useConsolePanelLayout';

/** Drive the hook with a controllable canvas width and ResizeObserver tick. */
class FakeResizeObserver {
  static current: FakeResizeObserver | null = null;
  private readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    FakeResizeObserver.current = this;
  }

  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}

  tick(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
}

const stubCanvasWidth = (width: number) => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(    () => ({
      width,
      height: 800,
      top: 0,
      left: 0,
      right: width,
      bottom: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect,
  );
};

function Harness({ onMonitor, onHistory }: { onMonitor: () => void; onHistory: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const layout = useConsolePanelLayout(ref, { monitor: onMonitor, history: onHistory });
  return (
    <div ref={ref} data-testid="console" data-layout={layout}>
      {layout}
    </div>
  );
}

const mountLayout = () => {
  const onMonitor = vi.fn();
  const onHistory = vi.fn();
  const view = render(<Harness onMonitor={onMonitor} onHistory={onHistory} />);
  const layout = (): string | null =>
    view.getByTestId('console').getAttribute('data-layout') as SuperAgentConsoleLayout | null;
  const resize = (width: number) => {
    stubCanvasWidth(width);
    act(() => FakeResizeObserver.current?.tick());
  };
  return { ...view, onMonitor, onHistory, layout, resize };
};

beforeEach(() => {
  FakeResizeObserver.current = null;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useConsolePanelLayout', () => {
  it('keeps both panels side by side on a wide canvas', () => {
    stubCanvasWidth(CONSOLE_DRAWER_MAX_WIDTH);
    const { layout, onMonitor, onHistory } = mountLayout();

    expect(layout()).toBe('wide');
    expect(onMonitor).not.toHaveBeenCalled();
    expect(onHistory).not.toHaveBeenCalled();
  });

  it('collapses the right panel once when it would squeeze the transcript', () => {
    stubCanvasWidth(CONSOLE_DRAWER_MAX_WIDTH);
    const { layout, onMonitor, onHistory, resize } = mountLayout();
    expect(layout()).toBe('wide');

    resize(CONSOLE_DRAWER_MAX_WIDTH - 1);
    expect(layout()).toBe('drawer');
    expect(onMonitor).toHaveBeenCalledTimes(1);
    expect(onHistory).not.toHaveBeenCalled();

    // The operator may reopen the panel: a later resize must not close it again.
    resize(CONSOLE_DRAWER_MAX_WIDTH - 40);
    expect(onMonitor).toHaveBeenCalledTimes(1);
  });

  it('collapses both panels once the canvas is narrow', () => {
    stubCanvasWidth(CONSOLE_NARROW_MAX_WIDTH);
    const { layout, onMonitor, onHistory, resize } = mountLayout();

    resize(CONSOLE_NARROW_MAX_WIDTH - 1);
    expect(layout()).toBe('narrow');
    expect(onMonitor).toHaveBeenCalledTimes(1);
    expect(onHistory).toHaveBeenCalledTimes(1);
  });

  it('re-arms the collapse after the canvas returns to wide', () => {
    stubCanvasWidth(CONSOLE_DRAWER_MAX_WIDTH - 1);
    const { onMonitor, resize } = mountLayout();
    expect(onMonitor).toHaveBeenCalledTimes(1);

    resize(CONSOLE_DRAWER_MAX_WIDTH + 100);
    resize(CONSOLE_DRAWER_MAX_WIDTH - 1);
    expect(onMonitor).toHaveBeenCalledTimes(2);
  });

  it('stays side by side while the canvas has no measurable width', () => {
    stubCanvasWidth(0);
    const { layout, onMonitor, onHistory, resize } = mountLayout();
    expect(layout()).toBe('wide');

    // jsdom and first-paint hosts report 0; the measured width stays 0, so the
    // layout must not collapse panels the user has not seen squeezed yet.
    resize(0);
    expect(layout()).toBe('wide');
    expect(onMonitor).not.toHaveBeenCalled();
    expect(onHistory).not.toHaveBeenCalled();
  });
});
