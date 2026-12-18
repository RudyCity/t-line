import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getFileVisual } from '../fileExplorer/fileVisuals';

// Vitest runs from the frontend package root; the palette is the stylesheet that
// the app imports, so the mapping and the tokens cannot drift apart silently.
const css = readFileSync(resolve(process.cwd(), 'src/styles/file-icons.css'), 'utf8');

/** Names that together cover every icon family the explorer can render. */
const SAMPLE_NAMES = [
  'App.tsx',
  'script.js',
  'data.json',
  'page.html',
  'theme.css',
  'README.md',
  'vite.config.ts',
  'deploy.sh',
  'worker.py',
  'main.rs',
  'query.sql',
  'logo.png',
  'Inter.woff2',
  'clip.mp4',
  'voice.mp3',
  'bundle.zip',
  'report.pdf',
  'Dockerfile',
  'package-lock.json',
  'mystery.qqq'
];

function declaredTokenCounts(): Map<string, number> {
  const counts = new Map<string, number>();
  for (const match of css.matchAll(/--file-icon-[a-z]+/g)) {
    counts.set(match[0], (counts.get(match[0]) ?? 0) + 1);
  }
  return counts;
}

describe('file type visuals', () => {
  it('assigns a distinct color token to each common language family', () => {
    const colors = ['App.ts', 'app.js', 'README.md', 'theme.css', 'index.html', 'data.json', 'run.py', 'boot.sh', 'logo.png']
      .map(name => getFileVisual(name).color);

    expect(new Set(colors).size).toBe(colors.length);
  });

  it('keeps sibling extensions of the same language on one token', () => {
    expect(getFileVisual('App.tsx').color).toBe(getFileVisual('App.ts').color);
    expect(getFileVisual('styles.scss').color).toBe(getFileVisual('styles.css').color);
  });

  it('resolves well-known filenames that extensions would mislead on', () => {
    expect(getFileVisual('package.json').family).toBe('lock');
    expect(getFileVisual('pnpm-lock.yaml').family).toBe('lock');
    expect(getFileVisual('Dockerfile').family).toBe('deploy');
    expect(getFileVisual('docker-compose.yml').family).toBe('deploy');
    expect(getFileVisual('.gitignore').family).toBe('config');
    expect(getFileVisual('tsconfig.json').family).toBe('config');
    expect(getFileVisual('vite.config.ts').family).toBe('config');
    expect(getFileVisual('.eslintrc.json').family).toBe('config');
    expect(getFileVisual('Makefile').family).toBe('shell');
  });

  it('falls back to the neutral default for unknown and extensionless names', () => {
    expect(getFileVisual('archive.qqq').family).toBe('default');
    expect(getFileVisual('NOTICE').family).toBe('default');
  });

  it('emits only declared theme tokens, and both canvas kinds define them', () => {
    const tokenCounts = declaredTokenCounts();

    for (const name of SAMPLE_NAMES) {
      const { color } = getFileVisual(name);
      expect(color, `${name} must resolve to a token, not a raw color`).toMatch(/^var\(--file-icon-[a-z]+\)$/);

      const token = color.slice(4, -1);
      // Once for the dark canvases, once for the .theme-light override.
      expect(tokenCounts.get(token) ?? 0, `${token} must be declared in dark and light blocks`).toBeGreaterThanOrEqual(2);
    }
  });
});
