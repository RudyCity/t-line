/**
 * File-type visuals: extension (and well-known filename) → color token + icon
 * family. Colors live in styles/file-icons.css so they follow the active theme;
 * components read them through getFileVisual()/FileTypeIcon instead of
 * hardcoding hues per surface.
 */

export type FileIconFamily =
  | 'typescript'
  | 'javascript'
  | 'json'
  | 'markup'
  | 'style'
  | 'docs'
  | 'config'
  | 'shell'
  | 'script'
  | 'systems'
  | 'data'
  | 'image'
  | 'font'
  | 'video'
  | 'audio'
  | 'archive'
  | 'document'
  | 'deploy'
  | 'lock'
  | 'default';

export interface FileVisual {
  /** CSS custom property reference, e.g. `var(--file-icon-typescript)`. */
  color: string;
  family: FileIconFamily;
}

/**
 * Colors are grouped by family; families that differ only by glyph (a font is an
 * asset, video and audio share the media hue) reuse their group's token.
 */
const COLOR_TOKEN: Record<FileIconFamily, string> = {
  typescript: 'typescript',
  javascript: 'javascript',
  json: 'json',
  markup: 'markup',
  style: 'style',
  docs: 'docs',
  config: 'config',
  shell: 'shell',
  script: 'script',
  systems: 'systems',
  data: 'data',
  image: 'image',
  font: 'image',
  video: 'media',
  audio: 'media',
  archive: 'archive',
  document: 'document',
  deploy: 'deploy',
  lock: 'lock',
  default: 'default'
};

const visual = (family: FileIconFamily): FileVisual => ({
  color: `var(--file-icon-${COLOR_TOKEN[family]})`,
  family
});

/** Extension → visual. Fonts/video/audio reuse their family token. */
const EXTENSION_VISUALS: Record<string, FileVisual> = {
  // TypeScript
  ts: visual('typescript'),
  tsx: visual('typescript'),
  mts: visual('typescript'),
  cts: visual('typescript'),
  // JavaScript
  js: visual('javascript'),
  jsx: visual('javascript'),
  mjs: visual('javascript'),
  cjs: visual('javascript'),
  // JSON
  json: visual('json'),
  jsonc: visual('json'),
  json5: visual('json'),
  webmanifest: visual('json'),
  // Markup
  html: visual('markup'),
  htm: visual('markup'),
  xml: visual('markup'),
  xhtml: visual('markup'),
  vue: visual('markup'),
  svelte: visual('markup'),
  astro: visual('markup'),
  // Stylesheets
  css: visual('style'),
  scss: visual('style'),
  sass: visual('style'),
  less: visual('style'),
  styl: visual('style'),
  pcss: visual('style'),
  // Documentation
  md: visual('docs'),
  mdx: visual('docs'),
  markdown: visual('docs'),
  rst: visual('docs'),
  adoc: visual('docs'),
  txt: visual('docs'),
  // Configuration
  yml: visual('config'),
  yaml: visual('config'),
  toml: visual('config'),
  ini: visual('config'),
  cfg: visual('config'),
  conf: visual('config'),
  properties: visual('config'),
  env: visual('config'),
  editorconfig: visual('config'),
  gitignore: visual('config'),
  gitattributes: visual('config'),
  gitmodules: visual('config'),
  npmrc: visual('config'),
  nvmrc: visual('config'),
  // Shell
  sh: visual('shell'),
  bash: visual('shell'),
  zsh: visual('shell'),
  fish: visual('shell'),
  ps1: visual('shell'),
  psm1: visual('shell'),
  bat: visual('shell'),
  cmd: visual('shell'),
  // Scripting languages
  py: visual('script'),
  pyi: visual('script'),
  rb: visual('script'),
  php: visual('script'),
  lua: visual('script'),
  pl: visual('script'),
  pm: visual('script'),
  r: visual('script'),
  jl: visual('script'),
  // Compiled / systems languages
  rs: visual('systems'),
  go: visual('systems'),
  java: visual('systems'),
  kt: visual('systems'),
  kts: visual('systems'),
  c: visual('systems'),
  h: visual('systems'),
  cc: visual('systems'),
  cpp: visual('systems'),
  cxx: visual('systems'),
  hpp: visual('systems'),
  cs: visual('systems'),
  swift: visual('systems'),
  m: visual('systems'),
  mm: visual('systems'),
  dart: visual('systems'),
  scala: visual('systems'),
  zig: visual('systems'),
  nim: visual('systems'),
  ex: visual('systems'),
  exs: visual('systems'),
  erl: visual('systems'),
  hs: visual('systems'),
  clj: visual('systems'),
  gradle: visual('systems'),
  // Data / schema
  sql: visual('data'),
  graphql: visual('data'),
  gql: visual('data'),
  prisma: visual('data'),
  proto: visual('data'),
  csv: visual('data'),
  tsv: visual('data'),
  parquet: visual('data'),
  // Images / assets
  png: visual('image'),
  jpg: visual('image'),
  jpeg: visual('image'),
  gif: visual('image'),
  webp: visual('image'),
  avif: visual('image'),
  bmp: visual('image'),
  ico: visual('image'),
  svg: visual('image'),
  tiff: visual('image'),
  psd: visual('image'),
  sketch: visual('image'),
  fig: visual('image'),
  // Fonts
  woff: visual('font'),
  woff2: visual('font'),
  ttf: visual('font'),
  otf: visual('font'),
  // Video / audio
  mp4: visual('video'),
  mov: visual('video'),
  mkv: visual('video'),
  webm: visual('video'),
  avi: visual('video'),
  mp3: visual('audio'),
  wav: visual('audio'),
  flac: visual('audio'),
  ogg: visual('audio'),
  m4a: visual('audio'),
  aac: visual('audio'),
  // Archives
  zip: visual('archive'),
  tar: visual('archive'),
  gz: visual('archive'),
  tgz: visual('archive'),
  bz2: visual('archive'),
  '7z': visual('archive'),
  rar: visual('archive'),
  xz: visual('archive'),
  zst: visual('archive'),
  // Documents
  pdf: visual('document'),
  doc: visual('document'),
  docx: visual('document'),
  xls: visual('document'),
  xlsx: visual('document'),
  ppt: visual('document'),
  pptx: visual('document'),
  odt: visual('document'),
  rtf: visual('document'),
  epub: visual('document'),
  // Deployment / packaging
  dockerfile: visual('deploy'),
  containerfile: visual('deploy')
};

/** Filenames whose extension alone would be misleading. */
const FILENAME_VISUALS: Record<string, FileVisual> = {
  'package.json': visual('lock'),
  'package-lock.json': visual('lock'),
  'bun.lockb': visual('lock'),
  'yarn.lock': visual('lock'),
  'pnpm-lock.yaml': visual('lock'),
  'cargo.lock': visual('lock'),
  'poetry.lock': visual('lock'),
  'composer.lock': visual('lock'),
  'gemfile.lock': visual('lock'),
  'uv.lock': visual('lock'),
  dockerfile: visual('deploy'),
  containerfile: visual('deploy'),
  'docker-compose.yml': visual('deploy'),
  'docker-compose.yaml': visual('deploy'),
  'compose.yml': visual('deploy'),
  'compose.yaml': visual('deploy'),
  makefile: visual('shell'),
  justfile: visual('shell'),
  '.gitignore': visual('config'),
  '.gitattributes': visual('config'),
  '.gitmodules': visual('config'),
  '.dockerignore': visual('deploy'),
  '.editorconfig': visual('config'),
  '.env': visual('config'),
  license: visual('document'),
  'license.md': visual('document'),
  'license.txt': visual('document'),
  copying: visual('document'),
  changelog: visual('docs'),
  'changelog.md': visual('docs')
};

const DEFAULT_VISUAL = visual('default');

function extensionOf(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? name;
  const lower = base.toLowerCase();
  const dot = lower.lastIndexOf('.');
  // Dotfiles such as `.gitignore` use their whole name as the "extension".
  if (dot <= 0) return lower.startsWith('.') ? lower.slice(1) : '';
  return lower.slice(dot + 1);
}

/** Toolchain config files: `tsconfig.json`, `.eslintrc`, `vite.config.ts`. */
const CONFIG_NAME_PATTERN = /^(?:\.[\w-]*rc(?:\.[\w]+)?|(?:ts|js)config(?:\.[\w]+)?|[\w.-]*\.config\.[\w]+)$/;

/** Visual for a file name or path. Directories get the neutral default. */
export function getFileVisual(name: string): FileVisual {
  const base = (name.split(/[/\\]/).pop() ?? name).toLowerCase();
  const byName = FILENAME_VISUALS[base];
  if (byName) return byName;
  if (CONFIG_NAME_PATTERN.test(base)) return visual('config');

  const ext = extensionOf(base);
  if (!ext) return DEFAULT_VISUAL;
  return EXTENSION_VISUALS[ext] ?? DEFAULT_VISUAL;
}

/**
 * @deprecated Prefer getFileVisual()/FileTypeIcon, which also carry the icon
 * family. Kept for call sites that only need the color.
 */
export function getFileIcon(name: string): { color: string } {
  return { color: getFileVisual(name).color };
}

export function getRelativePath(rootPath: string, itemPath: string): string {
  const normRoot = rootPath.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
  const normItem = itemPath.replace(/\\/g, '/');

  if (normItem.toLowerCase().startsWith(normRoot)) {
    return normItem.slice(normRoot.length).replace(/^\//, '');
  }
  return normItem;
}

export const statusConfig: Record<string, { label: string; color: string; bg: string; border: string }> = {
  modified: {
    label: 'M',
    color: '#fbbf24',
    bg: 'rgba(251, 191, 36, 0.1)',
    border: '1px solid rgba(251, 191, 36, 0.2)'
  },
  added: {
    label: 'A',
    color: '#4ade80',
    bg: 'rgba(74, 222, 128, 0.1)',
    border: '1px solid rgba(74, 222, 128, 0.2)'
  },
  untracked: {
    label: 'U',
    color: '#4ade80',
    bg: 'rgba(74, 222, 128, 0.1)',
    border: '1px solid rgba(74, 222, 128, 0.2)'
  },
  deleted: {
    label: 'D',
    color: '#f87171',
    bg: 'rgba(248, 113, 113, 0.1)',
    border: '1px solid rgba(248, 113, 113, 0.2)'
  },
  renamed: {
    label: 'R',
    color: '#a78bfa',
    bg: 'rgba(167, 139, 250, 0.1)',
    border: '1px solid rgba(167, 139, 250, 0.2)'
  }
};
