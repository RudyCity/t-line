import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

/** Guards the "all text is selectable" rule (see AGENTS.md "Text Selection
 * Is Always On").
 *
 * Permanent selection blockers are forbidden anywhere in the frontend:
 * the Tailwind `select-none` utility, `user-select: none` declarations
 * (stylesheets and embedded `<style>` blocks), and inline
 * `userSelect: 'none'` styles. The only allowed `user-select: none` is the
 * transient `body.is-resizing` guard in `styles/layout.css` (plus its
 * safety-net mirror in `styles/base.css`), which suppresses selection only
 * while a panel is being dragged/resized and is removed on pointer-up.
 * Transient JS guards (`document.body.style.userSelect = 'none'` during a
 * drag) are likewise allowed because they are always reset. */
const SRC = resolve(process.cwd(), 'src');
const read = (relativePath: string) => readFileSync(resolve(SRC, relativePath), 'utf8');

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.css']);

function collectSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === '__tests__' || entry === 'node_modules') continue;
    const fullPath = join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      files.push(...collectSourceFiles(fullPath));
    } else if (SOURCE_EXTENSIONS.has(entry.slice(entry.lastIndexOf('.')))) {
      files.push(relative(SRC, fullPath).split(sep).join('/'));
    }
  }
  return files;
}

const SELECT_NONE_UTILITY = /(?<![\w-])select-none(?![\w-])/;
const USER_SELECT_NONE = /user-select:\s*none/g;
const INLINE_USER_SELECT_NONE = /userSelect:\s*['"]none['"]/;

/** True for lines inside a block comment or a `//` line comment, so that
 * documenting the rule never trips the guard. */
function isCommentLine(line: string, inBlockComment: boolean): boolean {
  const trimmed = line.trimStart();
  return inBlockComment || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('//');
}

/** Files allowed to carry the transient resize guard. */
const RESIZE_GUARD_FILES = new Set(['styles/layout.css', 'styles/base.css']);

function userSelectNoneOffenders(file: string): string[] {
  const lines = read(file).split('\n');
  const offenders: string[] = [];
  let inBlockComment = false;
  lines.forEach((line, index) => {
    const commentLine = isCommentLine(line, inBlockComment);
    if (line.includes('/*')) inBlockComment = true;
    if (line.includes('*/')) inBlockComment = false;
    if (commentLine) return;
    if (USER_SELECT_NONE.test(line)) {
      offenders.push(`${file}:${index + 1} ${line.trim()}`);
    }
    USER_SELECT_NONE.lastIndex = 0;
  });
  return offenders;
}

describe('text selection guard', () => {
  const sourceFiles = collectSourceFiles(SRC);

  it('finds frontend source files to scan', () => {
    expect(sourceFiles.length).toBeGreaterThan(100);
  });

  it('has no select-none utility anywhere in frontend source', () => {
    const offenders = sourceFiles.flatMap((file) => {
      let inBlockComment = false;
      return read(file)
        .split('\n')
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => {
          const commentLine = isCommentLine(line, inBlockComment);
          if (line.includes('/*')) inBlockComment = true;
          if (line.includes('*/')) inBlockComment = false;
          return !commentLine;
        })
        .filter(({ line }) => SELECT_NONE_UTILITY.test(line))
        .map(({ line, index }) => `${file}:${index + 1} ${line.trim()}`);
    });
    expect(offenders).toEqual([]);
  });

  it('has no inline userSelect none style anywhere in frontend source', () => {
    const offenders = sourceFiles.flatMap((file) =>
      read(file)
        .split('\n')
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => INLINE_USER_SELECT_NONE.test(line))
        .map(({ line, index }) => `${file}:${index + 1} ${line.trim()}`),
    );
    expect(offenders).toEqual([]);
  });

  it('allows user-select none only in the transient resize guard stylesheets', () => {
    const offenders = sourceFiles
      .filter((file) => !RESIZE_GUARD_FILES.has(file))
      .flatMap((file) => userSelectNoneOffenders(file));
    expect(offenders).toEqual([]);
  });

  it('keeps the transient resize guard in layout.css', () => {
    const layoutCss = read('styles/layout.css');
    expect(layoutCss).toContain('body.is-resizing');
    expect(layoutCss).toMatch(/user-select:\s*none\s*!important/);
  });

  it('keeps the global selectable-text safety net in base.css', () => {
    const baseCss = read('styles/base.css');
    expect(baseCss).toMatch(/\*\s*\{[^}]*user-select:\s*text/s);
    expect(baseCss).toContain('body.is-resizing');
  });
});
