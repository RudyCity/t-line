import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Guards the desktop compositing budget.
 *
 * The window is opaque: `body` paints `--bg-main` across the whole viewport and
 * no shell container is rounded, so an alpha-composited window produced no
 * visible pixels while routing every frame through the WebView2 transparency
 * path. For the same reason a `backdrop-filter` behind a surface that paints an
 * opaque background can never be seen, yet still costs a backdrop readback and
 * a gaussian pass on every frame it is on screen.
 *
 * Keep both without a measured reason. See styles/components.css.
 */
const FRONTEND = process.cwd();
const REPO = resolve(FRONTEND, '..');

const readFrontend = (relativePath: string) => readFileSync(resolve(FRONTEND, relativePath), 'utf8');

/** Returns the declaration block for a top-level rule, or null when the rule
 * moved or was renamed (a silent guard is worse than a failing one). */
function ruleBody(css: string, selector: string): string | null {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, 'm').exec(css);
  return match ? match[1] : null;
}

/** Surfaces whose own background is opaque (`--bg-card` is #12141c, #111827,
 * #ffffff...) or 90% opaque, so nothing behind them is visible anyway. */
const OPAQUE_CHROME_RULES = [
  '.glass-panel',
  '.sa-card-base',
  '.terminal-status-bar',
  '.folder-explorer',
];

describe('compositing budget', () => {
  it('keeps the desktop window opaque', () => {
    const config = JSON.parse(
      readFileSync(resolve(REPO, 'desktop-tauri/src-tauri/tauri.conf.json'), 'utf8'),
    ) as { app: { windows: Array<{ label: string; transparent?: boolean; backgroundColor?: string }> } };

    const main = config.app.windows.find((window) => window.label === 'main');
    expect(main).toBeDefined();
    expect(main?.transparent).toBe(false);
    // Without a paint colour the opaque window flashes the WebView2 default
    // background before the first React paint.
    expect(main?.backgroundColor).toBeTruthy();
  });

  it('does not blur behind surfaces that paint an opaque background', () => {
    const css = readFrontend('src/styles/components.css');

    for (const selector of OPAQUE_CHROME_RULES) {
      const body = ruleBody(css, selector);
      expect(body, `${selector} rule is missing from components.css`).not.toBeNull();
      expect(body, `${selector} pays for a blur no pixel can show`).not.toMatch(/backdrop-filter/);
    }
  });

  it('does not block first paint on a third-party font stylesheet', () => {
    const html = readFrontend('index.html');
    const fontStylesheets = (html.match(/<link[^>]+rel="stylesheet"[^>]*>/g) ?? []).filter((link) =>
      link.includes('fonts.googleapis.com'),
    );

    expect(fontStylesheets.length).toBeGreaterThan(0);
    for (const link of fontStylesheets) {
      expect(link, 'a render-blocking font sheet stalls first paint').toContain('media="print"');
      expect(link).toContain("this.media='all'");
    }
  });
});
