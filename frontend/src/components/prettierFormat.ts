/**
 * Language-aware formatting rules for the file viewer.
 *
 * Kept free of Monaco imports so the rules can be unit-tested without booting
 * the editor; `documentFormat.ts` adds Monaco's Format Document contribution
 * and re-exports this module for the UI.
 */
import type { Plugin } from 'prettier';

export type FormatPlan =
  | { kind: 'monaco' }
  | { kind: 'prettier'; parser: string }
  | { kind: 'none' };

/**
 * Language ids whose formatting provider is already bundled: `monacoSetup.ts`
 * imports the JSON, TypeScript, CSS and HTML language contributions, which
 * register document-formatting providers running inside their workers.
 */
const MONACO_FORMATTABLE = new Set([
  'json',
  'javascript',
  'typescript',
  'html',
  'css',
  'scss',
  'less',
  'handlebars',
  'razor',
]);

/** Parsers for text formats Monaco has no provider for. */
const PRETTIER_PARSERS: Record<string, string> = {
  markdown: 'markdown',
  mdx: 'mdx',
  yaml: 'yaml',
};

/** Which Prettier plugin carries each parser. */
const PRETTIER_PLUGIN_BY_PARSER: Record<string, 'markdown' | 'yaml'> = {
  markdown: 'markdown',
  mdx: 'markdown',
  yaml: 'yaml',
};

/** How a Monaco language id should be formatted, if at all. */
export function resolveFormatPlan(languageId: string): FormatPlan {
  if (MONACO_FORMATTABLE.has(languageId)) return { kind: 'monaco' };
  const parser = PRETTIER_PARSERS[languageId];
  if (parser) return { kind: 'prettier', parser };
  return { kind: 'none' };
}

export function isFormattable(languageId: string): boolean {
  return resolveFormatPlan(languageId).kind !== 'none';
}

type PrettierModule = typeof import('prettier/standalone');

let prettierModule: Promise<PrettierModule> | null = null;
const prettierPlugins = new Map<string, Promise<Plugin>>();

function loadPrettier(): Promise<PrettierModule> {
  // Prettier is ~200 kB and only ever runs on an explicit user action, so it
  // must stay a dynamic import: the file viewer must open without it.
  prettierModule ??= import('prettier/standalone');
  return prettierModule;
}

function loadPrettierPlugin(name: 'markdown' | 'yaml'): Promise<Plugin> {
  let plugin = prettierPlugins.get(name);
  if (!plugin) {
    plugin = name === 'yaml'
      ? import('prettier/plugins/yaml').then(module => module as Plugin)
      : import('prettier/plugins/markdown').then(module => module as Plugin);
    prettierPlugins.set(name, plugin);
  }
  return plugin;
}

/**
 * Format text with Prettier. Rejects on invalid input (broken YAML, malformed
 * Markdown constructs) with Prettier's own `SyntaxError`, whose message already
 * names the offending line.
 */
export async function formatTextWithPrettier(text: string, parser: string): Promise<string> {
  const pluginName = PRETTIER_PLUGIN_BY_PARSER[parser];
  if (!pluginName) throw new Error(`No Prettier parser for "${parser}"`);

  const [prettier, plugin] = await Promise.all([loadPrettier(), loadPrettierPlugin(pluginName)]);

  return prettier.format(text, {
    parser,
    plugins: [plugin],
    tabWidth: 2,
    // Formatting code fences would pull in the babel/typescript/postcss parsers
    // (~2 MB); leaving embedded code untouched keeps this path lightweight.
    embeddedLanguageFormatting: 'off',
  });
}
