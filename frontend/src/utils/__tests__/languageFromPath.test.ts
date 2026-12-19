import { describe, expect, it } from 'vitest';
import { getLanguageFromPath } from '../fileType';

describe('language detection for the file viewer', () => {
  it('detects the interpreter of an extensionless script from its shebang', () => {
    expect(getLanguageFromPath('scripts/release', '#!/usr/bin/env python3\nprint("ship")')).toBe('python');
    expect(getLanguageFromPath('bin/run', '#!/usr/bin/env node\nconsole.log(1)')).toBe('javascript');
    expect(getLanguageFromPath('bin/start', '#!/bin/bash\nset -euo pipefail')).toBe('shell');
    expect(getLanguageFromPath('tools/report', '#!/usr/bin/env pwsh\nWrite-Host ok')).toBe('powershell');
    expect(getLanguageFromPath('bin/task', '#!/usr/bin/env ruby')).toBe('ruby');
  });

  it('keeps an explicit extension ahead of a misleading shebang', () => {
    expect(getLanguageFromPath('src/app.js', '#!/usr/bin/env python3')).toBe('javascript');
    expect(getLanguageFromPath('config.yaml', '#!/bin/sh')).toBe('yaml');
  });

  it('falls back to plaintext when neither name nor shebang identifies the file', () => {
    expect(getLanguageFromPath('NOTES', 'just words')).toBe('plaintext');
    expect(getLanguageFromPath('NOTES')).toBe('plaintext');
  });

  it('resolves name shapes that a plain extension lookup would miss', () => {
    expect(getLanguageFromPath('Dockerfile.dev')).toBe('dockerfile');
    expect(getLanguageFromPath('deploy/Dockerfile.prod')).toBe('dockerfile');
    expect(getLanguageFromPath('.env.local')).toBe('ini');
    expect(getLanguageFromPath('.envrc')).toBe('shell');
    expect(getLanguageFromPath('.bashrc')).toBe('shell');
    expect(getLanguageFromPath('.prettierrc')).toBe('json');
    expect(getLanguageFromPath('Makefile.am')).toBe('shell');
  });
});
