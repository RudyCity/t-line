# Release flow — version bump, CHANGELOG and the `chore(release)` commit

AGENTS.md requires every completed task to be committed, versioned and documented. Those three
obligations are satisfied by **two commits**, not one: the change itself, then its release metadata.
Keeping them apart means a feature diff stays reviewable, the bump can be reverted or bisected on its
own, and `git log --grep '^chore(release)'` is a trustworthy list of shipped versions.

## Source of truth

`desktop-tauri/package.json` is the shipped artifact and therefore the version authority. Every other
manifest is a copy that `scripts/sync-version.cjs` writes from it:

- `package.json` (root)
- `backend/package.json`
- `frontend/package.json`
- `desktop-tauri/package.json` (source)
- `desktop-tauri/backend/package.json`
- `desktop-tauri/src-tauri/Cargo.toml` — top-level `version`
- `desktop-tauri/src-tauri/tauri.conf.json` — `version`

`desktop-tauri/src-tauri/Cargo.lock` is **not** covered by the script. The `app` package entry must be
bumped by hand (or refreshed by a real `cargo` invocation) in the same release commit, otherwise the
lock disagrees with `Cargo.toml`.

## Steps

1. **Land the change first.** Feature, fix or docs commit, no version edits, no CHANGELOG edits.
2. **Bump once, from the source of truth.**

   ```powershell
   bun scripts/sync-version.cjs 1.3.792
   git diff --stat   # expect the 5 package.json files, Cargo.toml and tauri.conf.json only
   ```

   The script rejects a non-semver argument and prints each manifest's `previous -> current`, so a
   silent no-op is visible instead of assumed.
3. **Bump `Cargo.lock` by hand.** Change the `version` line inside the `[[package]]` block whose
   `name = "app"` — not the other packages.
4. **Write the CHANGELOG section**, newest first, matching the existing shape:

   ```markdown
   ## [1.3.792] - 2026-12-01

   ### Short Title Of The Work
   - **Lead-in**: what changed and why it mattered.
   - **Verification**: the exact commands and their observable result.
   ```

   The `Verification` bullet is not decoration: it is the evidence a release was actually run, and it
   is what later audits read instead of re-running everything.
5. **Commit the metadata alone** — `chore(release): 1.3.792` with only `CHANGELOG.md`, the five
   `package.json` files, `Cargo.toml`, `Cargo.lock` and `tauri.conf.json` staged.
6. **Push and let the gates run**: `verify:all` locally, then the CI workflows on `main`.

## Guardrails

- Never bump the version inside a `feat`/`fix` commit; that is the drift this flow exists to prevent.
- Never stage with `git add -A` or `git add .` — other agents may be editing the workspace.
- `prebuild` already runs `sync-version.cjs` with no argument, so a build copies the *current* source
  version over every manifest. Bump `desktop-tauri/package.json` first; a build run before the bump
  will quietly rewrite the other manifests back.
- A version bump changes nothing at runtime. Do not pair it with behaviour changes, dependency moves or
  formatting fixes.
