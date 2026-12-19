/**
 * File-extension classification for the file viewer. Extracted from
 * FileViewerTab so the viewer component stays focused on rendering and the
 * mapping can be unit-tested without mounting Monaco.
 */
export type FileType = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'office' | 'archive' | 'binary';

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'bmp', 'avif'];
const VIDEO_EXTENSIONS = ['mp4', 'webm', 'ogv', 'mov', 'mkv', 'm4v'];
const AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac'];
/** Converted to PDF by the backend with the office suite installed on the client. */
const OFFICE_EXTENSIONS = [
  'doc', 'docx', 'docm', 'dotx', 'rtf', 'odt',
  'xls', 'xlsx', 'xlsm', 'ods',
  'ppt', 'pptx', 'pptm', 'pps', 'ppsx', 'odp',
];
/** ZIP, TAR and GZIP read natively; RAR and 7Z need WinRAR or 7-Zip on the client. */
const ARCHIVE_EXTENSIONS = ['zip', 'rar', '7z', 'tar', 'gz', 'tgz'];
const BINARY_EXTENSIONS = [
  'exe', 'dll', 'so', 'dylib', 'bin', 'bz2', 'xz', 'zst',
  'woff', 'woff2', 'ttf', 'eot', 'dmg', 'pkg', 'iso', 'class', 'jar', 'db', 'sqlite',
];

export function getFileType(filePath: string): FileType {
  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  if (IMAGE_EXTENSIONS.includes(ext)) return 'image';
  if (VIDEO_EXTENSIONS.includes(ext)) return 'video';
  if (AUDIO_EXTENSIONS.includes(ext)) return 'audio';
  if (ext === 'pdf') return 'pdf';
  if (OFFICE_EXTENSIONS.includes(ext)) return 'office';
  if (ARCHIVE_EXTENSIONS.includes(ext)) return 'archive';
  if (BINARY_EXTENSIONS.includes(ext)) return 'binary';
  return 'text';
}

export function getLanguageFromPath(filePath: string, content?: string): string {
  const base = (filePath.split(/[/\\]/).pop() ?? '').toLowerCase();
  const byName = FILENAME_LANGUAGES[base];
  if (byName) return byName;

  for (const [pattern, language] of FILENAME_LANGUAGE_PATTERNS) {
    if (pattern.test(base)) return language;
  }

  const dot = base.lastIndexOf('.');
  const ext = dot === -1 ? '' : base.slice(dot + 1);
  return EXTENSION_LANGUAGES[ext] ?? languageFromShebang(content) ?? 'plaintext';
}

function languageFromShebang(content?: string): string | null {
  const firstLine = content?.split(/\r?\n/, 2)[0] ?? '';
  if (!firstLine.startsWith('#!')) return null;

  for (const [pattern, language] of SHEBANG_LANGUAGES) {
    if (pattern.test(firstLine)) return language;
  }
  return null;
}

/**
 * Monaco language ids (registered by components/monacoLanguages.ts) per
 * extension. Ids must match the `id` in the matching basic-language
 * contribution; an unknown id silently falls back to plaintext, which is what
 * left HTML and friends monochrome.
 */
const EXTENSION_LANGUAGES: Record<string, string> = {
  // Web
  html: 'html',
  htm: 'html',
  xhtml: 'html',
  shtml: 'html',
  vue: 'html',
  svelte: 'html',
  astro: 'html',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  css: 'css',
  scss: 'scss',
  less: 'less',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  webmanifest: 'json',
  // Documentation
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'mdx',
  rst: 'restructuredtext',
  // Shell and scripting
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  fish: 'shell',
  ps1: 'powershell',
  psm1: 'powershell',
  bat: 'bat',
  cmd: 'bat',
  py: 'python',
  pyi: 'python',
  rb: 'ruby',
  php: 'php',
  pl: 'perl',
  pm: 'perl',
  lua: 'lua',
  r: 'r',
  jl: 'julia',
  // Compiled / systems
  rs: 'rust',
  go: 'go',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  c: 'c',
  h: 'c',
  cc: 'c',
  cpp: 'c',
  cxx: 'c',
  hpp: 'c',
  cs: 'csharp',
  swift: 'swift',
  m: 'objective-c',
  mm: 'objective-c',
  dart: 'dart',
  scala: 'scala',
  ex: 'elixir',
  exs: 'elixir',
  clj: 'clojure',
  cljs: 'clojure',
  cljc: 'clojure',
  edn: 'clojure',
  tf: 'hcl',
  sol: 'sol',
  // Data / schema / config
  sql: 'sql',
  mysql: 'mysql',
  pgsql: 'pgsql',
  graphql: 'graphql',
  gql: 'graphql',
  proto: 'proto',
  yaml: 'yaml',
  yml: 'yaml',
  ini: 'ini',
  cfg: 'ini',
  conf: 'ini',
  properties: 'ini',
  env: 'ini',
  toml: 'toml',
  editorconfig: 'ini',
  gitignore: 'ini',
  gitattributes: 'ini',
  npmrc: 'ini',
  nvmrc: 'ini',
  gitconfig: 'ini',
  // Markup
  xml: 'xml',
  svg: 'xml',
  xsl: 'xml',
  plist: 'xml'
};

/** Files whose name, not extension, decides the language. */
const FILENAME_LANGUAGES: Record<string, string> = {
  dockerfile: 'dockerfile',
  containerfile: 'dockerfile',
  makefile: 'shell',
  justfile: 'shell',
  'cargo.lock': 'toml',
  'bun.lock': 'json',
  readme: 'markdown',
  changelog: 'markdown',
  contributing: 'markdown',
  '.bashrc': 'shell',
  '.bash_profile': 'shell',
  '.bash_aliases': 'shell',
  '.zshrc': 'shell',
  '.zprofile': 'shell',
  '.profile': 'shell',
  '.kshrc': 'shell',
  '.envrc': 'shell'
};

/** Name shapes that extension lookup cannot see (`Dockerfile.dev`, `.env.local`). */
const FILENAME_LANGUAGE_PATTERNS: Array<[RegExp, string]> = [
  [/^dockerfile(?:[.-].+)?$/, 'dockerfile'],
  [/^makefile(?:[.-].+)?$/, 'shell'],
  [/^\.env(?:\..+)?$/, 'ini'],
  [/^\.[\w-]*rc$/, 'json']
];

/** Interpreter from the shebang of an extensionless script. */
const SHEBANG_LANGUAGES: Array<[RegExp, string]> = [
  [/^#!.*\bpython[0-9.]*\b/i, 'python'],
  [/^#!.*\b(?:node|deno|bun)\b/i, 'javascript'],
  [/^#!.*\b(?:bash|zsh|dash|ksh|ash)\b/i, 'shell'],
  [/^#!.*\bpwsh\b/i, 'powershell'],
  [/^#!.*\bruby\b/i, 'ruby'],
  [/^#!.*\bperl\b/i, 'perl'],
  [/^#!.*\bphp\b/i, 'php'],
  [/^#!.*\blua\b/i, 'lua'],
  [/^#!.*\brscript\b/i, 'r'],
  [/^#!.*\bolang\b/i, 'go']
];
