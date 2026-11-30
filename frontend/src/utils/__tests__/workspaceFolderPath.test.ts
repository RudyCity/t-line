import { describe, expect, it } from 'vitest';
import {
  joinFolderPath,
  lastFolderSegment,
  parentFolderPath,
  validateFolderName,
  validateFolderRelativePath
} from '../workspaceFolderPath';

const WINDOWS_RESERVED_CHARS = ['\\', '/', ':', '*', '?', '"', '<', '>', '|'];

describe('validateFolderName', () => {
  it('accepts a plain folder name', () => {
    expect(validateFolderName('my-app')).toEqual({ valid: true });
  });

  it('trims leading and trailing whitespace before checking the name', () => {
    expect(validateFolderName('   my-app   ')).toEqual({ valid: true });
    expect(validateFolderName('my-app ')).toEqual({ valid: true });
  });

  it('rejects an empty or whitespace-only name', () => {
    expect(validateFolderName('')).toEqual({ valid: false, error: 'Enter a folder name.' });
    expect(validateFolderName('   ')).toEqual({ valid: false, error: 'Enter a folder name.' });
    expect(validateFolderName('\t\n')).toEqual({ valid: false, error: 'Enter a folder name.' });
  });

  it('rejects the current and parent directory aliases', () => {
    expect(validateFolderName('.')).toEqual({ valid: false, error: 'Folder name cannot be "." or "..".' });
    expect(validateFolderName('..')).toEqual({ valid: false, error: 'Folder name cannot be "." or "..".' });
  });

  it('rejects every Windows reserved character and names it in the error', () => {
    for (const char of WINDOWS_RESERVED_CHARS) {
      const result = validateFolderName(`bad${char}name`);
      expect(result.valid, `expected "${char}" to be rejected`).toBe(false);
      expect(result.error).toContain(`"${char}"`);
      expect(result.error).toContain('Reserved characters: / \\ : * ? " < > |.');
    }
  });

  it('lists each distinct reserved character once', () => {
    const result = validateFolderName('a/b:c');
    expect(result.valid).toBe(false);
    expect(result.error).toBe('Folder name cannot contain "/", ":". Reserved characters: / \\ : * ? " < > |.');
  });

  it('rejects control characters', () => {
    expect(validateFolderName('bad\u0000name')).toEqual({
      valid: false,
      error: 'Folder name cannot contain control characters.'
    });
    expect(validateFolderName('bad\u007fname')).toEqual({
      valid: false,
      error: 'Folder name cannot contain control characters.'
    });
  });

  it('rejects a name that ends with a dot', () => {
    expect(validateFolderName('my-app.')).toEqual({
      valid: false,
      error: 'Folder name cannot end with a dot.'
    });
  });

  it('rejects Windows reserved device names with or without an extension', () => {
    for (const reserved of ['CON', 'con', 'NUL', 'AUX', 'PRN', 'COM1', 'LPT9', 'con.txt']) {
      const result = validateFolderName(reserved);
      expect(result.valid, `expected "${reserved}" to be rejected`).toBe(false);
      expect(result.error).toBe(`"${reserved}" is a reserved Windows folder name.`);
    }
    expect(validateFolderName('CONSOLE')).toEqual({ valid: true });
    expect(validateFolderName('COMP1')).toEqual({ valid: true });
    expect(validateFolderName('COM10')).toEqual({ valid: true });
  });

  it('accepts 120 characters and rejects 121', () => {
    expect(validateFolderName('a'.repeat(120))).toEqual({ valid: true });
    expect(validateFolderName('a'.repeat(121))).toEqual({
      valid: false,
      error: 'Folder name is too long (120 characters maximum).'
    });
  });

  it('accepts dots and spaces inside the name', () => {
    expect(validateFolderName('my.app v2')).toEqual({ valid: true });
  });
});

describe('validateFolderRelativePath', () => {
  it('accepts a nested path written with either separator', () => {
    expect(validateFolderRelativePath('clients/my-app')).toEqual({
      valid: true,
      segments: ['clients', 'my-app']
    });
    expect(validateFolderRelativePath('clients\\my-app')).toEqual({
      valid: true,
      segments: ['clients', 'my-app']
    });
  });

  it('trims the whole path and every segment', () => {
    expect(validateFolderRelativePath('  clients / my-app  ')).toEqual({
      valid: true,
      segments: ['clients', 'my-app']
    });
  });

  it('rejects an empty or whitespace-only path', () => {
    for (const raw of ['', '   ', '\t\n']) {
      expect(validateFolderRelativePath(raw), `expected ${JSON.stringify(raw)} to be rejected`).toEqual({
        valid: false,
        error: 'Enter a folder name.',
        segments: []
      });
    }
  });

  it('rejects empty path segments', () => {
    for (const raw of ['a//b', '/a', 'a/', '\\a', 'a\\']) {
      expect(validateFolderRelativePath(raw), `expected ${JSON.stringify(raw)} to be rejected`).toEqual({
        valid: false,
        error: 'Folder path cannot contain an empty segment.',
        segments: []
      });
    }
  });

  it('returns the exact single-segment error of the first failing segment', () => {
    const invalidCharacter = validateFolderRelativePath('clients/bad:name');
    expect(invalidCharacter.valid).toBe(false);
    expect(invalidCharacter.error).toBe(validateFolderName('bad:name').error);
    expect(invalidCharacter.segments).toEqual([]);

    const reservedName = validateFolderRelativePath('CON/clients');
    expect(reservedName.valid).toBe(false);
    expect(reservedName.error).toBe(validateFolderName('CON').error);
    expect(reservedName.segments).toEqual([]);
  });
});

describe('joinFolderPath', () => {
  it('joins a Windows parent with a backslash', () => {
    expect(joinFolderPath('D:\\projects', 'x')).toBe('D:\\projects\\x');
  });

  it('keeps a Windows drive root absolute', () => {
    expect(joinFolderPath('C:\\', 'x')).toBe('C:\\x');
    expect(joinFolderPath('D:', 'x')).toBe('D:\\x');
  });

  it('joins a POSIX parent with a slash', () => {
    expect(joinFolderPath('/home/u', 'x')).toBe('/home/u/x');
  });

  it('never doubles an existing trailing separator', () => {
    expect(joinFolderPath('D:\\projects\\', 'x')).toBe('D:\\projects\\x');
    expect(joinFolderPath('/home/u/', 'x')).toBe('/home/u/x');
  });

  it('trims both arguments before joining', () => {
    expect(joinFolderPath('  D:\\projects  ', '  x  ')).toBe('D:\\projects\\x');
  });

  it('falls back to the folder name when the parent is empty', () => {
    expect(joinFolderPath('', 'x')).toBe('x');
    expect(joinFolderPath('   ', 'x')).toBe('x');
  });

  it('falls back to the parent when the folder name is empty', () => {
    expect(joinFolderPath('D:\\projects', '')).toBe('D:\\projects');
    expect(joinFolderPath('D:\\projects', '   ')).toBe('D:\\projects');
  });

  it('follows the separator style of the parent path', () => {
    expect(joinFolderPath('D:/projects', 'x')).toBe('D:/projects/x');
  });

  it('normalizes a nested name to the Windows parent separator', () => {
    expect(joinFolderPath('D:\\projects', 'a/b')).toBe('D:\\projects\\a\\b');
    expect(joinFolderPath('D:\\projects', 'a\\b')).toBe('D:\\projects\\a\\b');
    expect(joinFolderPath('D:\\projects\\', 'a/b')).toBe('D:\\projects\\a\\b');
    expect(joinFolderPath('D:', 'a/b')).toBe('D:\\a\\b');
  });

  it('normalizes a nested name to the POSIX parent separator', () => {
    expect(joinFolderPath('/home/u', 'a\\b')).toBe('/home/u/a/b');
    expect(joinFolderPath('/home/u', 'a/b')).toBe('/home/u/a/b');
    expect(joinFolderPath('/home/u/', 'a\\b')).toBe('/home/u/a/b');
  });
});

describe('parentFolderPath and lastFolderSegment', () => {
  it('splits a Windows path into parent and last segment', () => {
    expect(parentFolderPath('D:\\projects\\my-app')).toBe('D:\\projects');
    expect(lastFolderSegment('D:\\projects\\my-app')).toBe('my-app');
  });

  it('treats a Windows drive root as its own parent with no segment', () => {
    expect(parentFolderPath('C:\\')).toBe('C:\\');
    expect(lastFolderSegment('C:\\')).toBe('');
    expect(parentFolderPath('D:')).toBe('D:\\');
    expect(lastFolderSegment('D:')).toBe('');
  });

  it('splits a POSIX path into parent and last segment', () => {
    expect(parentFolderPath('/home/u/app')).toBe('/home/u');
    expect(lastFolderSegment('/home/u/app')).toBe('app');
  });

  it('splits an ssh URL path into parent and last segment', () => {
    expect(parentFolderPath('ssh://user@host:2222/srv/app')).toBe('ssh://user@host:2222/srv');
    expect(lastFolderSegment('ssh://user@host:2222/srv/app')).toBe('app');
  });

  it('has no parent and keeps the whole name for a bare folder name', () => {
    expect(parentFolderPath('my-app')).toBe('');
    expect(lastFolderSegment('my-app')).toBe('my-app');
  });

  it('ignores trailing separators and keeps a POSIX root as its own parent', () => {
    expect(parentFolderPath('D:\\projects\\my-app\\')).toBe('D:\\projects');
    expect(lastFolderSegment('D:\\projects\\my-app\\')).toBe('my-app');
    expect(parentFolderPath('/')).toBe('/');
    expect(lastFolderSegment('/')).toBe('');
  });
});
