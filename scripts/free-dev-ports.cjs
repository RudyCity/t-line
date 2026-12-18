"use strict";
/**
 * Frees the t-line dev ports (5773 Vite, 5779 backend) before `tauri dev`.
 *
 * Why this exists: `dev.cjs` used to kill only the `bun` wrapper process on
 * exit, leaving the `bun --watch src/server.ts` child orphaned on 5779. The
 * Rust shell then refuses to attach (the orphan's bypass token no longer
 * matches `~/.tline-bypass-token`, which rotates on every backend start) and
 * refuses to kill an unverified occupant, so `tauri dev` dead-ends on the
 * error page until someone cleans up by hand.
 *
 * Safety contract (mirrors desktop-tauri/src-tauri/src/backend_identity.rs):
 * - Port 5779: probe `/api/desktop/identity` with a fresh nonce and verify
 *   the HMAC proof against the published bypass token. A verified backend is
 *   left alone (Rust can attach to it). Only an unverified occupant — a stale
 *   orphan or a foreign process — is terminated, by PID from the OS listener
 *   table, never by process name.
 * - Port 5773: the frontend dev server answers `/__tline_dev_identity` with
 *   its workspace root. Ownership is proven by that probe; the command line
 *   stays a secondary signal for a server started before the probe existed.
 *
 * Force mode (`--force` or TLINE_FORCE_STOP_DEV=1): skip the identity probe
 * and terminate whatever listens on 5779, plus this repo's Tauri dev app
 * (`target/debug/app.exe`, matched by command line, never by name alone).
 * Use it via `bun run tauri:dev` for a clean restart every time; the default
 * mode stays attach-friendly for plain `tauri dev` runs.
 *
 * The token is never sent over the wire and never logged; only its SHA-256
 * fingerprint prefix is printed, matching the backend startup log.
 */
const { execFileSync } = require("node:child_process");
const { createHmac, createHash, randomBytes, timingSafeEqual } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const BACKEND_PORT = 5779;
const FRONTEND_PORT = 5773;
const IDENTITY_DOMAIN = "tline-backend-v1:";
const IDENTITY_PROTOCOL = "tline-backend-v1";
const NONCE_RE = /^[a-f0-9]{32}$/;
const TOKEN_RE = /^[a-f0-9]{64}$/;
const PROOF_RE = /^[a-f0-9]{64}$/;
const PROBE_ATTEMPTS = 4;
const PROBE_TIMEOUT_MS = 800;

function tokenFingerprint(token) {
  return createHash("sha256").update(token).digest("hex").slice(0, 12);
}

function readBypassToken(tokenPath) {
  try {
    const token = fs.readFileSync(tokenPath, "utf8").trim();
    return TOKEN_RE.test(token) ? token : null;
  } catch {
    return null;
  }
}

function defaultTokenPath() {
  return process.env.TLINE_BYPASS_TOKEN_PATH || path.join(os.homedir(), ".tline-bypass-token");
}

function verifyProof(token, nonce, proof) {
  if (!TOKEN_RE.test(token || "") || !NONCE_RE.test(nonce || "") || !PROOF_RE.test(proof || "")) {
    return false;
  }
  const expected = createHmac("sha256", token).update(IDENTITY_DOMAIN + nonce).digest();
  const actual = Buffer.from(proof, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function probeOnce(port, nonce, timeoutMs) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: "127.0.0.1", port, path: `/api/desktop/identity?nonce=${nonce}`, timeout: timeoutMs },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > 512) {
            req.destroy();
            resolve(null);
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Mirrors verify_local_backend in backend_identity.rs (4 attempts, backoff). */
async function verifyBackend(port, token, probe = probeOnce) {
  if (!token || !TOKEN_RE.test(token)) return false;
  for (let attempt = 0; attempt < PROBE_ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(200 * attempt);
    const nonce = randomBytes(16).toString("hex");
    const body = await probe(port, nonce, PROBE_TIMEOUT_MS);
    if (body && body.protocol === IDENTITY_PROTOCOL && verifyProof(token, nonce, body.proof)) {
      return true;
    }
  }
  return false;
}

/** Parses `netstat -ano` output into [{ port, pid }] for LISTENING sockets. */
function parseListeners(netstatOutput, port) {
  const listeners = [];
  for (const line of String(netstatOutput || "").split(/\r?\n/)) {
    const match = line.match(/:(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$/i);
    if (match && Number(match[1]) === port) listeners.push({ port, pid: Number(match[2]) });
  }
  return listeners;
}

function listListeners(port) {
  try {
    const out = execFileSync("netstat", ["-ano"], { encoding: "utf8", timeout: 10000 });
    return parseListeners(out, port);
  } catch {
    return [];
  }
}

function processCommandLine(pid) {
  try {
    const out = execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
      ],
      { encoding: "utf8", timeout: 10000 }
    );
    return out.trim();
  } catch {
    return "";
  }
}

function killProcessTree(pid) {
  try {
    execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", timeout: 10000 });
    return true;
  } catch {
    return false;
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * A 5773 listener is only ours to kill when its command line shows this
 * repo's Vite dev server. Anything else is left untouched.
 */
function looksLikeRepoVite(commandLine, repoRoot) {
  if (!commandLine) return false;
  const normalized = commandLine.replaceAll("\\", "/").toLowerCase();
  const root = repoRoot.replaceAll("\\", "/").toLowerCase();
  return normalized.includes("vite") && normalized.includes(root);
}

const VITE_IDENTITY_PATH = "/__tline_dev_identity";
const VITE_IDENTITY_APP = "tline-frontend";

/** Compare filesystem paths with the case rules of the current host. */
function samePath(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = path.resolve(left);
  const b = path.resolve(right);
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * Accept the identity payload only when it names the frontend app and this
 * workspace. A stale server from another checkout answers the same route, so
 * the root comparison — not the app marker alone — decides ownership.
 */
function parseViteIdentity(body, repoRoot) {
  if (!body) return false;
  try {
    const parsed = JSON.parse(body);
    return parsed?.app === VITE_IDENTITY_APP && samePath(parsed.repoRoot, repoRoot);
  } catch {
    return false;
  }
}

function probeViteIdentity(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const req = http.get(
      { host, port, path: VITE_IDENTITY_PATH, timeout: timeoutMs },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > 1024) {
            req.destroy();
            resolve(null);
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        res.on("error", () => resolve(null));
      }
    );
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
  });
}

/**
 * Probe both loopback families: Vite binds `localhost`, which is IPv6-only on
 * some Windows setups, so a 127.0.0.1-only check would miss a live server.
 * The `request` hook keeps the decision testable without a running server.
 */
async function probeRepoVite(port, repoRoot, options = {}) {
  const request =
    options.request ?? ((host) => probeViteIdentity(host, port, options.timeoutMs ?? 800));
  for (const host of options.hosts ?? ["127.0.0.1", "::1"]) {
    if (parseViteIdentity(await request(host), repoRoot)) return true;
  }
  return false;
}

/**
 * A running Tauri dev app of this repo: its executable lives under
 * desktop-tauri/src-tauri/target/debug. Matched by command line so a
 * same-named binary from another project is never touched.
 */
function looksLikeRepoTauriApp(commandLine, repoRoot) {
  if (!commandLine) return false;
  const normalized = commandLine.replaceAll("\\", "/").toLowerCase();
  const root = repoRoot.replaceAll("\\", "/").toLowerCase();
  return normalized.includes(`${root}/desktop-tauri/src-tauri/target/debug/`);
}

function listRepoTauriAppPids(repoRoot) {
  try {
    const out = execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'app.exe' } | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }",
      ],
      { encoding: "utf8", timeout: 15000 }
    );
    const pids = [];
    for (const line of String(out || "").split(/\r?\n/)) {
      const match = line.match(/^(\d+)\s+(.*)$/);
      if (match && looksLikeRepoTauriApp(match[2], repoRoot)) pids.push(Number(match[1]));
    }
    return pids;
  } catch {
    return [];
  }
}

async function freeDevPorts(options = {}) {
  const port = options.port ?? BACKEND_PORT;
  const frontendPort = options.frontendPort ?? FRONTEND_PORT;
  const tokenPath = options.tokenPath ?? defaultTokenPath();
  const repoRoot = options.repoRoot ?? path.resolve(__dirname, "..");
  const force = options.force ?? (process.argv.includes("--force") || process.env.TLINE_FORCE_STOP_DEV === "1");
  const log = options.log ?? ((msg) => console.log(msg));
  const result = { backend: "free", frontend: "free", killed: [] };

  if (force) {
    for (const pid of listRepoTauriAppPids(repoRoot)) {
      if (killProcessTree(pid)) {
        result.killed.push(pid);
        log(`[free-dev-ports] force-stopped running Tauri dev app pid ${pid}`);
      }
    }
  }

  const backendListeners = listListeners(port);
  if (backendListeners.length > 0) {
    if (force) {
      for (const { pid } of backendListeners) {
        if (killProcessTree(pid)) {
          result.killed.push(pid);
          log(`[free-dev-ports] force-killed listener pid ${pid} on ${port}`);
        }
      }
      result.backend = result.killed.length > 0 ? "killed" : "occupied";
    } else {
      const token = readBypassToken(tokenPath);
      const verified = token ? await verifyBackend(port, token) : false;
      if (verified) {
        result.backend = "verified";
        log(`[free-dev-ports] backend on ${port} verified (token ${tokenFingerprint(token)}), leaving it for Tauri to attach`);
      } else {
        for (const { pid } of backendListeners) {
          if (killProcessTree(pid)) {
            result.killed.push(pid);
            log(`[free-dev-ports] killed unverified listener pid ${pid} on ${port} (stale orphan or foreign process)`);
          }
        }
        result.backend = result.killed.length > 0 ? "killed" : "occupied";
      }
    }
  }

  const frontendListeners = listListeners(frontendPort);
  const frontendIdentified =
    frontendListeners.length > 0 && (await probeRepoVite(frontendPort, repoRoot));
  for (const { pid } of frontendListeners) {
    const commandLine = processCommandLine(pid);
    if (frontendIdentified || looksLikeRepoVite(commandLine, repoRoot)) {
      if (killProcessTree(pid)) {
        result.killed.push(pid);
        result.frontend = "killed";
        const proof = frontendIdentified ? "identity verified" : "command line matched";
        log(`[free-dev-ports] killed stale Vite dev server pid ${pid} on ${frontendPort} (${proof})`);
      }
    } else {
      result.frontend = "occupied";
      log(`[free-dev-ports] port ${frontendPort} is held by pid ${pid} (not this repo's Vite), leaving it alone`);
    }
  }

  return result;
}

async function waitForPortFree(port, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (listListeners(port).length === 0) return true;
    await sleep(200);
  }
  return listListeners(port).length === 0;
}

if (require.main === module) {
  (async () => {
    const result = await freeDevPorts();
    const backendFree = result.backend === "free" || result.backend === "verified" || (await waitForPortFree(BACKEND_PORT));
    const frontendFree = result.frontend === "free" || result.frontend === "killed" || (await waitForPortFree(FRONTEND_PORT));
    if (!backendFree || !frontendFree) {
      console.error("[free-dev-ports] dev ports are still occupied; refusing to continue");
      process.exit(1);
    }
    console.log("[free-dev-ports] dev ports ready (5773 frontend, 5779 backend)");
  })().catch((err) => {
    console.error("[free-dev-ports] failed:", err && err.message ? err.message : err);
    process.exit(1);
  });
}

module.exports = {
  BACKEND_PORT,
  FRONTEND_PORT,
  tokenFingerprint,
  readBypassToken,
  verifyProof,
  verifyBackend,
  parseListeners,
  looksLikeRepoVite,
  parseViteIdentity,
  probeRepoVite,
  looksLikeRepoTauriApp,
  freeDevPorts,
  waitForPortFree,
};
