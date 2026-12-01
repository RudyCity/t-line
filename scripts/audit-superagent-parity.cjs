#!/usr/bin/env bun
/**
 * Compare the T-Line slash-command UI against the actual SuperAgent CLI command
 * source. This is a source-code parity inventory, not a claim that the HTTP
 * bridge can execute a particular CLI command.
 *
 * Usage: bun scripts/audit-superagent-parity.cjs [--check]
 * Source override: TLINE_SUPERAGENT_SOURCE_DIR=<path-to-superagent>
 */
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const sourceRoot = path.resolve(
  process.env.TLINE_SUPERAGENT_SOURCE_DIR || path.join(root, "..", "superagent")
);
const commandDir = path.join(sourceRoot, "src", "core", "commands");
const target = path.join(root, "frontend", "src", "generated", "superagentCliCatalog.json");
// Native desktop handlers live in the slash-command builder. `SuperAgentCommands.ts`
// is a re-export barrel that carries no literals, and slashCommands.ts only adds
// forwarded/read-only entries, so neither can stand in for this file.
const uiSource = path.join(root, "frontend", "src", "components", "superAgent", "superAgentSlashCommandBuilder.ts");
// Known to hold literals without defining native handlers; listed so a new module
// quietly joining them fails the stray scan below instead of going unnoticed.
const secondaryUiSource = path.join(root, "frontend", "src", "components", "superAgent", "slashCommands.ts");

const LITERAL_RE = /\bcommand:\s*['"](\/[a-z][a-z0-9-]*)['"]/gi;

function readCommandLiterals(file) {
  return [...fs.readFileSync(file, "utf8").matchAll(LITERAL_RE)].map(m => m[1].toLowerCase());
}

function findStrayLiteralFiles() {
  const known = new Set([uiSource, secondaryUiSource]);
  const offenders = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\.(ts|tsx)$/.test(entry.name)) continue;
      if (known.has(full)) continue;
      if (readCommandLiterals(full).length > 0) offenders.push(path.relative(root, full));
    }
  };
  walk(path.join(root, "frontend", "src"));
  return offenders;
}

/**
 * The catalog documents the shipped Core, which can be ahead of the source being
 * compared (a local checkout carrying unpublished commands), so it must be a
 * superset: every command in this source has to appear with the same description
 * and handler mapping, while extra catalog entries are allowed. A command that
 * only exists upstream therefore fails the run, which is the drift alarm.
 */
function compareCatalog(file, data) {
  if (!fs.existsSync(file)) return ["catalog file is missing: " + path.relative(root, file)];
  let existing;
  try {
    existing = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    return ["catalog is not valid JSON: " + err.message];
  }
  if (!Array.isArray(existing.commands)) return ["catalog has no commands array"];

  const problems = [];
  if (existing.generatedFrom !== data.generatedFrom) problems.push("generatedFrom changed");
  if (existing.warning !== data.warning) problems.push("warning text changed");

  const byCommand = new Map(existing.commands.map(entry => [entry.command, entry]));
  for (const command of data.commands) {
    const found = byCommand.get(command.command);
    if (!found) {
      problems.push("missing " + command.command + " (" + command.sourceFile + ")");
      continue;
    }
    if (found.description !== command.description) {
      problems.push("description changed for " + command.command);
    }
    if (found.tlineHandler !== command.tlineHandler) {
      problems.push("handler mapping changed for " + command.command + " (" + found.tlineHandler + " -> " + command.tlineHandler + ")");
    }
  }
  return problems;
}

if (!fs.existsSync(commandDir)) {
  console.error("SuperAgent command sources unavailable: " + commandDir);
  process.exitCode = 2;
} else {
  const records = new Map();
  const commandFiles = fs.readdirSync(commandDir).filter(n => n.endsWith(".ts") && !n.endsWith(".test.ts")).sort();
  for (const file of commandFiles) {
    const body = fs.readFileSync(path.join(commandDir, file), "utf8");
    // This scan is intentionally conservative: only static name/description
    // pairs assigned within command object definitions. Dynamic plugin slash
    // commands are not inferred and must be assessed separately.
    const matches = body.matchAll(/\bname:\s*["']([a-z][a-z0-9-]*)["']/g);
    for (const match of matches) {
      const name = match[1].toLowerCase();
      if (records.has(name)) continue;
      const near = body.slice(match.index, match.index + 1200);
      const desc = near.match(/\bdescription:\s*["'`]([^"'\r\n`]{1,180})["'`]/);
      records.set(name, {
        command: "/" + name,
        description: desc ? desc[1] : "SuperAgent CLI command",
        sourceFile: "src/core/commands/" + file
      });
    }
  }
  if (!fs.existsSync(uiSource)) {
    console.error("T-Line slash-command builder is missing: " + uiSource);
    process.exit(2);
  }
  const uiCommands = new Set(readCommandLiterals(uiSource));
  if (uiCommands.size === 0) {
    console.error("No `command: \"/...\"` literals in " + path.relative(root, uiSource) +
      "; the command modules moved and this parity scan is blind. Point uiSource at the new location.");
    process.exit(3);
  }
  const strayLiterals = findStrayLiteralFiles();
  if (strayLiterals.length > 0) {
    console.error("Command literals found outside the known modules: " + strayLiterals.join(", ") +
      ". Extend uiSource (or the documented secondary list) so the inventory stays complete.");
    process.exit(3);
  }
  const commands = [...records.values()].sort((a, b) => a.command.localeCompare(b.command))
    .map(c => ({ ...c, tlineHandler: uiCommands.has(c.command) ? "local-ui-handler" : "cli-only" }));
  const data = {
    generatedFrom: "SuperAgent src/core/commands/*.ts",
    warning: "Source inventory only; local UI handlers are not proven equivalent to CLI behavior. CLI-only commands are not executable through the T-Line slash-command bridge.",
    commands
  };
  const json = JSON.stringify(data, null, 2) + "\n";
  if (process.argv.includes("--check")) {
    const problems = compareCatalog(target, data);
    if (problems.length > 0) {
      console.error("T-Line command parity catalog is out of date:");
      for (const problem of problems) console.error("  - " + problem);
      console.error("Run node scripts/audit-superagent-parity.cjs to refresh it.");
      process.exitCode = 1;
    } else console.log("T-Line CLI command parity catalog is up to date.");
  } else {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, json);
  }
  const missing = commands.filter(c => c.tlineHandler === "cli-only");
  console.log("SuperAgent CLI source commands:", commands.length);
  console.log("T-Line local handlers found:", commands.length - missing.length);
  console.log("Missing T-Line command handlers:", missing.length);
  console.log("CLI-only:", missing.map(c => c.command).join(", "));
}
