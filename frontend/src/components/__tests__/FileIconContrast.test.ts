import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { THEMES } from '../../hooks/useThemeAndFonts';

/**
 * Explorer rows render the file *name* in the type color, so every token is body
 * text and owes WCAG AA 4.5:1 - the 3:1 graphical-object allowance is not enough.
 * The background is the sidebar plus the 7-8% hover overlay the tree applies,
 * sampled over every theme preset; `calm-light`, `warm-sepia` and `light` hover
 * are the darkest surfaces in the product.
 */
const TEXT_MIN_CONTRAST = 4.5;

const css = readFileSync(resolve(process.cwd(), 'src/styles/file-icons.css'), 'utf8');
const blocks = css.split(/\}\s*/).filter(part => part.includes('--file-icon-'));

type Palette = Record<string, string>;

const parsePalette = (block: string): Palette =>
  Object.fromEntries(
    [...block.matchAll(/--file-icon-([a-z]+):\s*(#[0-9a-fA-F]{6})/g)].map(match => [match[1], match[2]])
  );

const darkPalette = parsePalette(blocks[0] ?? '');
const lightPalette = parsePalette(blocks[1] ?? '');

const toRgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16)
];

const relativeLuminance = ([r, g, b]: [number, number, number]) => {
  const linear = [r, g, b].map(channel => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
};

const contrast = (a: [number, number, number], b: [number, number, number]) => {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** Hover overlay the tree paints over the sidebar: black on light, white on dark. */
const blend = (
  base: [number, number, number],
  overlay: [number, number, number],
  alpha: number
): [number, number, number] => [
  base[0] * (1 - alpha) + overlay[0] * alpha,
  base[1] * (1 - alpha) + overlay[1] * alpha,
  base[2] * (1 - alpha) + overlay[2] * alpha
];

interface Surface {
  theme: string;
  kind: 'dark' | 'light';
  background: [number, number, number];
}

const surfaces: Surface[] = [];
for (const [theme, preset] of Object.entries(THEMES as Record<string, { bgMain: string; bgSidebar: string }>)) {
  const main = toRgb(preset.bgMain);
  const sidebar = toRgb(preset.bgSidebar);
  const kind = relativeLuminance(main) >= 0.5 ? 'light' : 'dark';
  const overlay: [number, number, number] = kind === 'light' ? [0, 0, 0] : [255, 255, 255];
  const alpha = kind === 'light' ? 0.07 : 0.08;
  // A selected row is excluded on purpose: it paints a 12% accent tint and drops
  // the type color in favour of the selection accent (see FileTreeNode).
  surfaces.push(
    { theme, kind, background: sidebar },
    { theme, kind, background: blend(sidebar, overlay, alpha) }
  );
}

describe('file icon palette contrast', () => {
  it('declares the same tokens for dark and light canvases', () => {
    expect(Object.keys(darkPalette).sort()).toEqual(Object.keys(lightPalette).sort());
    expect(Object.keys(darkPalette).length).toBeGreaterThanOrEqual(18);
  });

  it('keeps every type color readable as body text on every theme surface', () => {
    const violations: string[] = [];

    for (const surface of surfaces) {
      const palette = surface.kind === 'light' ? lightPalette : darkPalette;
      for (const [token, color] of Object.entries(palette)) {
        const ratio = contrast(toRgb(color), surface.background);
        if (ratio < TEXT_MIN_CONTRAST) {
          violations.push(
            `--file-icon-${token} (${color}) is ${ratio.toFixed(2)}:1 on ${surface.theme}; ` +
              `file names need ${TEXT_MIN_CONTRAST}:1`
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
