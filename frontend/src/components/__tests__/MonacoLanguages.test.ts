import { beforeAll, describe, expect, it } from 'vitest';
import { getLanguageFromPath } from '../../utils/fileType';

// Monaco's clipboard contribution probes this deprecated command while it
// imports, and jsdom does not implement it.
(document as unknown as { queryCommandSupported: () => boolean }).queryCommandSupported = () => false;

// Tokenization asks for forced-colors support; jsdom has no matchMedia.
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false
  })) as unknown as typeof window.matchMedia;
}

// The Monaco bundle is the slowest import in the suite; load it once with a
// budget that survives a parallel full-suite run.
let monaco: typeof import('../monacoSetup').monaco;

beforeAll(async () => {
  ({ monaco } = await import('../monacoSetup'));
}, 120_000);

describe('Monaco language coverage for the file viewer', () => {
  it('registers a tokenizer for every language the viewer can request', () => {
    const registered = new Set(monaco.languages.getLanguages().map((language) => language.id));

    for (const file of [
      'index.html',
      'styles.scss',
      'app.tsx',
      'data.yaml',
      'deploy.sh',
      'main.py',
      'lib.rs',
      'Dockerfile',
      'schema.sql',
      'config.xml',
      'notes.md',
      'settings.ini',
      'Cargo.toml',
      'Cargo.lock',
      'README'
    ]) {
      const languageId = getLanguageFromPath(file);
      expect(registered.has(languageId), `${file} resolves to unregistered "${languageId}"`).toBe(true);
    }
    expect(registered.has('plaintext')).toBe(true);
  });

  it('no longer loads only a bare registry', () => {
    const registered = monaco.languages.getLanguages().map((language) => language.id);

    expect(registered.length).toBeGreaterThan(50);
    expect(registered).toEqual(expect.arrayContaining(['html', 'css', 'javascript', 'typescript', 'python', 'yaml', 'rust']));
  });

  it('resolves file extensions to the ids those contributions register', () => {
    expect(getLanguageFromPath('index.html')).toBe('html');
    expect(getLanguageFromPath('src\\App.tsx')).toBe('typescript');
    expect(getLanguageFromPath('main.cpp')).toBe('c');
    expect(getLanguageFromPath('Dockerfile')).toBe('dockerfile');
    expect(getLanguageFromPath('README')).toBe('markdown');
    expect(getLanguageFromPath('Cargo.lock')).toBe('toml');
    expect(getLanguageFromPath('binary.dll')).toBe('plaintext');
  });

  it('tokenizes TOML manifests instead of falling back to one flat color', () => {
    const [line] = monaco.editor.tokenize('title = "tline" # note', 'toml');
    const tokenTypes = new Set(line.map((token) => token.type));

    expect(tokenTypes.size).toBeGreaterThan(1);
  });
});
