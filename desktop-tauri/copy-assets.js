const fs = require('fs');
const path = require('path');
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

// The backend is a single Rust binary now; only frontend assets and that binary
// plus its Rune policy directory are staged for Tauri.
try {
  console.log('Copying frontend assets for Tauri...');
  if (fs.existsSync(path.join(__dirname, 'frontend'))) {
    fs.rmSync(path.join(__dirname, 'frontend'), { recursive: true, force: true });
  }
  copyDirSync(path.join(__dirname, '..', 'frontend', 'dist'), path.join(__dirname, 'frontend', 'dist'));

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
    throw new Error('Rust release binary missing: run cargo build --release --manifest-path ../backend-rs/Cargo.toml');
  }

  console.log('Tauri assets copied successfully!');
} catch (err) {
  console.error('Error copying Tauri assets:', err);
  process.exit(1);
}
