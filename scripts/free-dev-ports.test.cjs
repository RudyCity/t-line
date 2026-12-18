"use strict";
const assert = require("node:assert/strict");
const { createHmac, randomBytes } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  tokenFingerprint,
  readBypassToken,
  verifyProof,
  verifyBackend,
  parseListeners,
  looksLikeRepoVite,
  parseViteIdentity,
  probeRepoVite,
} = require("./free-dev-ports.cjs");

const TOKEN = "a".repeat(64);
const NONCE = "b".repeat(32);

function proofFor(token, nonce) {
  return createHmac("sha256", token).update(`tline-backend-v1:${nonce}`).digest("hex");
}

test("verifyProof accepts the HMAC proof the backend publishes", () => {
  assert.equal(verifyProof(TOKEN, NONCE, proofFor(TOKEN, NONCE)), true);
});

test("verifyProof rejects a proof made with a rotated (stale) token", () => {
  const staleToken = "c".repeat(64);
  assert.equal(verifyProof(TOKEN, NONCE, proofFor(staleToken, NONCE)), false);
});

test("verifyProof rejects malformed inputs instead of throwing", () => {
  assert.equal(verifyProof("", NONCE, proofFor(TOKEN, NONCE)), false);
  assert.equal(verifyProof(TOKEN, "not-hex", proofFor(TOKEN, NONCE)), false);
  assert.equal(verifyProof(TOKEN, NONCE, "xyz"), false);
  assert.equal(verifyProof(null, null, null), false);
});

test("verifyBackend succeeds when the probe returns a valid proof", async () => {
  const probe = async (_port, nonce) => ({ protocol: "tline-backend-v1", proof: proofFor(TOKEN, nonce) });
  assert.equal(await verifyBackend(5779, TOKEN, probe), true);
});

test("verifyBackend fails closed when the occupant uses a stale token", async () => {
  const staleToken = "c".repeat(64);
  const probe = async (_port, nonce) => ({ protocol: "tline-backend-v1", proof: proofFor(staleToken, nonce) });
  assert.equal(await verifyBackend(5779, TOKEN, probe), false);
});

test("verifyBackend fails closed without a token or a response", async () => {
  assert.equal(await verifyBackend(5779, null, async () => null), false);
  assert.equal(await verifyBackend(5779, TOKEN, async () => null), false);
});

test("readBypassToken only accepts a 64-hex token file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tline-token-"));
  const file = path.join(dir, "token");
  try {
    fs.writeFileSync(file, `${TOKEN}\n`);
    assert.equal(readBypassToken(file), TOKEN);
    fs.writeFileSync(file, "not-a-token");
    assert.equal(readBypassToken(file), null);
    assert.equal(readBypassToken(path.join(dir, "missing")), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("tokenFingerprint is a stable 12-char prefix, never the token itself", () => {
  const fp = tokenFingerprint(TOKEN);
  assert.equal(fp.length, 12);
  assert.notEqual(fp, TOKEN);
  assert.equal(tokenFingerprint(TOKEN), fp);
});

test("parseListeners extracts LISTENING pids for the requested port only", () => {
  const sample = [
    "  TCP    127.0.0.1:5779         0.0.0.0:0              LISTENING       16700",
    "  TCP    127.0.0.1:5773         0.0.0.0:0              LISTENING       22140",
    "  TCP    127.0.0.1:5779         127.0.0.1:51234        ESTABLISHED     16700",
    "  TCP    [::1]:5779             [::]:0                 LISTENING       16700",
  ].join("\r\n");
  assert.deepEqual(parseListeners(sample, 5779), [
    { port: 5779, pid: 16700 },
    { port: 5779, pid: 16700 },
  ]);
  assert.deepEqual(parseListeners(sample, 5773), [{ port: 5773, pid: 22140 }]);
  assert.deepEqual(parseListeners("", 5779), []);
});

// Fallback only: the real spawn is `bun --bun x vite` with cwd `frontend`, so
// its command line never contains the workspace root. The identity probe below
// is what actually owns that case.
test("looksLikeRepoVite only matches an explicit repo path in the command line", () => {
  const root = "D:\\\\backup from pc asus\\\\Documents Development\\\\t-line";
  assert.equal(
    looksLikeRepoVite("bun --bun x vite --port 5773", root),
    false
  );
  assert.equal(
    looksLikeRepoVite(`${root}\\\\frontend\\\\node_modules\\\\.bin\\\\vite`, root),
    true
  );
  assert.equal(looksLikeRepoVite("", root), false);
  assert.equal(looksLikeRepoVite("C:\\\\other\\\\vite", root), false);
});

test("parseViteIdentity accepts this workspace, including a trailing separator", () => {
  const root = path.join(os.tmpdir(), "tline-identity-repo");
  const body = JSON.stringify({ app: "tline-frontend", repoRoot: root + path.sep });
  assert.equal(parseViteIdentity(body, root), true);
  if (process.platform === "win32") {
    const upper = JSON.stringify({ app: "tline-frontend", repoRoot: root.toUpperCase() });
    assert.equal(parseViteIdentity(upper, root), true);
  }
});

test("parseViteIdentity rejects another checkout, another app and junk", () => {
  const root = path.join(os.tmpdir(), "tline-identity-repo");
  assert.equal(
    parseViteIdentity(JSON.stringify({ app: "tline-frontend", repoRoot: path.join(os.tmpdir(), "other") }), root),
    false
  );
  assert.equal(parseViteIdentity(JSON.stringify({ app: "vite", repoRoot: root }), root), false);
  assert.equal(parseViteIdentity(JSON.stringify({ app: "tline-frontend" }), root), false);
  assert.equal(parseViteIdentity("<!doctype html>", root), false);
  assert.equal(parseViteIdentity("", root), false);
});

test("probeRepoVite checks both loopback families and fails closed", async () => {
  const root = path.join(os.tmpdir(), "tline-identity-repo");
  const identity = JSON.stringify({ app: "tline-frontend", repoRoot: root });
  const seen = [];
  assert.equal(
    await probeRepoVite(5773, root, {
      request: async (host) => {
        seen.push(host);
        return host === "::1" ? identity : null;
      },
    }),
    true
  );
  assert.deepEqual(seen, ["127.0.0.1", "::1"]);
  assert.equal(await probeRepoVite(5773, root, { request: async () => null }), false);
  assert.equal(
    await probeRepoVite(5773, path.join(os.tmpdir(), "other"), { request: async () => identity }),
    false
  );
});

test("nonce generator produces fresh 32-hex challenges", () => {
  const a = randomBytes(16).toString("hex");
  const b = randomBytes(16).toString("hex");
  assert.match(a, /^[a-f0-9]{32}$/);
  assert.notEqual(a, b);
});
