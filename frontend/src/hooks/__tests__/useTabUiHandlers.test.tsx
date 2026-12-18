import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useTabUiHandlers } from '../useTabUiHandlers';
import type { TabData } from '../useTerminals';

const TAB_WIDTH = 100;
const TAB_HEIGHT = 28;
const STRIP_WIDTH = 600;

const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
const originalElementsFromPoint = (document as Document & { elementsFromPoint?: unknown })
  .elementsFromPoint;

function terminalTab(id: string, terminalId: string): TabData {
  return {
    id,
    name: id,
    type: 'terminal',
    layout: { type: 'leaf', terminalId },
    focusedTerminalId: terminalId,
  };
}

function Harness({ initialTabs }: { initialTabs: TabData[] }) {
  const [tabs, setTabs] = useState(initialTabs);
  const [activeTabId, setActiveTabId] = useState(initialTabs[0]?.id ?? '');
  const api = useTabUiHandlers({
    tabs,
    setTabs,
    filteredTabs: tabs,
    activeTabId,
    setActiveTabId,
    terminalInstances: {},
    setTerminalInstances: () => undefined,
    workspaces: [],
    panelWorkspace: null,
    workspaceActiveTab: {},
  });

  return (
    <div className="chrome-tabs-container" data-testid="strip">
      {tabs.map(tab => (
        <div
          key={tab.id}
          className={`tab ${api.draggingTabId === tab.id ? 'dragging' : ''} ${
            api.dragOverTabId === tab.id && api.dragOverSide
              ? `drag-over-${api.dragOverSide}`
              : ''
          }`}
          data-tab-id={tab.id}
          onMouseDown={event => api.handleTabMouseDown(event, tab.id)}
        />
      ))}
    </div>
  );
}

function installLayoutStubs() {
  HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
    const element = this as HTMLElement;
    if (element.classList.contains('tab') && element.parentElement) {
      const tabs = Array.from(element.parentElement.querySelectorAll('.tab'));
      const index = tabs.indexOf(element);
      const left = index * TAB_WIDTH;
      return {
        x: left,
        y: 0,
        left,
        top: 0,
        right: left + TAB_WIDTH,
        bottom: TAB_HEIGHT,
        width: TAB_WIDTH,
        height: TAB_HEIGHT,
        toJSON: () => ({}),
      } as DOMRect;
    }
    return {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: STRIP_WIDTH,
      bottom: TAB_HEIGHT,
      width: STRIP_WIDTH,
      height: TAB_HEIGHT,
      toJSON: () => ({}),
    } as DOMRect;
  };

  (document as Document & { elementsFromPoint: unknown }).elementsFromPoint = (x: number, y: number) => {
    const strip = document.querySelector('.chrome-tabs-container');
    if (!strip) return [];
    const tabs = Array.from(document.querySelectorAll('.tab'));
    const hit = tabs.find(tab => {
      const rect = tab.getBoundingClientRect();
      return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    });
    return hit ? [hit, strip] : [strip];
  };
}

function tabOrder(): string[] {
  return Array.from(document.querySelectorAll('[data-tab-id]')).map(
    element => element.getAttribute('data-tab-id') ?? ''
  );
}

function drag(fromX: number, toX: number) {
  const tabs = document.querySelectorAll('[data-tab-id]');
  const source = tabs[0] as HTMLElement;
  fireEvent.mouseDown(source, { clientX: fromX, clientY: TAB_HEIGHT / 2, button: 0 });
  act(() => {
    document.dispatchEvent(
      new MouseEvent('mousemove', {
        clientX: fromX + 8,
        clientY: TAB_HEIGHT / 2,
        buttons: 1,
        bubbles: true,
      })
    );
    document.dispatchEvent(
      new MouseEvent('mousemove', {
        clientX: toX,
        clientY: TAB_HEIGHT / 2,
        buttons: 1,
        bubbles: true,
      })
    );
    document.dispatchEvent(
      new MouseEvent('mouseup', { clientX: toX, clientY: TAB_HEIGHT / 2, bubbles: true })
    );
  });
}

describe('useTabUiHandlers drag reorder', () => {
  beforeEach(() => {
    installLayoutStubs();
  });

  afterEach(() => {
    HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
    if (originalElementsFromPoint) {
      (document as Document & { elementsFromPoint: unknown }).elementsFromPoint =
        originalElementsFromPoint;
    } else {
      Reflect.deleteProperty(document, 'elementsFromPoint');
    }
    cleanup();
  });

  it('reorders a terminal tab side by side instead of splitting it', () => {
    const { container } = render(
      <Harness
        initialTabs={[
          terminalTab('term-a', 't1'),
          terminalTab('term-b', 't2'),
          terminalTab('term-c', 't3'),
        ]}
      />
    );

    // Drop on the right half of the second tab.
    drag(TAB_WIDTH / 2, TAB_WIDTH * 1.8);

    expect(tabOrder()).toEqual(['term-b', 'term-a', 'term-c']);
    expect(container.querySelectorAll('[data-tab-id]')).toHaveLength(3);
  });

  it('moves a terminal tab before the previous tab when dropped on its left edge', () => {
    render(
      <Harness
        initialTabs={[
          terminalTab('term-a', 't1'),
          terminalTab('term-b', 't2'),
          terminalTab('term-c', 't3'),
        ]}
      />
    );

    // Drag the third tab onto the left edge of the second tab.
    const third = document.querySelectorAll('[data-tab-id]')[2] as HTMLElement;
    fireEvent.mouseDown(third, { clientX: TAB_WIDTH * 2.5, clientY: TAB_HEIGHT / 2, button: 0 });
    act(() => {
      document.dispatchEvent(
        new MouseEvent('mousemove', {
          clientX: TAB_WIDTH * 2.5 + 8,
          clientY: TAB_HEIGHT / 2,
          buttons: 1,
          bubbles: true,
        })
      );
      document.dispatchEvent(
        new MouseEvent('mousemove', {
          clientX: TAB_WIDTH * 1.1,
          clientY: TAB_HEIGHT / 2,
          buttons: 1,
          bubbles: true,
        })
      );
      document.dispatchEvent(
        new MouseEvent('mouseup', { clientX: TAB_WIDTH * 1.1, clientY: TAB_HEIGHT / 2, bubbles: true })
      );
    });

    expect(tabOrder()).toEqual(['term-a', 'term-c', 'term-b']);
    expect(document.querySelectorAll('[data-tab-id]')).toHaveLength(3);
  });

  it('appends the dragged tab when dropped past the last tab in the strip', () => {
    render(
      <Harness
        initialTabs={[
          terminalTab('term-a', 't1'),
          terminalTab('term-b', 't2'),
          terminalTab('term-c', 't3'),
        ]}
      />
    );

    // Empty strip space to the right of the third tab.
    drag(TAB_WIDTH / 2, TAB_WIDTH * 3 + 120);

    expect(tabOrder()).toEqual(['term-b', 'term-c', 'term-a']);
  });

  it('clears a stuck drag when the button is released where no mouseup arrives', () => {
    render(
      <Harness
        initialTabs={[
          terminalTab('term-a', 't1'),
          terminalTab('term-b', 't2'),
          terminalTab('term-c', 't3'),
        ]}
      />
    );

    const source = document.querySelectorAll('[data-tab-id]')[0] as HTMLElement;
    fireEvent.mouseDown(source, { clientX: TAB_WIDTH / 2, clientY: TAB_HEIGHT / 2, button: 0 });
    act(() => {
      document.dispatchEvent(
        new MouseEvent('mousemove', {
          clientX: TAB_WIDTH / 2 + 8,
          clientY: TAB_HEIGHT / 2,
          buttons: 1,
          bubbles: true,
        })
      );
    });
    expect(document.querySelector('.tab.dragging')).not.toBeNull();

    act(() => {
      // The pointer keeps moving with no button held: the release was lost.
      document.dispatchEvent(
        new MouseEvent('mousemove', {
          clientX: TAB_WIDTH * 1.5,
          clientY: TAB_HEIGHT / 2,
          buttons: 0,
          bubbles: true,
        })
      );
    });

    expect(document.querySelector('.tab.dragging')).toBeNull();
    expect(tabOrder()).toEqual(['term-a', 'term-b', 'term-c']);
  });
});
