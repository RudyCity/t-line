const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const baselinesPath = path.join(root, 'frontend', 'src', 'components', '__tests__', 'fileLengthBaselines.json');
const HARD_LIMIT = 1000;
const SOURCE_TREES = [
  { root: 'frontend/src', extensions: ['.ts', '.tsx'] },
  { root: 'backend-rs/src', extensions: ['.rs'] },
  { root: 'desktop-tauri/src-tauri/src', extensions: ['.rs'] },
];
const checkOnly = process.argv.includes('--check');

function listSourceFiles(directory, extensions) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      files.push(...listSourceFiles(absolute, extensions));
    } else if (extensions.includes(path.extname(entry.name))) {
      files.push(absolute);
    }
  }
  return files;
}

function lineCount(absolutePath) {
  const lines = fs.readFileSync(absolutePath, 'utf8').split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.length;
}

function scanOffenders() {
  const offenders = new Map();
  for (const tree of SOURCE_TREES) {
    for (const absolutePath of listSourceFiles(path.join(root, tree.root), tree.extensions)) {
      const lines = lineCount(absolutePath);
      if (lines <= HARD_LIMIT) continue;
      const repoPath = path.relative(root, absolutePath).split(path.sep).join('/');
      offenders.set(repoPath, lines);
    }
  }
  const sorted = [...offenders.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return new Map(sorted);
}

function readBaselines() {
  let content;
  try {
    content = fs.readFileSync(baselinesPath, 'utf8');
  } catch (error) {
    // A missing baseline file is the first-run state, not corruption.
    if (error.code === 'ENOENT') return {};
    throw error;
  }
  try {
    return JSON.parse(content);
  } catch (error) {
    console.error(`Invalid baselines JSON at ${baselinesPath}`);
    console.error(`  ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

function serialize(offenders) {
  if (offenders.size === 0) return '{}\n';
  const entries = [...offenders.entries()]
    .map(([repoPath, lines]) => `  ${JSON.stringify(repoPath)}: ${lines}`)
    .join(',\n');
  return `{\n${entries}\n}\n`;
}

function stalenessIssues(offenders) {
  const baselines = readBaselines();
  const issues = [];
  const listed = new Set(Object.keys(baselines));

  for (const [repoPath, lines] of offenders) {
    if (!listed.has(repoPath)) {
      issues.push(`missing baseline: ${repoPath} has ${lines} lines`);
    } else if (baselines[repoPath] !== lines) {
      issues.push(`stale baseline: ${repoPath} is listed at ${baselines[repoPath]} lines but measures ${lines}`);
    }
  }
  for (const repoPath of listed) {
    if (!offenders.has(repoPath)) {
      issues.push(`removed offender: ${repoPath} is listed but no longer exceeds ${HARD_LIMIT} lines (or is no longer scanned)`);
    }
  }

  const canonical = serialize(offenders);
  if (issues.length === 0 && fs.readFileSync(baselinesPath, 'utf8') !== canonical) {
    issues.push('formatting drift: the baseline file is not in canonical sorted LF form');
  }
  return issues;
}

function printTable(offenders) {
  console.log(`Files over ${HARD_LIMIT} lines:`);
  if (offenders.size === 0) {
    console.log('  (none)');
    return;
  }
  const width = Math.max(...[...offenders.keys()].map(repoPath => repoPath.length));
  for (const [repoPath, lines] of offenders) {
    console.log(`  ${repoPath.padEnd(width)}  ${lines}`);
  }
}

const offenders = scanOffenders();
printTable(offenders);

if (checkOnly) {
  const issues = stalenessIssues(offenders);
  if (issues.length > 0) {
    console.error('\nfileLengthBaselines.json is stale:');
    for (const issue of issues) console.error(`  ${issue}`);
    console.error('Run: bun scripts/ratchet-file-length.cjs');
    process.exitCode = 1;
  } else {
    console.log('\nfileLengthBaselines.json is up to date.');
  }
} else {
  fs.writeFileSync(baselinesPath, serialize(offenders), 'utf8');
  console.log(`\nWrote ${offenders.size} baseline${offenders.size === 1 ? '' : 's'} to frontend/src/components/__tests__/fileLengthBaselines.json`);
}
