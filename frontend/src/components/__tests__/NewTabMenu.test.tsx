import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NewTabMenu } from '../NewTabMenu';

afterEach(cleanup);

function setup(overrides: Partial<React.ComponentProps<typeof NewTabMenu>> = {}) {
  const props = {
    cwd: 'C:\\work',
    defaultShell: 'powershell',
    setDefaultShell: vi.fn(),
    onOpenTerminal: vi.fn(),
    onOpenBrowser: vi.fn(),
    onOpenStudio: vi.fn(),
    onOpenAgent: vi.fn(),
    onOpenGrid: vi.fn(),
    studioLabel: 'SuperAgent Studio',
    ...overrides,
  };
  render(<NewTabMenu {...props} />);
  return props;
}

function openMenu() {
  fireEvent.click(screen.getByRole('button', { name: /new tab/i }));
}

describe('NewTabMenu', () => {
  it('shows Browser, Studio, Terminal, SuperAgent Chat and Terminal Grid choices', () => {
    setup();
    openMenu();
    expect(screen.getByRole('menuitem', { name: /browser/i })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /superagent studio/i })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /^terminal$/i })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /superagent chat/i })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /terminal grid/i })).toBeTruthy();
  });

  it('opens a browser tab from the menu', () => {
    const props = setup();
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /browser/i }));
    expect(props.onOpenBrowser).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menuitem', { name: /browser/i })).toBeNull();
  });

  it('expands the shell picker under Terminal and opens the chosen shell', () => {
    const props = setup();
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /^terminal$/i }));
    fireEvent.click(screen.getByRole('button', { name: /powershell/i }));
    expect(props.onOpenTerminal).toHaveBeenCalledWith('Shell', 'C:\\work', 'powershell', undefined);
    expect(props.setDefaultShell).toHaveBeenCalledWith('powershell');
  });

  it('disables Studio when no workspace is selected', () => {
    setup({ studioDisabled: true });
    openMenu();
    const studio = screen.getByRole('menuitem', { name: /superagent studio/i }) as HTMLButtonElement;
    expect(studio.disabled).toBe(true);
  });

  it('opens SuperAgent Chat and Terminal Grid from the menu', () => {
    const props = setup();
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /superagent chat/i }));
    expect(props.onOpenAgent).toHaveBeenCalledOnce();
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /terminal grid/i }));
    expect(props.onOpenGrid).toHaveBeenCalledOnce();
  });

  it('fires onOpen exactly when the menu opens, never when it closes', () => {
    const onOpen = vi.fn();
    setup({ onOpen });
    openMenu();
    expect(onOpen).toHaveBeenCalledOnce();
    openMenu();
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('notifies sibling dropdowns again after a full open-close-open cycle', () => {
    const onOpen = vi.fn();
    setup({ onOpen });
    openMenu();
    openMenu();
    openMenu();
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
});
