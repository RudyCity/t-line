"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function requireFile(file, label) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    throw new Error(label + " missing: " + file);
  }
}

function replaceTree(source, target) {
  if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
    throw new Error("No-bundle resource source missing: " + source);
  }
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, { recursive: true, force: true, dereference: false });
}

function assertSame(source, target, label) {
  requireFile(source, label + " source");
  requireFile(target, label + " staged");
  const a = sha256(source);
  const b = sha256(target);
  if (a !== b) throw new Error(label + " no-bundle staging hash mismatch");
  return a;
}

/**
 * Mirror the packaged resource layout for `--no-bundle` release builds so a raw
 * `app.exe` can resolve its Rust backend the same way an installed app does.
 */
function stageNoBundleResources(root, releaseDir = path.join(root, "desktop-tauri", "src-tauri", "target", "release")) {
  const desktop = path.join(root, "desktop-tauri");
  const stagedRust = path.join(desktop, "backend-rs");
  const destinationRust = path.join(releaseDir, "_up_", "backend-rs");
  const binaryName = process.platform === "win32" ? "tline-backend-rs.exe" : "tline-backend-rs";

  requireFile(path.join(stagedRust, binaryName), "staged Rust backend binary");
  requireFile(path.join(stagedRust, "policies", "gateway.rn"), "staged Rust gateway policy");

  replaceTree(stagedRust, destinationRust);

  const evidence = {
    binarySha256: assertSame(
      path.join(stagedRust, binaryName),
      path.join(destinationRust, binaryName),
      "Rust backend binary"
    ),
    policySha256: assertSame(
      path.join(stagedRust, "policies", "gateway.rn"),
      path.join(destinationRust, "policies", "gateway.rn"),
      "Rust gateway policy"
    ),
  };

  const identityText = fs.readFileSync(path.join(destinationRust, binaryName)).toString("latin1");
  if (!identityText.includes("/desktop/identity") || !identityText.includes("tline-backend-v1")) {
    throw new Error("No-bundle backend identity endpoint missing after staging");
  }

  return evidence;
}

if (require.main === module) {
  const root = path.resolve(__dirname, "..");
  const evidence = stageNoBundleResources(root);
  process.stdout.write("No-bundle resources staged: " + JSON.stringify(evidence) + "\n");
}

module.exports = { stageNoBundleResources, sha256 };
