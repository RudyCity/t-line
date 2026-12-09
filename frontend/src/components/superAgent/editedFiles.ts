import type { ConsoleMessage } from '../SuperAgentMessageItem';

/** Tool names that mutate files (MCP-prefixed names included). */
const EDIT_TOOL_PATTERN = /(write|edit|replace|patch|str_replace|create_file|multiedit|apply_patch)/i;
const NON_MUTATING_PREFIX = /^(read|view|list|search|grep|glob|inspect|stat)/i;

export interface EditedFile {
  path: string;
  name: string;
  dir: string;
  additions: number | null;
  deletions: number | null;
  toolNames: string[];
}

export function isEditToolName(toolName?: string): boolean {
  if (!toolName) return false;
  const normalized = toolName.trim();
  if (!normalized || NON_MUTATING_PREFIX.test(normalized)) return false;
  return EDIT_TOOL_PATTERN.test(normalized);
}

function asPath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function readPath(args: any): string | null {
  if (!args || typeof args !== 'object') return null;
  const direct = asPath(args.TargetFile) || asPath(args.filePath) || asPath(args.path)
    || asPath(args.file) || asPath(args.filename) || asPath(args.file_path);
  if (direct) return direct;
  if (Array.isArray(args.files)) {
    for (const entry of args.files) {
      const nested = typeof entry === 'string' ? entry : readPath(entry);
      if (nested) return nested;
    }
  }
  if (Array.isArray(args.edits)) {
    for (const entry of args.edits) {
      const nested = readPath(entry);
      if (nested) return nested;
    }
  }
  return null;
}

function readPatchText(args: any): string | null {
  if (!args || typeof args !== 'object') return null;
  const candidates = [args.patchContent, args.diff, args.patch, args.patchText];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate;
  }
  const contentCandidates = [args.content, args.newContent, args.replacementContent, args.new_string];
  for (const candidate of contentCandidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate;
  }
  return null;
}

function countDiffLines(text: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of text.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) additions += 1;
    else if (line.startsWith('-')) deletions += 1;
  }
  return { additions, deletions };
}

function looksLikeUnifiedDiff(text: string): boolean {
  return /^diff --git/m.test(text) || /^@@/m.test(text) || /^---\s/m.test(text) || /^\+\+\+\s/m.test(text);
}

function estimateChurn(text: string | null): { additions: number | null; deletions: number | null } {
  if (!text) return { additions: null, deletions: null };
  if (looksLikeUnifiedDiff(text)) return countDiffLines(text);
  const lines = text.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return { additions: lines.length, deletions: null };
}

/**
 * Collapses every mutating tool call in a transcript slice into one entry per file.
 * Unknown churn stays `null` so the card never invents numbers.
 */
export function extractEditedFiles(messages: ConsoleMessage[]): EditedFile[] {
  const byPath = new Map<string, EditedFile>();

  for (const message of messages) {
    if (message.role !== 'tool' || !isEditToolName(message.toolName)) continue;
    const path = readPath(message.args);
    if (!path) continue;
    const toolName = message.toolName || 'edit';
    const churn = estimateChurn(readPatchText(message.args));
    const existing = byPath.get(path);

    if (existing) {
      existing.additions = existing.additions === null || churn.additions === null
        ? (existing.additions ?? churn.additions)
        : existing.additions + churn.additions;
      existing.deletions = existing.deletions === null || churn.deletions === null
        ? (existing.deletions ?? churn.deletions)
        : existing.deletions + churn.deletions;
      if (!existing.toolNames.includes(toolName)) existing.toolNames.push(toolName);
      continue;
    }

    const segments = path.split(/[/\\]/);
    byPath.set(path, {
      path,
      name: segments[segments.length - 1] || path,
      dir: segments.slice(0, -1).join('/'),
      additions: churn.additions,
      deletions: churn.deletions,
      toolNames: [toolName],
    });
  }

  return [...byPath.values()];
}

export function editedFilesTotals(files: EditedFile[]): { additions: number; deletions: number; hasKnownChurn: boolean } {
  let additions = 0;
  let deletions = 0;
  let hasKnownChurn = false;
  for (const file of files) {
    if (file.additions !== null) {
      additions += file.additions;
      hasKnownChurn = true;
    }
    if (file.deletions !== null) {
      deletions += file.deletions;
      hasKnownChurn = true;
    }
  }
  return { additions, deletions, hasKnownChurn };
}
