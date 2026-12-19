import { describe, expect, it } from 'vitest';
import { formatTextWithPrettier, isFormattable, resolveFormatPlan } from '../prettierFormat';

describe('format plan', () => {
  it('delegates worker-backed languages to Monaco', () => {
    for (const languageId of ['json', 'javascript', 'typescript', 'html', 'css', 'scss', 'less']) {
      expect(resolveFormatPlan(languageId)).toEqual({ kind: 'monaco' });
    }
  });

  it('delegates Markdown and YAML to Prettier', () => {
    expect(resolveFormatPlan('markdown')).toEqual({ kind: 'prettier', parser: 'markdown' });
    expect(resolveFormatPlan('mdx')).toEqual({ kind: 'prettier', parser: 'mdx' });
    expect(resolveFormatPlan('yaml')).toEqual({ kind: 'prettier', parser: 'yaml' });
  });

  it('reports languages without any formatter', () => {
    expect(resolveFormatPlan('plaintext')).toEqual({ kind: 'none' });
    expect(resolveFormatPlan('python')).toEqual({ kind: 'none' });
    expect(isFormattable('json')).toBe(true);
    expect(isFormattable('python')).toBe(false);
  });
});

describe('formatTextWithPrettier', () => {
  it('normalizes Markdown headings, bullets and spacing', async () => {
    await expect(
      formatTextWithPrettier('#   Title\n\n*  item\n\ntext   with   spaces', 'markdown'),
    ).resolves.toBe('# Title\n\n- item\n\ntext with spaces\n');
  });

  it('normalizes YAML scalars and flow sequences', async () => {
    await expect(formatTextWithPrettier('a:   1\nb:   [1,2]\n', 'yaml')).resolves.toBe('a: 1\nb: [1, 2]\n');
  });

  it('surfaces parse errors with the offending position', async () => {
    await expect(formatTextWithPrettier('a: [1', 'yaml')).rejects.toThrow(/1:6/);
  });

  it('refuses a parser it has no plugin for', async () => {
    await expect(formatTextWithPrettier('x', 'toml')).rejects.toThrow(/No Prettier parser/);
  });
});
