// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TerminalContextMenu } from '../TerminalSubComponents';
import { TabContextMenu } from '../TabUiComponents';

const terminalProps = {
  x: 40,
  y: 60,
  hasSelection: true,
  onCopy: vi.fn(),
  onPaste: vi.fn(),
  onSelectAll: vi.fn(),
  onClear: vi.fn(),
  onSearch: vi.fn(),
  onClose: vi.fn(),
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('TerminalContextMenu on the shared primitive', () => {
  it('renders the terminal actions with their shortcuts', () => {
    render(<TerminalContextMenu {...terminalProps} />);

    expect(screen.getByRole('menu', { name: 'Terminal actions' })).toBeDefined();
    expect(screen.getByText('Ctrl+C')).toBeDefined();
    expect(screen.getByText('Find…')).toBeDefined();
    expect(screen.getAllByRole('separator')).toHaveLength(2);
  });

  it('disables Copy without a selection and runs Paste', () => {
    render(<TerminalContextMenu {...terminalProps} hasSelection={false} />);

    expect(screen.getByRole('menuitem', { name: /Copy/ })).toBeDisabled();

    fireEvent.click(screen.getByRole('menuitem', { name: /Paste/ }));
    expect(terminalProps.onPaste).toHaveBeenCalledTimes(1);
    expect(terminalProps.onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape', () => {
    render(<TerminalContextMenu {...terminalProps} />);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(terminalProps.onClose).toHaveBeenCalledTimes(1);
  });
});

describe('TabContextMenu on the shared primitive', () => {
  const tabs = [
    { id: 'tab-1', name: 'pnpm dev', type: 'terminal' },
    { id: 'tab-2', name: 'readme.md', type: 'file' },
  ];

  const renderTabs = (overrides: Partial<ComponentProps<typeof TabContextMenu>> = {}) => {
    const props: ComponentProps<typeof TabContextMenu> = {
      tabContextMenu: { x: 12, y: 34, tabId: 'tab-2' },
      tabs,
      filteredTabs: tabs,
      moveTab: vi.fn(),
      closeTerminal: vi.fn(),
      handleCloseOtherTabs: vi.fn(),
      handleCloseAllTabs: vi.fn(),
      setActiveTabId: vi.fn(),
      splitFocusedTerminal: vi.fn(),
      ...overrides,
    };
    render(<TabContextMenu {...props} />);
    return props;
  };

  it('names the target tab and closes it from the menu', () => {
    const props = renderTabs();

    expect(screen.getByRole('menu', { name: 'Tab actions' })).toBeDefined();
    expect(screen.getByText('readme.md')).toBeDefined();

    fireEvent.click(screen.getByRole('menuitem', { name: 'Close Tab' }));
    expect(props.closeTerminal).toHaveBeenCalledWith('tab-2');
    expect(props.handleCloseAllTabs).not.toHaveBeenCalled();
  });

  it('moves a middle tab in both directions', () => {
    const props = renderTabs({
      filteredTabs: [...tabs, { id: 'tab-3', name: 'notes.md', type: 'file' }],
    });

    expect(screen.getByRole('menuitem', { name: 'Move Tab Right' })).toBeDefined();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move Tab Left' }));

    expect(props.moveTab).toHaveBeenCalledWith('tab-2', 'left');
  });

  it('offers terminal-only actions for a terminal tab', () => {
    renderTabs({ tabContextMenu: { x: 12, y: 34, tabId: 'tab-1' } });

    expect(screen.getByRole('menuitem', { name: 'Split Pane Vertically' })).toBeDefined();
    expect(screen.getByRole('menuitem', { name: 'Save as Shortcut…' })).toBeDefined();
  });

  it('omits terminal-only actions for a file tab', () => {
    renderTabs();

    expect(screen.queryByRole('menuitem', { name: /Split Pane/ })).toBeNull();
  });
});
