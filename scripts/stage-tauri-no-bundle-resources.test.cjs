"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { stageNoBundleResources, sha256 } = require("./stage-tauri-no-bundle-resources.cjs");

test("stages the fresh no-bundle rust backend and policy with exact hashes", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tline-no-bundle-stage-"));
  try {
    const binaryName = process.platform === "win32" ? "tline-backend-rs.exe" : "tline-backend-rs";
    const staged = path.join(root, "desktop-tauri", "backend-rs");
    fs.mkdirSync(path.join(staged, "policies"), { recursive: true });
    // The verifier checks the staged binary still contains the identity contract.
    fs.writeFileSync(
      path.join(staged, binaryName),
      "binary-v2 router.get('/desktop/identity'); const p='tline-backend-v1';"
    );
    fs.writeFileSync(path.join(staged, "policies", "gateway.rn"), "pub fn classify_body(body) { \"json\" }");

    const release = path.join(root, "release");
    fs.mkdirSync(path.join(release, "_up_", "backend-rs"), { recursive: true });
    fs.writeFileSync(path.join(release, "_up_", "backend-rs", binaryName), "stale-binary");

    const result = stageNoBundleResources(root, release);
    assert.equal(result.binarySha256, sha256(path.join(staged, binaryName)));
    assert.equal(
      fs.readFileSync(path.join(release, "_up_", "backend-rs", binaryName), "utf8"),
      fs.readFileSync(path.join(staged, binaryName), "utf8")
    );
    assert.match(
      fs.readFileSync(path.join(release, "_up_", "backend-rs", "policies", "gateway.rn"), "utf8"),
      /classify_body/
    );
    assert.equal(result.policySha256, sha256(path.join(staged, "policies", "gateway.rn")));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
