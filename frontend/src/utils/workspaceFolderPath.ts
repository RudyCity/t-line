export interface WorkspaceFolderNameValidation {
  valid: boolean;
  error?: string;
}

const MAX_FOLDER_NAME_LENGTH = 120;
const INVALID_FOLDER_CHARS = /[\\/:*?"<>|]/g;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const DRIVE_ROOT_ONLY = /^[A-Za-z]:$/;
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

/** Join a browsed directory with a new folder name. Separator style follows the parent
 *  (backslash once the parent contains one, or a bare Windows drive root), an existing
 *  trailing separator is never doubled, and drive roots stay absolute (`D:` -> `D:\x`). */
export function joinFolderPath(parent: string, name: string): string {
  const basePath = parent.trim();
  const folderName = name.trim();

  if (!basePath) return folderName;
  if (!folderName) return basePath;

  const separator = basePath.includes('\\') || DRIVE_ROOT_ONLY.test(basePath) ? '\\' : '/';
  if (basePath.endsWith('/') || basePath.endsWith('\\')) return basePath + folderName;

  return `${basePath}${separator}${folderName}`;
}
