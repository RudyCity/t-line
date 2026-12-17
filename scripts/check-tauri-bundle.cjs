"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const os = require("node:os");

const root = path.resolve(__dirname, "..");
const configPath = path.join(root, "desktop-tauri", "src-tauri", "tauri.conf.json");
const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
const exe = path.join(root, "desktop-tauri", "src-tauri", "target", "release", "bundle",
  "nsis", "t-line_" + config.version + "_x64-setup.exe");
const binaryName = process.platform === "win32" ? "tline-backend-rs.exe" : "tline-backend-rs";

function inspectListing(output) {
  const paths = output.replace(/\\/g, "/").toLowerCase();
  return {
    binary: /(?:^|[\s/])backend-rs\/tline-backend-rs(?:\.exe)?(?:\s|$)/m.test(paths),
    policy: /backend-rs\/policies\/gateway\.rn(?:\s|$)/m.test(paths),
  };
}

function available7z() {
  const candidates = process.platform === "win32"
    ? ["C:\\Program Files\\7-Zip\\7z.exe", "C:\\Program Files (x86)\\7-Zip\\7z.exe"]
    : ["/usr/bin/7z", "/usr/local/bin/7z"];
  return candidates.find(fs.existsSync) ?? "7z";
}

function compareStagedBackend() {
  const source = path.join(root, "backend-rs", "target", "release", binaryName);
  const staged = path.join(root, "desktop-tauri", "backend-rs", binaryName);
  const sourcePolicy = path.join(root, "backend-rs", "policies", "gateway.rn");
  const stagedPolicy = path.join(root, "desktop-tauri", "backend-rs", "policies", "gateway.rn");
  const failures = [];
  for (const [from, to, label] of [
    [source, staged, "binary"],
    [sourcePolicy, stagedPolicy, "policy"],
  ]) {
    if (!fs.existsSync(from) || !fs.existsSync(to)) { failures.push(label + " missing"); continue; }
    if (!fs.readFileSync(from).equals(fs.readFileSync(to))) failures.push(label + " differs");
  }
  return failures;
}

/** Fail closed when local UI source/build outputs postdate the embedded frontend in NSIS. */
function newerFrontendInputs(installerTime, rootDir = root) {
  const newer = [];
  const targets = [
    path.join(rootDir, "frontend", "src"),
    path.join(rootDir, "frontend", "dist"),
    path.join(rootDir, "frontend", "index.html"),
  ];
  const visit = (file) => {
    if (!fs.existsSync(file)) { newer.push(path.relative(rootDir, file) + " (missing)"); return; }
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) { newer.push(path.relative(rootDir, file) + " (unsafe link)"); return; }
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(file)) visit(path.join(file, name));
      return;
    }
    if (stat.isFile() && stat.mtimeMs > installerTime + 1000) {
      newer.push(path.relative(rootDir, file));
    }
  };
  for (const file of targets) visit(file);
  return newer;
}

function reservePort() {
  const net = require("node:net");
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
    server.on("error", () => resolve(5900 + Math.floor(Math.random() * 90)));
  });
}

/**
 * Run the extracted Rust backend the way the desktop shell does: loopback port,
 * disposable home, packaged policy directory. Requires a healthy `/api/health`
 * and a 401 on a remote-classified request.
 */
async function verifyExtractedBackend(binary, policyDir) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "tline-rust-smoke-"));
  const port = await reservePort();
  const child = spawn(binary, [], {
    cwd: path.dirname(binary),
    stdio: "ignore",
    windowsHide: true,
    env: {
      ...process.env,
      PORT: String(port),
      TLINE_POLICY_DIR: policyDir,
      USERPROFILE: home,
      HOME: home,
      TLINE_BYPASS_TOKEN_PATH: path.join(home, "bypass-token"),
      SUPERAGENT_CONFIG_DIR: path.join(home, "superagent"),
    },
  });
  try {
    let healthy = false;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (response.ok) { healthy = true; break; }
      } catch {}
    }
    if (!healthy) return false;

    // Remote-classified requests must not be served without a bearer token.
    const protectedResponse = await fetch(`http://127.0.0.1:${port}/api/workspaces`, {
      headers: { "cf-connecting-ip": "203.0.113.9" },
    });
    return protectedResponse.status === 401;
  } finally {
    child.kill();
    try { fs.rmSync(home, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 }); } catch {}
  }
}

async function inspectInstaller() {
  const staged = compareStagedBackend();
  if (staged.length) {
    return { status: "blocked", description: "Staged Rust backend differs from current build: " + staged.join(", ") };
  }

  const mapping = config.bundle?.resources;
  const expected = {
    "../backend-rs/tline-backend-rs.exe": "backend-rs/tline-backend-rs.exe",
    "../backend-rs/policies/": "backend-rs/policies/",
  };
  if (!Object.entries(expected).every(([key, value]) => mapping?.[key] === value)) {
    return { status: "blocked", description: "Tauri bundle missing explicit Rust backend resource mapping" };
  }
  if (!fs.existsSync(exe)) {
    return { status: "blocked", description: "No Windows NSIS installer has been generated for the Rust backend" };
  }

  const installerTime = fs.statSync(exe).mtimeMs;
  const staleFrontend = newerFrontendInputs(installerTime);
  if (staleFrontend.length) {
    return { status: "blocked", description:
      "Windows installer predates frontend source/build outputs: " + staleFrontend.slice(0, 4).join(", ") };
  }

  const nativeRoot = path.join(root, "desktop-tauri", "src-tauri");
  const sourceFiles = [configPath, path.join(nativeRoot, "Cargo.toml"), path.join(nativeRoot, "build.rs")];
  const enumerateRust = (dir) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name);
      if (item.isDirectory()) enumerateRust(file);
      else if (item.isFile() && file.endsWith(".rs")) sourceFiles.push(file);
    }
  };
  enumerateRust(path.join(nativeRoot, "src"));
  const changedAfterInstaller = sourceFiles.filter((file) => fs.statSync(file).mtimeMs > installerTime);
  if (changedAfterInstaller.length) {
    return { status: "blocked", description:
      "Windows installer predates native Rust/config source: " +
      changedAfterInstaller.map((file) => path.relative(root, file)).slice(0, 4).join(", ") };
  }

  const listing = spawnSync(available7z(), ["l", "-ba", exe], {
    encoding: "utf8", timeout: 22000, maxBuffer: 10 * 1024 * 1024, windowsHide: true,
  });
  if (listing.status !== 0) {
    return { status: "unverified", description: "7-Zip cannot inspect NSIS archive" };
  }
  const payload = inspectListing(listing.stdout);
  const missing = Object.entries(payload).filter(([, value]) => !value).map(([name]) => name);
  if (missing.length) {
    return { status: "blocked", description: "NSIS archive missing Rust backend resources: " + missing.join(", ") };
  }

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "tline-rust-nsis-"));
  try {
    const relative = [
      "backend-rs/" + binaryName,
      "backend-rs/policies/gateway.rn",
    ];
    const extracted = spawnSync(available7z(), ["x", "-y", "-o" + temp, exe, ...relative], {
      encoding: "utf8", timeout: 45000, maxBuffer: 2 * 1024 * 1024, windowsHide: true,
    });
    if (extracted.status !== 0) {
      return { status: "unverified", description: "Cannot extract Rust backend resources to verify bytes" };
    }

    const mismatched = relative.filter((file) => {
      const source = path.join(root, "desktop-tauri", file.replaceAll("/", path.sep));
      const installed = path.join(temp, file.replaceAll("/", path.sep));
      return !fs.existsSync(source) || !fs.existsSync(installed) ||
        !fs.readFileSync(source).equals(fs.readFileSync(installed));
    });
    if (mismatched.length) {
      return { status: "blocked", description:
        "NSIS Rust backend differs from staged source: " + mismatched.join(", ") };
    }

    const binary = path.join(temp, "backend-rs", binaryName);
    const policyDir = path.join(temp, "backend-rs", "policies");
    if (!(await verifyExtractedBackend(binary, policyDir))) {
      return { status: "blocked", description:
        "Extracted Rust backend failed its loopback health/authorization smoke" };
    }

    return { status: "pass", description:
      "NSIS extracted Rust backend started on loopback, served /api/health and rejected a remote-classified request with 401 (installed UI E2E still required)" };
  } finally {
    try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 }); } catch {}
  }
}

if (require.main === module) {
  inspectInstaller()
    .then((status) => {
      console.log(JSON.stringify(status, null, 2));
      if (status.status !== "pass") process.exitCode = 1;
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}

module.exports = { inspectListing, inspectInstaller, newerFrontendInputs, compareStagedBackend };
