// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ContextMenu, type ContextMenuItem } from '../ContextMenu';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const buildItems = (onSelect = vi.fn()): ContextMenuItem[] => [
  { id: 'copy', label: 'Copy message', shortcut: 'Ctrl+C', onSelect },
  { id: 'quote', label: 'Quote in composer', onSelect: vi.fn() },
  { id: 'delete', label: 'Delete', danger: true, dividerBefore: true, onSelect: vi.fn() },
];

describe('ContextMenu', () => {
  it('renders through a portal with a title, shortcuts and separators', () => {
    render(<ContextMenu x={40} y={60} title="Assistant" items={buildItems()} onClose={vi.fn()} />);

    const menu = screen.getByRole('menu', { name: 'Assistant' });
    expect(menu.parentElement).toBe(document.body);
    expect(screen.getByText('Assistant')).toBeDefined();
    expect(screen.getByText('Ctrl+C')).toBeDefined();
    expect(screen.getAllByRole('separator')).toHaveLength(1);
    expect(menu.getAttribute('style')).toContain('left: 40px');
  });

  it('selects an item and closes the menu', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<ContextMenu x={10} y={10} items={buildItems(onSelect)} onClose={onClose} />);

    fireEvent.click(screen.getByRole('menuitem', { name: /Copy message/ }));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps disabled items inert', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    const items: ContextMenuItem[] = [
      { id: 'disabled', label: 'Unavailable', disabled: true, onSelect },
    ];
    render(<ContextMenu x={10} y={10} items={items} onClose={onClose} />);

    const item = screen.getByRole('menuitem', { name: 'Unavailable' });
    expect(item).toBeDisabled();
    fireEvent.click(item);

    expect(onSelect).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes on Escape and on an outside pointer press', () => {
    const onClose = vi.fn();
    render(<ContextMenu x={10} y={10} items={buildItems()} onClose={onClose} />);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.mouseDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('navigates with the keyboard and activates on Enter', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<ContextMenu x={10} y={10} items={buildItems(onSelect)} onClose={onClose} />);

    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyDown(window, { key: 'Enter' });

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('starts on the first enabled action when opened from the keyboard', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    const items: ContextMenuItem[] = [
      { id: 'disabled-first', label: 'Unavailable', disabled: true, onSelect: vi.fn() },
      ...buildItems(onSelect),
    ];
    render(<ContextMenu x={10} y={10} items={items} initialActiveFirst onClose={onClose} />);

    const menu = screen.getByRole('menu');
    expect(menu.getAttribute('aria-activedescendant')).toContain('copy');

    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('clamps to the viewport when opened near the bottom-right edge', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 320 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 200 });

    render(<ContextMenu x={9999} y={9999} items={buildItems()} onClose={vi.fn()} />);

    const style = screen.getByRole('menu').getAttribute('style') || '';
    const left = Number(/left:\s*(\d+)px/.exec(style)?.[1] ?? Number.NaN);
    const top = Number(/top:\s*(\d+)px/.exec(style)?.[1] ?? Number.NaN);
    expect(left).toBeLessThanOrEqual(312);
    expect(top).toBeLessThanOrEqual(192);
  });
});
