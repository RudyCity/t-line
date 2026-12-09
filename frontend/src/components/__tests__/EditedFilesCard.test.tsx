import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { EditedFilesCard } from '../superAgent/EditedFilesCard';
import type { EditedFile } from '../superAgent/editedFiles';

afterEach(cleanup);

const file = (path: string, additions: number | null = 3, deletions: number | null = 1): EditedFile => {
  const segments = path.split('/');
  return {
    path,
    name: segments[segments.length - 1],
    dir: segments.slice(0, -1).join('/'),
    additions,
    deletions,
    toolNames: ['write_file'],
  };
};

describe('EditedFilesCard', () => {
  it('renders nothing without edits', () => {
    const { container } = render(<EditedFilesCard files={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('expands short turns and opens a diff per row', () => {
    const onOpenDiff = vi.fn();
    render(<EditedFilesCard files={[file('src/a.ts'), file('src/b.ts')]} onOpenDiff={onOpenDiff} />);

    expect(screen.getByText('Edited 2 files')).toBeTruthy();
    expect(screen.getByText('+6')).toBeTruthy();
    expect(screen.getByText('−2')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Open diff for src\/b\.ts/ }));
    expect(onOpenDiff).toHaveBeenCalledWith('src/b.ts');
  });

  it('collapses long turns by default and toggles from the header', () => {
    const files = ['a', 'b', 'c', 'd'].map(name => file(`src/${name}.ts`));
    render(<EditedFilesCard files={files} />);

    const header = screen.getByRole('button', { name: 'Expand edited files' });
    expect(header.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('a.ts')).toBeNull();

    fireEvent.click(header);
    expect(screen.getByRole('button', { name: 'Collapse edited files' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('d.ts')).toBeTruthy();
  });
});
