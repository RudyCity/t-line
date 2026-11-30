import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

/** Guards the repository file-length limit (1000 lines, AGENTS.md) so a hook or
 * component cannot silently become the next monolith. Pre-existing offenders are
 * frozen with their measured baseline: the test never fails just because the
 * allowlist exists, but it fails when an allowlisted file grows (lower the
 * baseline when you shrink it) or when a new file crosses the hard limit. */
const SRC = resolve(process.cwd(), 'src');
const HARD_LIMIT = 1000;

/** Measured at 2026-12-01 on the 1.3.787 tree. Every entry predates this guard;
 * splitting them is separate work, so they stay frozen and ratcheted. */
const KNOWN_OVER_LIMIT: Record<string, { baseline: number; reason: string }> = {
  'App.tsx': { baseline: 2560, reason: 'application shell with routing, layout and global chrome wiring' },
  'components/StudioTab.tsx': { baseline: 1241, reason: 'studio editor surface still mixing panels, panels wiring and modal orchestration' },
  'components/FileViewerTab.tsx': { baseline: 1108, reason: 'file viewer surface with editor, media and diff modes' },
  'hooks/useTerminals.ts': { baseline: 1076, reason: 'terminal session orchestration hook' },
  'components/TerminalInstance.tsx': { baseline: 1050, reason: 'xterm instance lifecycle and rendering' },
  'components/StudioEffectLibrary.tsx': { baseline: 1036, reason: 'studio effect catalog data plus preview UI' },
  'components/studio/useStudioState.ts': { baseline: 1025, reason: 'studio state reducer and persistence hook' },
  'components/FileExplorer.tsx': { baseline: 1016, reason: 'file explorer tree, search and context actions' },
};

/** The console split keeps one responsibility per module; this cap is the
 * automated monitor for hooks such as `useSuperAgentConfig.ts`. */
const SUPERAGENT_MODULE_MAX_LINES = 400;

/** Legacy helpers consolidated into the folder after the split. The same task
 * forbids changing their contents, so they are frozen rather than split: they
 * must never grow, and any new file in the folder stays under the cap. */
const SUPERAGENT_LEGACY_BASELINES: Record<string, number> = {
  'components/superAgent/SuperAgentCommands.ts': 560,
};

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx']);

function listSourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      files.push(...listSourceFiles(absolute));
    } else if (SOURCE_EXTENSIONS.has(entry.name.slice(entry.name.lastIndexOf('.')))) {
      files.push(absolute);
    }
  }
  return files;
}

/** Line count without a phantom trailing line for files that end in a newline. */
function lineCount(absolutePath: string): number {
  const lines = readFileSync(absolutePath, 'utf8').split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.length;
}

const toSrcRelative = (absolutePath: string) => relative(SRC, absolutePath).split(sep).join('/');

describe('source file length guard', () => {
  it('keeps every frontend source file under the 1000-line hard limit', () => {
    const violations: string[] = [];

    for (const absolutePath of listSourceFiles(SRC)) {
      const relativePath = toSrcRelative(absolutePath);
      const lines = lineCount(absolutePath);
      const frozen = KNOWN_OVER_LIMIT[relativePath];

      if (!frozen) {
        if (lines > HARD_LIMIT) {
          violations.push(`${relativePath} has ${lines} lines (limit ${HARD_LIMIT}); split it before adding more`);
        }
        continue;
      }

      if (lines > frozen.baseline) {
        violations.push(
          `${relativePath} grew from its frozen ${frozen.baseline} lines to ${lines}; ` +
            'keep pre-existing files at or below their baseline (move code out, do not extend it)',
        );
      } else if (lines < frozen.baseline) {
        violations.push(
          `${relativePath} shrank from its frozen ${frozen.baseline} lines to ${lines}; ` +
            `lower KNOWN_OVER_LIMIT["${relativePath}"].baseline to ${lines} to ratchet the win`,
        );
      }
    }

    expect(violations).toEqual([]);
  });

  it('keeps every superAgent console module small enough to stay reviewable', () => {
    const superAgentDirectory = resolve(SRC, 'components', 'superAgent');
    const violations: string[] = [];

    for (const absolutePath of listSourceFiles(superAgentDirectory)) {
      const relativePath = toSrcRelative(absolutePath);
      const lines = lineCount(absolutePath);
      const frozen = SUPERAGENT_LEGACY_BASELINES[relativePath];

      if (frozen !== undefined) {
        if (lines > frozen) {
          violations.push(
            `${relativePath} grew from its frozen ${frozen} lines to ${lines}; ` +
              'this consolidated legacy helper must not grow further',
          );
        }
        continue;
      }

      if (lines > SUPERAGENT_MODULE_MAX_LINES) {
        violations.push(
          `${relativePath} has ${lines} lines (superAgent module cap ${SUPERAGENT_MODULE_MAX_LINES}); ` +
            'extract a focused hook or component instead of growing this module',
        );
      }
    }

    expect(violations).toEqual([]);
  });
});
