import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Guards the repository file-length limit (1000 lines, AGENTS.md) across every
 * source tree. Pre-existing offenders are frozen in `fileLengthBaselines.json`
 * with their measured line count: the test never fails just because the
 * allowlist exists, but it fails when an allowlisted file grows, when it shrinks
 * (lower or remove the baseline to ratchet the win), or when an unlisted file
 * crosses the hard limit. `bun run ratchet:file-length` rewrites the JSON. */
const TEST_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIRECTORY, '..', '..', '..', '..');
const BASELINES_PATH = resolve(TEST_DIRECTORY, 'fileLengthBaselines.json');
const HARD_LIMIT = 1000;
const SUPERAGENT_MODULE_MAX_LINES = 400;

interface SourceTree {
  root: string;
  extensions: readonly string[];
}

const SOURCE_TREES: readonly SourceTree[] = [
  { root: 'frontend/src', extensions: ['.ts', '.tsx'] },
  { root: 'backend-rs/src', extensions: ['.rs'] },
  { root: 'desktop-tauri/src-tauri/src', extensions: ['.rs'] },
];

const BASELINES: Record<string, number | undefined> = JSON.parse(readFileSync(BASELINES_PATH, 'utf8'));

function listSourceFiles(directory: string, extensions: readonly string[]): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      files.push(...listSourceFiles(absolute, extensions));
    } else if (extensions.includes(absolute.slice(absolute.lastIndexOf('.')))) {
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

const toRepoPath = (absolutePath: string) => relative(REPO_ROOT, absolutePath).split(sep).join('/');

describe('source file length guard', () => {
  it('keeps every source tree under the 1000-line hard limit with a two-way ratchet', () => {
    const violations: string[] = [];
    const scannedPaths = new Set<string>();

    for (const tree of SOURCE_TREES) {
      for (const absolutePath of listSourceFiles(resolve(REPO_ROOT, tree.root), tree.extensions)) {
        const repoPath = toRepoPath(absolutePath);
        scannedPaths.add(repoPath);
        const lines = lineCount(absolutePath);
        const baseline = BASELINES[repoPath];

        if (baseline === undefined) {
          if (lines > HARD_LIMIT) {
            violations.push(`${repoPath} has ${lines} lines (limit ${HARD_LIMIT}); split it before adding more`);
          }
          continue;
        }

        if (lines > baseline) {
          violations.push(
            `${repoPath} grew from its frozen ${baseline} lines to ${lines}; ` +
              'keep pre-existing files at or below their baseline (move code out, do not extend it)',
          );
        } else if (lines < baseline) {
          violations.push(
            lines > HARD_LIMIT
              ? `${repoPath} shrank from its frozen ${baseline} lines to ${lines}; ` +
                  `lower its entry in fileLengthBaselines.json to ${lines} to ratchet the win`
              : `${repoPath} shrank to ${lines} lines, at or under the ${HARD_LIMIT}-line limit; ` +
                  'remove its entry from fileLengthBaselines.json',
          );
        }
      }
    }

    for (const [repoPath, baseline] of Object.entries(BASELINES)) {
      if (baseline === undefined) continue;
      if (!scannedPaths.has(repoPath)) {
        violations.push(
          `${repoPath} is listed in fileLengthBaselines.json but is not part of a scanned source tree; remove the stale entry`,
        );
      } else if (baseline <= HARD_LIMIT) {
        violations.push(
          `${repoPath} is listed with ${baseline} lines but the hard limit is ${HARD_LIMIT}; ` +
            'a baseline may only freeze a file above the limit',
        );
      }
    }

    expect(violations).toEqual([]);
  });

  it('keeps every superAgent console module small enough to stay reviewable', () => {
    const superAgentDirectory = resolve(REPO_ROOT, 'frontend/src/components/superAgent');
    const violations = listSourceFiles(superAgentDirectory, ['.ts', '.tsx'])
      .map(absolutePath => ({ repoPath: toRepoPath(absolutePath), lines: lineCount(absolutePath) }))
      .filter(({ lines }) => lines > SUPERAGENT_MODULE_MAX_LINES)
      .map(({ repoPath, lines }) =>
        `${repoPath} has ${lines} lines (superAgent module cap ${SUPERAGENT_MODULE_MAX_LINES}); ` +
          'extract a focused hook or component instead of growing this module',
      );

    expect(violations).toEqual([]);
  });
});
