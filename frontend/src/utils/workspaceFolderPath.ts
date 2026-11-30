/** Pure string helpers for workspace folder paths: single-name validation, nested relative
 *  path validation, separator-normalizing joins and parent/last-segment derivation. No fs or
 *  path imports, so every rule is identical and testable on Windows and POSIX hosts. */

export interface WorkspaceFolderNameValidation {
  valid: boolean;
  error?: string;
}

export interface WorkspaceFolderRelativePathValidation {
  valid: boolean;
  error?: string;
  segments: string[];
}

const MAX_FOLDER_NAME_LENGTH = 120;
const INVALID_FOLDER_CHARS = /[\\/:*?"<>|]/g;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const DRIVE_ROOT_ONLY = /^[A-Za-z]:$/;
const PATH_SEPARATORS = /[\\/]/;
// Windows refuses these names at the filesystem layer, with or without an extension.
const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

/** Validate one folder name before it reaches the filesystem API. Windows-reserved
 *  characters, reserved device names, control characters and trailing dots are rejected
 *  so the same name is creatable on every supported platform. Pure string logic: no
 *  fs/path imports. */
export function validateFolderName(raw: string): WorkspaceFolderNameValidation {
  const name = raw.trim();

  if (!name) return { valid: false, error: 'Enter a folder name.' };

  if (name === '.' || name === '..') {
    return { valid: false, error: 'Folder name cannot be "." or "..".' };
  }

  const invalidChars = Array.from(new Set(name.match(INVALID_FOLDER_CHARS) ?? []));
  if (invalidChars.length > 0) {
    const listed = invalidChars.map((char) => `"${char}"`).join(', ');
    return {
      valid: false,
      error: `Folder name cannot contain ${listed}. Reserved characters: / \\ : * ? " < > |.`
    };
  }

  if (CONTROL_CHARS.test(name)) {
    return { valid: false, error: 'Folder name cannot contain control characters.' };
  }

  if (WINDOWS_RESERVED_NAMES.test(name)) {
    return { valid: false, error: `"${name}" is a reserved Windows folder name.` };
  }

  if (name.endsWith('.')) {
    return { valid: false, error: 'Folder name cannot end with a dot.' };
  }

  if (name.length > MAX_FOLDER_NAME_LENGTH) {
    return {
      valid: false,
      error: `Folder name is too long (${MAX_FOLDER_NAME_LENGTH} characters maximum).`
    };
  }

  return { valid: true };
}

/** Validate a relative folder path such as `clients/my-app` whose segments may use either
 *  separator. Empty segments (`a//b`, `/a`, `a/`) are rejected explicitly; otherwise the
 *  first failing segment reports the exact single-name error verbatim, and `segments` comes
 *  back trimmed and separator-free so the caller can create the path one level at a time. */
export function validateFolderRelativePath(raw: string): WorkspaceFolderRelativePathValidation {
  const value = raw.trim();

  if (!value) return { valid: false, error: 'Enter a folder name.', segments: [] };

  const parts = value.split(PATH_SEPARATORS);
  if (parts.some((part) => part.trim().length === 0)) {
    return { valid: false, error: 'Folder path cannot contain an empty segment.', segments: [] };
  }

  const segments = parts.map((part) => part.trim());
  for (const segment of segments) {
    const validation = validateFolderName(segment);
    if (!validation.valid) return { valid: false, error: validation.error, segments: [] };
  }

  return { valid: true, segments };
}

/** Remove trailing separators without collapsing a bare POSIX root (`/`) into an empty
 *  string. */
function stripTrailingSeparators(value: string): string {
  let end = value.length;
  while (end > 1 && (value[end - 1] === '/' || value[end - 1] === '\\')) end -= 1;
  return value.slice(0, end);
}

/** Join a browsed directory with a folder name, normalizing nested names (`a/b`, `a\b`) to
 *  the parent's separator. An existing trailing separator is never doubled, and drive roots
 *  stay absolute (`D:` -> `D:\x`). */
export function joinFolderPath(parent: string, name: string): string {
  const basePath = parent.trim();
  const folderName = name.trim();

  if (!basePath) return folderName;
  if (!folderName) return basePath;

  const separator = basePath.includes('\\') || DRIVE_ROOT_ONLY.test(basePath) ? '\\' : '/';
  const segments = folderName
    .split(PATH_SEPARATORS)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  if (segments.length === 0) return basePath;

  const nestedName = segments.join(separator);
  if (basePath.endsWith('/') || basePath.endsWith('\\')) return basePath + nestedName;

  return `${basePath}${separator}${nestedName}`;
}

/** Parent folder of a path. Trailing separators are ignored, a root is its own parent
 *  (`C:\` -> `C:\`, `/` -> `/`, `D:` -> `D:\`) and a path without separators has no parent
 *  (`my-app` -> `''`). String-only: the caller probes the result through the fs API. */
export function parentFolderPath(path: string): string {
  const value = path.trim();
  if (!value) return '';

  const stripped = stripTrailingSeparators(value);
  const trailingSeparator = value.length > stripped.length ? value[value.length - 1] : '';
  if (DRIVE_ROOT_ONLY.test(stripped)) return `${stripped}${trailingSeparator || '\\'}`;

  const lastSeparator = Math.max(stripped.lastIndexOf('/'), stripped.lastIndexOf('\\'));
  if (lastSeparator < 0) return '';

  const parent = stripped.slice(0, lastSeparator);
  if (!parent) return '/';
  if (DRIVE_ROOT_ONLY.test(parent)) return `${parent}${stripped[lastSeparator]}`;
  return parent;
}

/** Final segment of a path (`D:\projects\my-app` -> `my-app`). A root or empty path has no
 *  segment (`C:\` -> `''`) and a path without separators is itself the segment. */
export function lastFolderSegment(path: string): string {
  const value = path.trim();
  if (!value) return '';

  const stripped = stripTrailingSeparators(value);
  if (DRIVE_ROOT_ONLY.test(stripped) || stripped === '/') return '';

  const lastSeparator = Math.max(stripped.lastIndexOf('/'), stripped.lastIndexOf('\\'));
  if (lastSeparator < 0) return stripped;
  return stripped.slice(lastSeparator + 1);
}
