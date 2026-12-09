import { describe, expect, it } from 'vitest';
import { editedFilesTotals, extractEditedFiles, isEditToolName } from '../superAgent/editedFiles';
import type { ConsoleMessage } from '../SuperAgentMessageItem';

const tool = (toolName: string, args: any, text = ''): ConsoleMessage => ({ role: 'tool', toolName, args, text });

describe('isEditToolName', () => {
  it('accepts mutating tools including MCP-prefixed names', () => {
    expect(isEditToolName('write_file')).toBe(true);
    expect(isEditToolName('str_replace_editor')).toBe(true);
    expect(isEditToolName('mcp__fs__apply_patch')).toBe(true);
  });

  it('rejects read-only and inspection tools', () => {
    expect(isEditToolName('read_file')).toBe(false);
    expect(isEditToolName('view')).toBe(false);
    expect(isEditToolName('grep')).toBe(false);
    expect(isEditToolName('list_dir')).toBe(false);
    expect(isEditToolName(undefined)).toBe(false);
  });
});

describe('extractEditedFiles', () => {
  it('counts written content as additions', () => {
    const files = extractEditedFiles([
      tool('write_file', { path: 'src/a.ts', content: 'line one\nline two\n' }),
    ]);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({
      path: 'src/a.ts',
      name: 'a.ts',
      dir: 'src',
      additions: 2,
      deletions: null,
    });
  });

  it('reads +/- churn from a unified diff', () => {
    const patch = [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,2 +1,3 @@',
      '-old line',
      '+new line',
      '+another line',
      ' context',
    ].join('\n');
    const files = extractEditedFiles([tool('apply_patch', { filePath: 'src/a.ts', patchContent: patch })]);
    expect(files[0].additions).toBe(2);
    expect(files[0].deletions).toBe(1);
  });

  it('collapses repeated edits of the same file into one row', () => {
    const files = extractEditedFiles([
      tool('edit_file', { TargetFile: 'D:/ws/src/a.ts', content: 'one\ntwo' }),
      tool('write_file', { path: 'D:/ws/src/a.ts', content: 'one\ntwo\nthree' }),
    ]);
    expect(files).toHaveLength(1);
    expect(files[0].additions).toBe(5);
    expect(files[0].toolNames).toEqual(['edit_file', 'write_file']);
  });

  it('ignores read-only tools and calls without a target path', () => {
    const files = extractEditedFiles([
      tool('read_file', { path: 'src/a.ts' }),
      tool('write_file', { content: 'no path here' }),
      { role: 'assistant', text: 'done' },
    ]);
    expect(files).toEqual([]);
  });

  it('sums known churn for the card header', () => {
    const totals = editedFilesTotals([
      { path: 'a', name: 'a', dir: '', additions: 4, deletions: 1, toolNames: ['write_file'] },
      { path: 'b', name: 'b', dir: '', additions: null, deletions: null, toolNames: ['edit_file'] },
    ]);
    expect(totals).toEqual({ additions: 4, deletions: 1, hasKnownChurn: true });
  });
});
