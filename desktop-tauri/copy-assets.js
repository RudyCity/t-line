const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const crypto = require('crypto');

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
function assertCopied(source, staged, label) {
  if (!fs.existsSync(source) || !fs.existsSync(staged)) {
    throw new Error(label + ' asset missing after staging');
  }
  const sourceHash = sha256(source);
  const stagedHash = sha256(staged);
  if (sourceHash !== stagedHash) {
    throw new Error(label + ' staging hash mismatch: refusing stale Tauri package');
  }
  console.log(label + ' staged SHA-256 ' + stagedHash);
}

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  let entries = fs.readdirSync(src, { withFileTypes: true });

  for (let entry of entries) {
    let srcPath = path.join(src, entry.name);
    let destPath = path.join(dest, entry.name);

    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

// Clean and copy
try {
  console.log('Copying backend assets for Tauri...');
  const lockfile = path.join(__dirname, 'backend', 'bun.lock');
  if (!fs.existsSync(lockfile)) {
    throw new Error('Desktop backend Bun lockfile must be committed for reproducible packaging');
  }
  const lockedDependencies = fs.readFileSync(lockfile);
  if (fs.existsSync(path.join(__dirname, 'backend'))) {
    fs.rmSync(path.join(__dirname, 'backend'), { recursive: true, force: true });
  }
  fs.mkdirSync(path.join(__dirname, 'backend'), { recursive: true });
  fs.writeFileSync(lockfile, lockedDependencies);
  copyDirSync(path.join(__dirname, '..', 'backend', 'dist'), path.join(__dirname, 'backend', 'dist'));
  fs.copyFileSync(path.join(__dirname, '..', 'backend', 'package.json'), path.join(__dirname, 'backend', 'package.json'));

  // Both dependency installation and runtime execution must use Bun. The
  // dedicated lockfile makes the staged package independent of the monorepo
  // root workspace lock and blocks unreviewed production version drift.
  const { resolveBuildBun } = require('./prepare-bun-runtime.js');
  const bunExecutable = resolveBuildBun();
  console.log('Installing pinned backend production dependencies with Bun...');
  execFileSync(bunExecutable, ['install', '--frozen-lockfile', '--production'], {
    cwd: path.join(__dirname, 'backend'), stdio: 'inherit',
    env: { ...process.env, CI: 'true' },
  });

  // Bundle the pinned-license Bun runtime for clean Windows installs.
  // The launcher uses this verified Bun binary without relying on a host installation.
  require('./prepare-bun-runtime.js').prepareBunRuntime(__dirname);

  // Remove .bin folder to completely avoid symlinks
  const binPath = path.join(__dirname, 'backend', 'node_modules', '.bin');
  if (fs.existsSync(binPath)) {
    fs.rmSync(binPath, { recursive: true, force: true });
  }

  console.log('Copying frontend assets for Tauri...');
  if (fs.existsSync(path.join(__dirname, 'frontend'))) {
    fs.rmSync(path.join(__dirname, 'frontend'), { recursive: true, force: true });
  }
  copyDirSync(path.join(__dirname, '..', 'frontend', 'dist'), path.join(__dirname, 'frontend', 'dist'));

  // Prevent a successful desktop build from silently embedding an older
  // backend/frontend tree. This previously allowed a new Rust binary to run
  // with a stale packaged server.js when the surrounding Tauri build was
  // interrupted before resource synchronization.
  assertCopied(
    path.join(__dirname, '..', 'backend', 'dist', 'server.js'),
    path.join(__dirname, 'backend', 'dist', 'server.js'),
    'Backend server'
  );
  assertCopied(
    path.join(__dirname, '..', 'frontend', 'dist', 'index.html'),
    path.join(__dirname, 'frontend', 'dist', 'index.html'),
    'Frontend index'
  );

  // Stage the Rust gateway for packaging. Dev runs resolve the debug binary
  // straight from the workspace; a packaged app must ship the release binary
  // and its Rune policy next to it.
  const rustBinaryName = process.platform === 'win32' ? 'tline-backend-rs.exe' : 'tline-backend-rs';
  const rustSource = path.join(__dirname, '..', 'backend-rs', 'target', 'release', rustBinaryName);
  const rustTargetDir = path.join(__dirname, 'backend-rs');

  if (fs.existsSync(rustSource)) {
    if (fs.existsSync(rustTargetDir)) {
      fs.rmSync(rustTargetDir, { recursive: true, force: true });
    }
    fs.mkdirSync(rustTargetDir, { recursive: true });
    fs.copyFileSync(rustSource, path.join(rustTargetDir, rustBinaryName));
    copyDirSync(path.join(__dirname, '..', 'backend-rs', 'policies'), path.join(rustTargetDir, 'policies'));

    assertCopied(rustSource, path.join(rustTargetDir, rustBinaryName), 'Rust backend binary');
    assertCopied(
      path.join(__dirname, '..', 'backend-rs', 'policies', 'gateway.rn'),
      path.join(rustTargetDir, 'policies', 'gateway.rn'),
      'Rust gateway policy'
    );
    console.log('Rust backend staged for packaging.');
  } else {
    console.log('Rust release binary not built; skipping backend-rs staging (dev/rollback only).');
  }

  console.log('Tauri assets copied successfully!');
} catch (err) {
  console.error('Error copying Tauri assets:', err);
  process.exit(1);
}
