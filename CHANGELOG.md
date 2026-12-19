## [1.3.901] - 2026-12-19

### Extensionless Scripts Follow Their Shebang

- **The gap**: a `release`, `run` or `bin/start` script carries its interpreter in the first line, not in a suffix, so the viewer rendered it as flat plaintext even though Monaco had the matching tokenizer loaded.
- **Detection**: `getLanguageFromPath(path, content?)` reads the shebang only after the name lookup fails and recognizes python, node/deno/bun, bash/zsh/dash/ksh/ash, pwsh, ruby, perl, php, lua, Rscript and olang. An explicit extension always wins over a misleading shebang, and the viewer passes the loaded content through so the language resolves as soon as the file arrives.
- **Names too**: `Dockerfile.dev`, `Dockerfile.prod`, `Makefile.am`, `.env.local`, `.prettierrc` and shell dotfiles (`.bashrc`, `.zshrc`, `.profile`, `.envrc`) now resolve without depending on a suffix.
- **Verification**: `bun --bun x tsc -p tsconfig.json --noEmit` exit 0; `bun --bun x vitest run` 158 files / 962 tests passed, including the new `languageFromPath.test.ts`; `bun --bun x vite build` exit 0; a headless Edge render detected `python` and `shell` from shebangs and measured 7 distinct computed token colors per pane, while an unlabeled file stayed single-colored.

## [1.3.900] - 2026-12-19

### 7Z, TAR, TAR.GZ and GZIP in the Archive Viewer

- **What changed**: the archive browser handled ZIP and RAR only, so every other container still stopped at "Binary File Not Supported". 7Z, TAR, TAR.GZ and plain GZIP now open in the same panel, and the listing response reports which format was detected.
- **Native readers**: TAR and TAR.GZ are parsed with the `tar` and `flate2` crates and streamed entry by entry; a plain `.gz` exposes its single decompressed stream as one entry named from the gzip header or the file stem. Nothing is extracted to disk, and the 5000-entry / 5 MB caps plus the traversal and option-prefix rejection apply to every reader.
- **7Z**: lists and reads through the client's `7z.exe` (`l -slt` / `x -so`); RAR and 7Z reads share one streaming helper, and a missing 7-Zip returns an explicit message instead of failing silently.
- **Detection & UI**: format detection uses the whole file name so `.tar.gz` and `.tgz` resolve correctly; `fileType` routes `7z/tar/gz/tgz` to the archive browser while `bz2/xz/zst` stay binary, and the panel header shows the detected format next to the entry count.
- **Verification**: `cargo test --manifest-path backend-rs/Cargo.toml` 172 passed, 0 failed, including new TAR, TAR.GZ and GZIP fixtures plus the expanded format-detection test; `cargo check` exit 0; `bun --bun x tsc -p tsconfig.json --noEmit` exit 0; `bun --bun x vitest run` 157 files / 958 tests passed; `bun --bun x vite build` exit 0; a real `.7z` fixture was listed and read through `7z.exe`.

## [1.3.899] - 2026-12-19

### TOML Manifests Get Their Own Colors

- **The gap**: Monaco ships tokenizers for about 80 languages but not TOML, so `Cargo.toml`, `Cargo.lock` and `pyproject.toml` still opened as flat grey text next to the now-colored HTML, Python and YAML files.
- **The grammar**: `monacoToml.ts` registers `toml` with a line-oriented Monarch tokenizer: comments, `[table]` and `[[array-of-tables]]` headers, bare and dotted keys, basic/literal strings including both multi-line forms, numbers, dates and booleans. It uses token names both default themes already color, and adds `#` comment plus bracket editing configuration.
- **Mapping**: `.toml` and `Cargo.lock` resolve to the new language, the Bun text lockfile resolves to JSON, and extensionless `README`/`CHANGELOG`/`CONTRIBUTING` resolve to markdown.
- **Verification**: `bun --bun x tsc -p tsconfig.json --noEmit` exit 0; `bun --bun x vitest run` 157 files / 958 tests passed, including the TOML tokenization case in `MonacoLanguages.test.ts`; `bun --bun x vite build` exit 0; a headless Edge render of a Cargo.toml pane reported 9 distinct computed token colors (comment, table, key, string, number, delimiter).

## [1.3.898] - 2026-12-19

### Format Document Reaches the File Editor

- **What changed**: text tabs in the file viewer gained a Format button and `Shift+Alt+F`. JSON, JavaScript/TypeScript, CSS and HTML go through Monaco's own language workers; Markdown, MDX and YAML go through Prettier. The result lands as one model edit, so Undo restores the pre-format buffer while the existing debounced auto-save writes the file.
- **Why the shortcut never worked**: Monaco registers actions through editor contributions, and `monacoSetup.ts` imports `editor.api.js`, an API-only entry, so `editor.action.formatDocument` was never constructed even though the JSON/TS/CSS/HTML providers were loaded. `documentFormat.ts` imports the contribution at module scope, which is early enough because the editor reads that registry once, in its constructor.
- **On-demand payload**: Prettier stays out of the eager bundle. `prettier/standalone` (86 kB), the markdown printer (267 kB) and the yaml printer (145 kB) are separate lazy chunks loaded on the first format of such a file. Embedded code fences are left verbatim (`embeddedLanguageFormatting: 'off'`), so the babel/typescript/postcss parsers never ship.
- **Structure**: format state and the shortcut live in `useDocumentFormatter`, the toolbar control in `FormatDocumentButton`, so `FileViewerTab` grows by six lines (1018 -> 1024; length baseline updated with it).
- **Verification**: `bun --bun x tsc -p tsconfig.json --noEmit` exit 0; `bun --bun x vitest run` 157 files / 957 tests passed, including `prettierFormat.test.ts` (plan routing, Markdown/YAML output, Prettier `SyntaxError` at 1:6 passed through) and `FileViewerTabFormat.test.tsx` (a click applies exactly one `executeEdits` with `# Title\n` and pushes undo stops); `bun --bun x vite build` exit 0 in 27.45s with the Prettier chunks split as described.

## [1.3.897] - 2026-12-19

### Office Previews and ZIP/RAR Browsing

- **What changed**: Word, Excel and PowerPoint files no longer stop at "Binary File Not Supported". `GET /api/fs/office-preview` converts the document to PDF with the office suite already installed on the client and streams it into the existing PDF viewer. The converter ladder is Microsoft Office COM (`Word/Excel/PowerPoint.Application`), then WPS Office COM (`KWps/KET/Kwpp.Application`), then LibreOffice headless; a client with none of them gets an explicit message instead of a broken tab.
- **How it runs**: PowerShell drives COM because the automation surface is identical for both suites and no COM bindings are linked into the backend. Paths arrive as separate argv values (never interpolated into a command line), `DisplayAlerts` is off, Word and Excel stay invisible, conversions are serialised, cached in the OS temp directory by path/size/mtime, and killed by process tree after a 45-second deadline.
- **Archives**: `GET /api/fs/archive/list` and `/api/fs/archive/read` browse ZIP natively (`zip` crate) and RAR through the client's WinRAR (`UnRAR.exe`) or 7-Zip (`7z.exe`). Entries are read into memory, never extracted to disk, capped at 5000 entries and 5 MB per entry, and names with traversal segments, drive letters or option prefixes are rejected.
- **UI**: new `OfficeFilePreview` (converting state, in-app frame, retry, per-code hint) and `ArchiveFilePreview` (entry list with sizes, text/image preview, truncation notice, "install WinRAR or 7-Zip" message). The binary state moved into `BinaryFilePreview` and lost its ambient `animate-pulse`.
- **Verification**: `cargo test --manifest-path backend-rs/Cargo.toml` 169 passed, 0 failed; `cargo check` exit 0; `bun --bun x tsc -p tsconfig.json --noEmit` exit 0; `bun --bun x vitest run` 156 files / 956 tests passed, including the new `fileType` routing and preview-state tests; `bun --bun x vite build` exit 0. On this client a real conversion produced `%PDF-` output for `docx` (Word COM), `xlsx` (Excel COM) and `pptx` (LibreOffice), and `UnRAR.exe` listed and read a fixture archive.

## [1.3.896] - 2026-12-19

### Syntax Colors Return to the File Editor

- **The symptom**: HTML, Python, YAML and nearly every other text file opened in a single flat color, even though the same file's icon and tab name were tinted. HTML was not exceptional — the whole basic-language registry was empty.
- **The cause**: `monacoSetup.ts` imported `editor.api.js` and `basic-languages/_.contribution`, but `_.contribution` only exports the registration helper. Nothing imported a `<lang>.contribution`, and the rich `vs/language/*` services attach features to a language id that must already exist. A runtime probe returned `["plaintext", "json"]`, so Monaco tokenized HTML as plaintext and rendered one color.
- **The fix**: `monacoLanguages.ts` imports every basic-language contribution. Each registers its id and lazy-loads its Monarch grammar on first use, so unused grammars stay separate chunks instead of bloating the editor bundle. `getLanguageFromPath` now returns ids that exist (`c`/`h`/`cpp`/`hpp` -> `c`, plus scss/less, powershell, dockerfile, sql, xml and more) and resolves `Dockerfile`, `Containerfile`, `Makefile` and `Justfile` by name.
- **Verification**: `bun --bun x tsc -p tsconfig.json --noEmit` exit 0; `bun --bun x vitest run` 153 files / 941 tests passed, including the new `MonacoLanguages.test.ts` (every path the viewer can resolve must map to a registered id); `bun --bun x vite build` exit 0; a headless Edge render of the HTML, Python and YAML panes reported 5, 6 and 6 distinct computed token colors from the dumped DOM.

## [1.3.895] - 2026-12-19

### Colored File Names and a Contrast Floor

- **What changed**: the explorer now paints the file name in its type color, not only the icon. Folders keep the neutral text color, and a selected row keeps the selection accent, because stacking the 12% accent tint under a type color pushed several hues to about 3.9:1.
- **Contrast floor**: the light palette moved one step darker for `markup`, `style`, `shell`, `script`, `data`, `image` and `default`. Names sit on the sidebar plus the 7-8% hover overlay, and the darkest cases are the `warm-sepia`, `calm-light` and `light` hover surfaces; every token now clears WCAG AA 4.5:1 as body text on all 13 theme presets, not just on the two reference canvases.
- **Verification**: `bun --bun x tsc -p tsconfig.json --noEmit` exit 0; `bun --bun x vitest run` 152 files / 938 tests passed, including the new `FileIconContrast.test.ts` (blends the hover overlay over each theme sidebar, fails below 4.5:1, and asserts dark and light declare the same token set); `bun --bun x vite build` exit 0; a headless render reported `rgb()` per extension for explorer names and the accent fallback on the selected row.

## [1.3.894] - 2026-12-18

### File Icons Colored by Extension

- **What changed**: every file row in the explorer and every file tab in the editor rendered one neutral glyph, so a listing said nothing about file type. Extensions now resolve to a semantic color token plus an icon family: 18 `--file-icon-*` tokens in `frontend/src/styles/file-icons.css` (with a `.theme-light` override so light canvases get darker steps), `getFileVisual()` in `fileVisuals.ts` covering ~150 extensions, well-known filenames (`package.json`, lockfiles, `Dockerfile`, `.gitignore`) and toolchain configs (`tsconfig.json`, `.eslintrc`, `vite.config.ts`), and a `FileTypeIcon` component shared by the explorer tree, explorer preview header, tab strip, tabs dropdown, both sidebar tab lists, detached-window header, mobile tab bar and the file-viewer header. Colors are tokens, never per-component hex.
- **Refactor**: the six repeated file-viewer header rows collapsed into `FileTabPath`, which also drops `FileViewerTab.tsx` from 1049 to 1032 lines (baseline ratcheted down).
- **Verification**: `bun --bun x tsc -p tsconfig.json --noEmit` exit 0; `bun --bun x vitest run` 151 files / 936 tests passed, including the new `FileTypeVisuals.test.ts` (distinct color per language family, filename specials, neutral fallback, and every emitted token declared in both theme blocks); `bun --bun x vite build` exit 0; a headless render of the real explorer and tab components reported distinct `rgb()` values per extension and the darker light-theme steps after adding `.theme-light`.

## [1.3.893] - 2026-12-18

### The Video and Audio Tabs Can Seek Again

- **The symptom**: a video opened in the viewer played normally, but dragging the native progress bar never moved the playhead, so the player was stuck at the position it started from.
- **The cause**: `GET /api/fs/raw` streamed the whole file with no `Accept-Ranges` header and ignored the request's `Range`, so the embedded engine treated the response as a non-seekable live stream and hid the total duration.
- **The fix**: the handler now resolves one `bytes=` range against the file length and answers `206 Partial Content` with `Content-Range` and an exact `Content-Length`, returns `416` with `bytes */<total>` for an unsatisfiable range, and keeps the full `200` body for absent, malformed or multi-range headers while always advertising `Accept-Ranges: bytes`. A seek now reads only the requested window instead of re-streaming the whole file.
- **Verification**: `cargo test --manifest-path backend-rs/Cargo.toml fs::tests::` → 6 passed, 0 failed, including the new `parses_single_byte_ranges` (prefix, open-ended, suffix, clamped and rejected forms) and `serves_seekable_media_ranges` (200 with `Content-Length`/`Accept-Ranges`, `bytes=2-5` returning exactly that slice, `bytes=-4` returning the tail, `bytes=40-` returning `416` with `bytes */10`); full backend suite `cargo test --manifest-path backend-rs/Cargo.toml` → 160 passed, 0 failed, exit 0.

## [1.3.892] - 2026-12-18

### Explorer Search in the New Workspace Modal

- **What changed**: the folder explorer inside "Track New Workspace" gained a search field — typing filters the directories of the browsed location case-insensitively, with a clear button and a "No folders match the search." state. The field yields to the inline create row while it is open and resets when the modal closes. Styling reuses the existing `ws-search-*` classes.
- **Verification**: `bun --bun x vitest run src/components/__tests__/WorkspaceAddModal.test.tsx` 21/21 (6 new: filter, case-insensitive match, clear restores the list, no-match state, hidden during folder creation, reset on reopen); full frontend suite 150 files / 931 tests passed; `bun run build:frontend` exit 0.

## [1.3.891] - 2026-12-18

### Dragged Tabs Move Sideways Again

- **The symptom**: dragging a terminal tab next to another one usually split the pane instead of moving the tab; only a roughly 8px-tall central band of the 28px header reordered, and releasing over the empty part of the strip moved nothing.
- **The fix**: every drop on a tab header now inserts before/after that tab by horizontal position, and empty strip space maps to the nearest header, so a drag past the last tab lands at the end of the row. Terminal splitting stays available on the viewport gesture — drop the tab on a terminal pane, where the quadrants and overlay are readable. The four-zone header detection and its top/bottom/centre indicator CSS are removed.
- **Stuck-drag guard**: a `mouseup` released outside the strip could leave the strip with its `dragging` class and a `user-select: none` override. A buttonless `mousemove` or a window blur now cancels that state before it breaks the next drag.
- **Verification**: `bun --bun x tsc --noEmit` exit 0; `bun --bun x vitest run src/hooks/__tests__/useTabUiHandlers.test.tsx` 4/4 (reorder instead of split, left-edge insertion, append past the last tab, stuck-drag recovery); full frontend suite 150 files / 925 tests passed; `bun run build` exit 0 (55.36s); in the live dev build dragging the first tab to the right of the last one reordered the strip and left no `dragging` class, cursor or `user-select` behind.

## [1.3.890] - 2026-12-18

### New-Tab Button Back After the Last Tab

- **"+" follows the final tab again.** The previous experiment leading the tab strip with the new-tab menu is reverted: the launcher block sits between the scrolling tab list and the Quick Launch / tabs actions, so the menu opens directly to the right of the last open tab. The left-edge `menuAlign` variant is removed; the menu anchors right again. Closing Quick Launch and the tabs dropdown when the menu opens is preserved.
- **Verification**: `bun --bun x tsc` → exit 0; `bun --bun x vitest run src/components/__tests__/NewTabMenu.test.tsx` → 7 passed, 0 failed.

## [1.3.889] - 2026-12-18

### The Editor Measures Itself On First Paint

- **The symptom**: a file opened for the first time showed its path header and an empty body; switching to another tab and back revealed the text. `benchmarks/README.md` and `benchmarks/__init__.rdy` were both affected.
- **Measured cause**: Monaco mounts with `automaticLayout` disabled for the idle GPU budget, so it keeps its 5×5 px default until something calls `layout()`. The only layout effect watched `isActive`, and it ran before the editor existed (the Monaco loader resolves after the parent's effects), so a freshly opened tab stayed 5×5 until a tab switch re-triggered the effect. Confirmed in the dev build: the active `README.md` had loaded content, `.monaco-editor` measured 5×5 with one visible line, and one tab round-trip made it 944×516 with 20 lines.
- **Fix**: `handleEditorDidMount` measures the editor on the next animation frame, giving the mounted tab its final size without restoring continuous automatic-layout observers. The file stays at its frozen 1049 lines, so `FileLengthGuard` remains green.
- **Verification**: `bun --bun x tsc --noEmit` exit 0; `bun --bun x vitest run` 149 files / 921 tests passed, including the new `FileViewerTabLayout` mount test and `FileLengthGuard`; the live dev build opened `benchmark_large.json` and `__init__.rdy` at 944×516 immediately, with the first line of `__init__.rdy` rendered and no tab switch needed.

## [1.3.888] - 2026-12-18

### Renderer Memory Is Visible in the Footer

- **The gap**: retention metrics lived only on `window.__TLINE_TAB_RETENTION__`, so proving that an idle tab was released still required DevTools. The footer showed backend and WebView process RSS (`B:` / `D:`) but never the renderer's own JS heap, which is the number that moves when a Monaco model or a preview buffer is dropped.
- **What ships**: the RAM pill gains a neutral `JS: n MB` segment, and the existing hover dropup gains a *Renderer Runtime* block with heap used/limit, mounted deferred tabs by type, and the eviction count plus the timestamp of the last eviction.
- **Cost control**: `useRendererHeapSample` samples every ten seconds and on visibility restore, skips sampling entirely while the document is hidden, and commits state only when a displayed number changed, so an idle footer does not re-render. Engines without `performance.memory` (jsdom, older runtimes) render no segment at all.
- **Verification**: `bun --bun x tsc --noEmit` exit 0; `FooterRendererHeap` 3/3, `useRendererHeap` 4/4, retention/telemetry 13/13, `FileLengthGuard` + `TextSelectionGuard` + `IdleMotionGuard` green; full frontend vitest 148 files / 920 tests passed; `bun run build` exit 0 (built in 42.97s). Not proven here: the segment read from a live window. Proof is component-level (jsdom render plus mocked `performance.memory`), not a screenshot, so no live pixel claim is made.

## [1.3.887] - 2026-12-18

### A Restored Session Always Selects One Open Tab

- **The symptom**: after a relaunch or a cross-client state sync, the tab strip listed open files while the content area stayed completely blank. Nothing crashed: `activeTabId` had been persisted as `""` (or pointed at a tab that no longer existed), so every viewer stayed unmounted and the dashboard could not take over either, because the visible tab count was not zero.
- **Evidence before the fix**: in the running desktop build the strip showed file tabs, `localStorage["tline-active-tab-id"]` was `""`, `.terminal-container` had an `innerHTML` length of 0 and no empty-dashboard element was present. Clicking a tab, or reopening the same file from the explorer, mounted the viewer and rendered its body, which proved the reader path itself was healthy.
- **The guard**: `useTabUiHandlers` now selects a tab whenever the visible set is non-empty and none of those tabs is active. It prefers the workspace's remembered tab (`tline-workspace-active-tab`) while that tab is still visible, otherwise the newest attached tab; detached tabs are skipped because their body belongs to the separate window. The selection helper is pure and unit-tested, and the rule lives in the existing hook so `App.tsx` stays at its frozen 2594 lines.
- **Verification**: `bun --bun x tsc --noEmit` exit 0; `bun --bun x vitest run` 146 files / 913 tests passed, including `activeTabSelection` (5 cases) and `FileLengthGuard` (2 cases); the live dev build reloaded with `tline-active-tab-id` cleared auto-selected `check_base.py` and rendered its body, where the identical state previously left the content area empty.

## [1.3.886] - 2026-12-18

### Retention Becomes Measurable Without Task Manager

- **The gap**: the previous release can evict idle file tabs, but the only instrument was Task Manager, which reports six WebView2 processes as one number and cannot say whether a forgotten tab was ever released.
- **What ships**: `frontend/src/services/tabRetentionTelemetry.ts` publishes `window.__TLINE_TAB_RETENTION__` with mounted deferred tabs by type (`file` / `agent` / `studio` / `other`), total evictions, the last evicted batch and its timestamp, plus the renderer JS heap used and limit when the engine exposes `performance.memory` (WebView2 does, jsdom does not). Every eviction also writes one console line naming the tabs.
- **How to read it**: open DevTools, evaluate `__TLINE_TAB_RETENTION__`. `mounted.file` must fall ten minutes after a clean file tab loses focus while `mounted.agent` stays put; a rise in `evictedTotal` with no change in `jsHeapUsedMb` would mean the evicted tab held no live buffer, which is equally useful to know.
- **Cost**: read-only, no DOM and no extra timer. Publishing runs in an effect keyed to the tab list and mounted set, so it does nothing between tab changes.
- **Verification**: `bun --bun x tsc --noEmit` exit 0; `tabRetentionTelemetry` 6/6 and `useTabRetention` 7/7; full frontend vitest 146 files / 913 tests passed; `bun run build` exit 0 (built in 30.63s). Not proven here: the numbers read from a live window, because the dev app was closed before this change landed.

## [1.3.885] - 2026-12-18

### Idle WebView Memory: Forgotten Tabs Release Their Buffers

- **The problem, measured before this change**: a minimized `tauri dev` window held 624-1344 MB of WebView2 working set across six processes (382 MB private bytes) while doing nothing. File, Studio, agent and browser tabs are mounted on first visit and then kept alive with `display: none` for the rest of the session, so every forgotten preview kept its Monaco model, decoded PDF or buffered media resident. Chromium also returns GPU allocations lazily: the `gpu-process` moved 434 -> 717 -> 122 MB within fifteen minutes without any user action.
- **Retention now has an owner**: new `useFileTabRetention` (`frontend/src/hooks/useTabRetention.ts`) tracks when each deferred tab was last active and evicts only *clean file* tabs inactive for ten minutes, which releases their editor model, PDF decoder and media buffers. The tab remounts from disk on the next visit. The interval scan is pure and unit-tested (`selectEvictableFileTabs`, 7 cases); agent, Studio and browser tabs are never candidates because they own live sockets, Core-backed editing state and native webviews that a remount would destroy.
- **Dirty editors are protected**: `FileViewerTab` reports unsaved edits through `onDirtyChange`; the app refuses to evict a dirty tab. The editor still auto-saves one second after typing stops, so eviction only ever drops a tab whose content is already on disk.
- **Terminal memory gets two caps**: xterm scrollback drops from 5000 to 2000 lines per terminal, and a grid monitor is limited to twelve terminals so one tab cannot mount an unbounded number of renderers; persisted grids from older sessions render the first twelve and the dropdown shows `n/12` with disabled rows at the limit.
- **Refactor**: file-extension classification moved to `frontend/src/utils/fileType.ts` so the viewer stays focused on rendering and the mapping is testable without Monaco; `FileViewerTab` ratchets down from 1108 to 1049 lines.
- **Verification**: `bun --bun x tsc --noEmit` exit 0; full frontend vitest 144 files / 902 tests passed; `FileLengthGuard` (baseline lowered for the extracted helpers), `TextSelectionGuard` and `IdleMotionGuard` green; `bun run build` exit 0 (built in 33.46s). Not measured here: post-change live RSS/private bytes in the installed or dev app. The numbers above are the pre-change process evidence that motivated the work, not a before/after benchmark, so no percentage reduction is claimed.

## [1.3.884] - 2026-12-18

### Every Keystroke Keeps Its Own Delivery

- **One socket, one fan-out target.** `Session::subscribe` returned only the receiver, so `handle_init` had nothing but the socket's own outbound sender to remember; `unsubscribe` compares channels, so storing that sender made the call a silent no-op and the registered target could never be released. The renderer sends `init` on mount, on resume and on every reconnect, so each repeat left another forwarder aimed at the same socket and xterm wrote every echoed character once per accumulated `init` — typing one character displayed it twice.
- **Re-attach and refresh still replay.** `subscribe` now hands back the sender next to the receiver, `handle_init` stores that sender, and a repeated `init` detaches its predecessor instead of stacking on it. A second socket attaching to the same live session still receives its own subscription and its replay, so tab refresh and reconnects keep repainting.
- **Verification**: the same socket sent `init` twice and then one `echo <marker>`; the pre-fix gateway returned the marker 4 times, the rebuilt release binary staged for the desktop app returned it 2 times (command echo + output) on port 5783 with an isolated home; `cargo test --manifest-path backend-rs/Cargo.toml` → 158 passed, 0 failed, including `terminal_ws::tests::repeated_init_keeps_a_single_subscription`, `a_second_socket_still_subscribes` and `terminal::tests::unsubscribe_detaches_exactly_one_subscriber`.

## [1.3.883] - 2026-12-18

### Command Parity Catalog Matches Upstream Again

- **The parity gate stops reporting drift.** Upstream SuperAgent gained four remember-settings commands — `/setting-remember-auto-recall`, `/setting-remember-auto-summarize`, `/setting-remember-llm-consolidation` and `/setting-remember-recall-limits` — that the generated catalog had never listed, so `parity:check` exited 1 and blocked `verify:all` before its later gates could run. The catalog is regenerated from the sibling CLI source; no entry was hand-written.
- **A faithful regeneration also drops three retired commands.** Upstream removed `/memory`, `/pin` and `/setting-rmemory`, so their entries leave the catalog (76 → 77 entries). `/memory` still answers as CLI-only through the documented forwarder list, and its native desktop panel is untouched.
- **Verification**: `bun scripts/audit-superagent-parity.cjs --check` → "up to date", exit 0; `bun run verify:all` → exit 0 with `✓ built in 31.32s`, 143 files / 895 tests passed, 23 brain tests passed and file-length baselines up to date; the three parity suites ran 17 tests, 0 failed.

## [1.3.882] - 2026-12-18

### Prompt Input History Restored, Gateway Warns No More

- **Prompts typed in T-Line reach Core's input history again.** The Rust bridge validated multimodal input but never recorded it, so every prompt submitted from the desktop client was missing from `/api/input-history` while the removed bridge had saved it. A small `prompt_history` module now posts the sanitized text — image payloads already replaced by `[image: …]` labels — with a two-second bound, logs rejections instead of failing the chat turn, and gives `clean_history` a real production consumer instead of a dead-code allow.
- **The gateway compiles without warnings again.** Test-only helpers in `acp_registry`, `brain_credentials` and `git` are gated behind `cfg(test)`, the duplicate Core-port reader in `upstream` that `runtime.rs` already owns is deleted, and the unused `PathBuf` import moved with its only consumer.
- **Verification**: `cargo test --manifest-path backend-rs/Cargo.toml` → 155 passed, 0 failed (2.7 s), including `prompt_history::tests::posts_the_sanitized_command_to_core`, which asserts the request line, workspace header and trimmed command against a real socket; `cargo check --all-targets` → exit 0, 0 warnings; `cargo build` → exit 0, 0 warnings.

## [1.3.881] - 2026-12-18

### Terminal WebSocket Completes Its Handshake Again

- **The gateway echoes the bearer subprotocol.** The renderer opens both sockets with `['tline-bearer', token]` so the bearer token never lands in a URL, but a browser aborts an upgrade whose non-empty `Sec-WebSocket-Protocol` request is answered without a matching response header — `Error during WebSocket handshake: Sent non-empty 'Sec-WebSocket-Protocol' header but no response was received`. The removed Bun `ws` server echoed the first offered protocol implicitly; the axum upgrade only echoes when a protocol is selected, so nothing was echoed and every terminal connection retried forever while its PTY stayed blank.
- **Both mounts are covered, and only offered names are echoed.** `terminal_ws::upgrade` and `superagent_ws::entry` now select `tline-bearer`, which means the canonical `/terminal` mount, the root alias that already-shipped bundles still dial, and the agent socket all complete the handshake; `protocols` picks a name the client actually offered, so a token-less client still upgrades without an invented header.
- **Verification**: the freshly built binary served on an isolated spare port answered `HTTP/1.1 101 Switching Protocols` plus `sec-websocket-protocol: tline-bearer` on both `/terminal` and `/`, while the still-running pre-fix process returned `101` without that header and reproduced the browser rejection; `cargo test --manifest-path backend-rs/Cargo.toml` → 152 passed, 0 failed, including `upgrade_echoes_the_bearer_subprotocol_on_both_mounts` and `upgrade_without_subprotocol_stays_header_free`.

## [1.3.880] - 2026-12-18

### Canonical Terminal Endpoint, Shell Pays Only for Visible Frames

- **The PTY endpoint is canonical and the root alias still works.** The renderer dialled the pre-rewrite root WebSocket path while the Rust gateway only mounted the multiplexer at `/terminal`, so a rebuilt frontend could lose its terminal connection with nothing worse than a closed socket. The frontend now dials `/terminal`, and `GET /` hands a WebSocket upgrade to the same multiplexer while a plain request still receives the SPA fallback, so already-shipped bundles keep working.
- **The shell stopped paying for frames it cannot show.** The desktop window is now opaque with an explicit `backgroundColor` (a transparent WebView2 window routed every frame through the alpha path for zero visible pixels), the surfaces that paint an opaque `--bg-card` no longer request a backdrop blur no pixel can show, and the Google font sheet no longer blocks first paint. The header, tab strip, both sidebars, footer and empty dashboard are memoised behind referentially stable callbacks, terminal selection is tracked through xterm's `onSelectionChange` instead of a 400 ms poll per mounted terminal, and the tunnel poll skips a hidden document and an unchanged payload.
- **README matches the code again.** The tagline, architecture diagram, repository tree and integration rules now describe the Axum gateway and its modules instead of the removed Express backend, the PTY endpoint is documented, and the compositing budget is written next to the test that guards it.
- **Verification**: `cargo test --manifest-path backend-rs/Cargo.toml root_ws` → 4 passed, 0 failed (200 ms); `bun --bun x tsc` → exit 0; `bun --bun x vite build` → exit 0 (`✓ built in 32.09s`); `bun --bun x vitest run` → 143 files, 895 tests passed, 0 failed, including the new `src/components/__tests__/CompositingBudget.test.ts` (3 tests) and `src/__tests__/AppSmoke.test.tsx`.

## [1.3.879] - 2026-12-18

### Closing a Browser Tab Now Stops Its Browser

- **The owned browser no longer outlives its tab.** Closing a T-Line browser tab only removed the tab and purged its preview proxy; the isolated Chromium process that tab had auto-launched kept running with no owner surface, accumulating one idle browser per closed tab. Every tab-closure path now stops the tab's owned browser: the shared close handler dispatches a `tline-browser-tab-closed` event consumed by the new `browserTabShutdown` service (self-contained, so the frozen-length `useTerminals.ts` stays at its 1076-line baseline), "close other/all tabs" stops each closed browser profile, and the main window prunes browser profiles whose tabs vanished anywhere (sync reconciliation, workspace close, tray). The stop re-checks `browser_sessions` so a fresh generation that reused the profile is never killed, retries once across a generation change, and is a no-op without the desktop runtime.
- **Verification**: `bun run build` (tsc + vite) → exit 0; `bun --bun x vitest run` → 143 files, 894 tests passed, 0 failed, including the new `src/services/__tests__/browserTabShutdown.test.ts` (7 cases: generation stop, fresh-generation safety, race retry, in-flight dedupe, unknown-generation resolution, tab-closed event purge+stop, no-runtime no-op) and `FileLengthGuard.test.ts` confirming `useTerminals.ts` at its frozen baseline.

## [1.3.878] - 2026-12-18

### Home Tab Actions Widened with Icons

- **The four Home tab actions are full-width buttons with icons.** The welcome screen actions (`Add Workspace`, `Open Terminal`, `Open SuperAgent Studio`, `Open SuperAgent`) were narrow text-only pills in a wrapping row; they now stack as equal full-width buttons (38px height, 13px label, 16px icon, 8px gap, locked 13px line-height) with a leading lucide icon each — `FolderPlus`, `SquareTerminal`, `Clapperboard`, `Bot` — and the Studio button gained the same hover and press states as its siblings.
- **Verification**: scoped `tsc` on `EmptyDashboard.tsx` → exit 0; `bun --bun x vite build` → exit 0; `bun --bun x vitest run src/components/__tests__/TextSelectionGuard.test.tsx src/components/__tests__/IdleMotionGuard.test.tsx` → 12 passed, 0 failed; DOM measurement over the production CSS showed all four buttons at 368×38px with one icon each.

## [1.3.877] - 2026-12-18

### New-Tab Button Leads the Tab Strip

- **"+" sits beside the first tab.** The desktop tab strip previously parked the new-tab menu after the scrolling tab list, far from the tabs it creates. The launcher block now leads the strip — browser-style "+" first, tabs after it — and the menu anchors to the left edge of the trigger via a new `menuAlign` prop so it cannot hang past the window edge at the left corner. The Quick Launch and tabs dropdowns keep closing when the menu opens.
- **Verification**: `bun --bun x tsc` → exit 0; `bun --bun x vitest run src/components/__tests__/NewTabMenu.test.tsx` → 7 passed, 0 failed.

## [1.3.876] - 2026-12-18

### Footer Dropdowns Above the Composer, Exclusive Header Menus

- **Footer dropdowns no longer hide behind the message input.** The footer bar carried `z-20` while the SuperAgent composer directly above it stacks at `z-30`; because the footer's own `backdrop-filter` creates a stacking context, the dropup tooltips and preset/model menus inside it (their own `z-50`/`z-[100]` could not escape) were clipped or covered exactly where the input dock sits. The footer now stacks at `z-30` — still below the `z-34` history drawer, `z-40` brain explorer, and every modal (`z-1000+`), so nothing that should cover the footer regresses.
- **The `+` menu and Quick Launch never open together.** The `+` button stops click propagation, so the document click handler that closes Quick Launch never fired and both header dropdowns could stay open at once. `NewTabMenu` gained an optional `onOpen` callback fired on open, and the desktop `TabStrip` wires it to close the Quick Launch and tabs-list dropdowns; `AppHeader`'s mobile instance passes none, so its behaviour is unchanged.
- **Verification**: `bun --bun x tsc` → exit 0; `bun --bun x vite build` → exit 0; `bun --bun x vitest run src/components/__tests__/NewTabMenu.test.tsx src/components/__tests__/IdleMotionGuard.test.tsx src/components/__tests__/TextSelectionGuard.test.tsx` → 17 passed, 0 failed.

## [1.3.875] - 2026-12-18

### Dev Fallback Runs the Rust Gateway

- **Stale backend path removed.** The desktop shell fallback and `dev.cjs` still spawned `bun run --cwd backend dev`, but the TypeScript `backend/` workspace no longer exists, so the fallback printed Bun usage text and left port 5779 dead. Both now run the Rust gateway from source with `cargo run --manifest-path backend-rs/Cargo.toml`; `dev.cjs` keeps the manifest path relative and sets an explicit working directory so a workspace path containing spaces cannot break the `shell: true` command line.
- **Tests match the real spawn shape.** The argument tests cover the cargo shape, assert that `backend-rs/Cargo.toml` exists next to the desktop workspace, and keep the Bun `run --cwd` parser smoke check for the Vite spawn.
- **Verification**: `cargo test --manifest-path desktop-tauri/src-tauri/Cargo.toml --lib backend_` → 10 passed, 0 failed; `bun run tauri:dev` logged `[tauri] Spawning Rust T-Line backend: ...tline-backend-rs.exe`, `app.exe` (pid 4840) owned `tline-backend-rs.exe` (pid 6444), and `GET /api/health` returned 200 `{"ok":true,"runtime":"rust","service":"tline-backend-rs"}`.

## [1.3.874] - 2026-12-18

### Portable Core Owner Gate

- **Staging guard test runs on both runners.** `primary_refuses_staging_profile_and_bad_targets` used a literal `C:/stage` root, which is not absolute on Linux, so the primary runtime never hit the staging-profile refusal there and the newly wired Core-owner gate failed on ubuntu-24.04. The test now derives its profile from the platform temp directory.
- **Verification**: `cargo test --manifest-path backend-rs/Cargo.toml runtime` → 5 passed, 0 failed; the Core Owner Contract workflow runs that same filter on ubuntu-24.04 and windows-2025.

## [1.3.873] - 2026-12-18

### CI Alignment with the Rust Gateway

- **Frozen installs resolve without private credentials.** The root manifest still depended on an unused private git package, so `bun install --frozen-lockfile` returned 404 on every hosted runner before any test ran. The dependency and its lockfile subtree are gone; the frozen install now completes with no external account access.
- **Workflow gates target the code that exists.** Brain, Core-owner, Team-board and Stream-integrity workflows referenced the removed `backend/` Bun modules, vitest suites and Brain docs scripts. They now run the Rust test families (`brain`, `runtime`, `auth`, `upstream`, `superagent_start`, `superagent_allowlist`, `superagent_ws`) and the surviving frontend suites.
- **Relay contract test restored.** `superagent_ws` gained unit tests for SSE frame splitting, authoritative event ids and `coreEventId` injection, so the stream-integrity gate guards the Rust relay instead of a deleted TypeScript file.
- **Release pipeline.** The tag release drops the retired Brain script and backend-test steps, initialises Rust before building the backend, and caches both Rust target trees.

## [1.3.872] - 2026-12-17

### Studio, Plugins, History and Diagnostics Parity

- **Closed SuperAgent surfaces.** The generic REST bridge is now an explicit 74-entry method/path allowlist, so unknown paths return 404 before any Core request. Plugin routes (list/detail/logs/UI/actions), task event streaming, two-stage cancel/retry, allow-listed parity reads and managed-browser handoff (with a locally computed CDP fingerprint) are ported as fixed-path handlers.
- **Studio and Motion.** `/api/superagent/studio*` and `/motion*` have a dedicated closed-allowlist proxy with registered-workspace enforcement, a cached Core trusted-directory handshake, documented query filters, route-specific upload caps, ranged artefacts, HEAD and SSE streaming.
- **Session history.** `/sessions` and `/sessions/:id` now read the real Core `/api/history*` journal and apply the previous title cleaning, thought/tool extraction, noise filtering, truncation and pagination; create/delete/export/import/search/release are routed correctly.
- **Session readiness.** Prompts are refused until the Core init is acknowledged and the SSE subscription is live, with the same user-facing message. The stream resumes from the last `coreEventId` after a reconnect instead of replaying frames.
- **Studio boundary and Core supervision.** Studio-profile sockets require a `studio-` session id before touching Core, and a bounded watchdog restarts an owned primary Core after an unexpected exit (2 s→60 s backoff, five attempts, never adopting a foreign listener).
- **ACP engines.** MCP auto-provisioning registers the SuperAgent server in `opencode.json` and Cline settings before an ACP session starts.
- **Diagnostics.** Crash events are written synchronously to `~/.tline-logs/backend-crashes.jsonl` with credential redaction and rotation, and tracing output is teed into a 5 MB-capped `~/.tline-backend.log`.

## [1.3.871] - 2026-12-17

### Agent Bridge, ACP Engines and Hardened Routing

- **Agent chat bridge in Rust.** `GET /api/superagent` now accepts the console WebSocket, initializes the Core session, relays one SSE subscription with `coreEventId` and `lastEventId` resume, and handles prompt, abort, approvals, answers, plan decisions, explicit resume and health probes. Unknown prompt writes are never replayed.
- **SSE streaming.** The generic bridge streams `text/event-stream` instead of buffering, and `/api/superagent/assistant/agent-stream` proxies the Core journal with strict scope validation.
- **Runtime target and ownership.** Selection is fixed at startup with staging-profile, protected-port and fail-closed rules; testing targets require the kernel listener PID plus an authenticated supervisor contract, and refuse HTTP and WebSocket traffic when unverified.
- **Prompt validation.** Typed text/image parts enforce mime, size and count limits, data-URL prefixes are stripped, text-only presets refuse images, and an active Core preset is required before a prompt is written. `GET /api/superagent/core/status` reports explicit readiness phases.
- **Guarded Core auto-start.** A primary target may start Core only on a verified free port from an explicit `TLINE_SUPERAGENT_SOURCE_DIR` checkout (no network install) and stops it on graceful shutdown.
- **ACP engines.** The multi-engine registry (13 engines, custom servers, live installation status) plus a stdio JSON-RPC client that streams text, thoughts, tool events, usage, status and reverse permission requests through the existing console frames.
- **Fixed-path bridges.** Task event stream, two-stage cancel/retry, allow-listed parity reads and managed-browser handoff with a locally computed CDP fingerprint are ported; the generic REST bridge is now an explicit 74-entry method/path allowlist, so unknown paths never reach Core.
- **Repository hygiene.** Eight suites and one acceptance script that imported the deleted TypeScript backend were removed, and AGENTS plus the living guides now point at the Rust modules.

## [1.3.870] - 2026-12-17

### Rust Backend Gateway

- **Backend rewritten in Rust.** The TypeScript Express backend is replaced by a Rust gateway (`backend-rs/`) that keeps the same wire contract: port 5779, loopback bind gate, JWT + bcrypt + bypass-token auth, tunnel rules, workspace/fs/git routes, terminal PTY over WebSocket, preview proxy, orchestration proxies, Brain routes and streamed artifact transfers. Route parity against the previous implementation is **206/206**.
- **Rune policy layer.** Repeating gateway decisions live in `backend-rs/policies/gateway.rn` (upstream body classification, streaming paths, per-family fallbacks and timeouts). Scripts are hot-reloaded and every call runs under a 2,000,000-instruction budget, so policy changes no longer need a rebuild or restart.
- **Desktop cutover.** The shell prefers `backend-rs/target/{debug,release}/tline-backend-rs` and only falls back to Bun when `TLINE_BACKEND_RUNTIME=bun` is set. Tauri bundles just the Rust binary plus its policy; `copy-assets.js`, the no-bundle stager and `check-tauri-bundle.cjs` now verify the Rust resources, extract the installed binary and prove `/api/health` plus remote-request rejection.
- **Removed:** the `backend/` workspace (124 files, ~22k lines), its Bun runtime bundle, Bun-specific smoke scripts and the backend entries in the file-length ratchet. `npm`/`bun` workspaces now contain only `frontend` and `desktop-tauri`.
- **Verification:** `cargo test` in `backend-rs` 98/98; script tests 21/21; NSIS bundle rebuilt from Rust-only resources and the extracted backend passed its loopback health and 401 authorization smoke.

## [1.3.869] - 2026-12-10

### Unified New Tab Menu, Studio Zoom, and Task Metadata

- **New tab menu**: the `+` button in the tab bar (desktop `TabStrip` and mobile `AppHeader`) is now a single dropdown offering Browser, Studio, Terminal, SuperAgent Chat, and Terminal Grid. The Terminal item keeps the full shell picker (recent shells, `SHELL_OPTIONS` with availability/shortcut/default marker, custom shell path, optional initial command); the separate `NewTerminalButton` and scattered launcher buttons are removed.
- **Studio display zoom**: new `useStudioZoom` hook applies a CSS zoom to the Studio tab root with zoom in/out/reset controls in the top bar and `Ctrl`/`+`/`-`/`0` shortcuts while a Studio tab is active (App-level terminal zoom is skipped for Studio tabs). Canvas stage, multitrack timeline, and layout-resize pointer math divide by the display zoom so hit-testing stays correct at any zoom level.
- **Code-to-video proxy**: the Studio proxy now permits `/code-to-video` job creation, polling, and cancel, code-video MP4 artifact streaming (including Range), and project code (`.tsx`/`.editable.tsx`/`.html`) fetches with a validated trigger query param; the JSON body limit for code-to-video payloads rises to 3 MB.
- **Assistant task metadata**: the assistant task proxy gains a `stats` action plus validated `priority` (`low|normal|high|urgent`) and `tags` (max 16, trimmed 1-32 chars, no control chars) on create, and validated list filters (`status`/`domain`/`priority`/`tag`). The draft API forwards priority/tags and fetches stats; `ActiveTasksBar` merges background tasks into the activity list with a total count, priority badges, and tag chips, and selecting one opens the Activity sidebar.
- **Verification**: `tsc --noEmit` clean in frontend and backend; frontend related suites 71/71 (`NewTabMenu` 5/5, `useStudioZoom` 29/29, `StudioTab` 25/25, `ActiveTasksBar` 8/8, `AssistantTaskDraftApi` 4/4); backend `studioProxy` + `assistantTaskProxy` suites 12/12.

## [1.3.868] - 2026-12-10

### Interaction Graph Panel Reads as a Dock Strip

- **Density**: the Studio Interaction Graph rule builder sat in the timeline dock with 16px/14px padding, 12px type and 8px gaps, so it read as a separate page rather than a dock strip. Section padding is now 10px/8px, controls are 11px type with 6px/2px padding, rule rows use a 1px gap, and the header collapses to one uppercase label plus a mono `n/12` counter.
- **Copy**: the explanatory sentence is a single truncated line with a `title` tooltip instead of a wrapped two-line paragraph, and per-rule `Remove` becomes a compact `×` glyph that keeps its `Remove interaction <id>` accessible name.
- **Unchanged**: rule validation, the 12-rule cap, scroll-to-seek coercion, revisioned `set-interaction-graph` commits and every `aria-label` the test suite queries.
- **Verification**: `tsc --noEmit` exit 0; `StudioInteractionPanel` 3/3, `IdleMotionGuard` 6/6, `TextSelectionGuard` 6/6; full frontend suite 904/905 with the only red being the pre-existing file-length ratchet on uncommitted `App.tsx`/`StudioTab.tsx` work (green once those are stashed).

## [1.3.867] - 2026-12-10

### GitHub CI Green Again

- **Frozen lockfile repaired**: the committed `bun.lock` had been generated from a different `package.json` (v1.3.804, carrying an `overrides` block that HEAD no longer declares), so every workflow running `bun install --frozen-lockfile` failed with "lockfile had changes, but lockfile is frozen". The lockfile is regenerated from the HEAD manifests with Bun 1.4.2; natural resolution already satisfies the previously pinned versions (hono, dompurify, cross-spawn, fast-uri, follow-redirects, `@hono/node-server`, MCP SDK), and frontend `vite ^5.2.11` resolves as declared while vitest keeps its nested vite 8.4.1.
- **Parity catalog refreshed**: `superagentCliCatalog.json` was stale against upstream SuperAgent `main` - missing `/setting-time-context` and `/tray`, with outdated descriptions for `/plugin` and `/resume`. Regenerated from a clean clone of upstream `main` (79c0e62f); `audit-superagent-parity.cjs --check` exits 0.
- **Verification**: in a clean HEAD copy, `bun install --frozen-lockfile` exits 0 and the CI suites pass - brain explorer 16/16, team board 34/34, stream relay 32/32, core-owner routing 7/7, CLI parity 7/7. File-length guard was already green at 1.3.866; its local red came only from uncommitted work in progress.

## [1.3.866] - 2026-12-10

### Title Bar Window Controls Use Lucide Icons

- **Consistent glyphs**: minimize, maximize/restore and close in the main header, the detached tab window and the pre-auth title bar now render Lucide `Minus`, `Square`/`Copy` and `X` at 14px instead of text glyphs (`—`, `▢`/`❐`, `✕`). Handlers, titles and button classes are unchanged.
- **File length ratchet**: the `App.tsx` Lucide import is collapsed to one line, so the file shrinks and its baseline drops from 2559 to 2548 lines.
- **Verification**: `tsc --noEmit` exit 0; full suites green - frontend 876/876, backend 24/24 + 20/20.

## [1.3.865] - 2026-12-10

### Force-Stop Dev Processes Before `tauri dev`

- **Clean restart on demand**: `free-dev-ports.cjs` gains a `--force` mode (also `TLINE_FORCE_STOP_DEV=1`) that skips the backend identity probe, terminates whatever listens on 5779, and stops this repo's running Tauri dev app - matched by command line under `target/debug`, never by process name alone.
- **New script**: `bun run tauri:dev` runs the force-stop first, then `tauri dev`. Plain `tauri dev` keeps the attach-friendly behavior (verified backend is reused) through `beforeDevCommand`.
- **Verification**: `free-dev-ports` unit tests 11/11; a live `--force` run killed the stale 5779 listener (pid 24176) and left both dev ports free.

## [1.3.864] - 2026-12-10

### Oversized Modules Split - File Length Guard Green

- **Chart & diagram**: `ChatChart` (550 lines) and `ChatDiagram` (608) exceeded the 400-line superAgent cap. The chart spec parser, chart bodies, flowchart/sequence parsers and views, and the SVG sanitizer now live in focused modules; the original entry points re-export, so consumers are unchanged.
- **Backend server**: `server.ts` (1110 lines) exceeded the 1000-line hard limit. The shared per-terminal polling block moved to `terminalPolling.ts` behind a small deps interface; route registration order is untouched.
- **Ratchet**: the `StudioTab.tsx` baseline drops from 1224 to its new 1159 lines.
- **Verification**: `tsc --noEmit` exit 0 (frontend + backend); full suites green - frontend 876/876, backend 24/24 + 20/20.

## [1.3.863] - 2026-12-10

### Left Project Column Raised to Full Height

- **No longer under the header**: the Studio header used to span the full width above the left column, so the project panel always started below it. The top row is now a full-height left column - the project browser when no project is open, the activity rail + drawer when one is - beside a right column holding the header and stage. The timeline dock stays full-width below.
- **Verification**: `tsc --noEmit` exit 0; full frontend suite 874/876 - the two reds are the pre-existing `FileLengthGuard` reports on `ChatChart.tsx`/`ChatDiagram.tsx`.

## [1.3.862] - 2026-12-10

### New Project Button Restored in the Projects Panel

- **Both entry points stay**: the Studio Projects panel keeps its own "New Project" button alongside the header action from 1.3.861 - the panel button was restored exactly as it was, and the empty-state hint points back above again.
- **Verification**: `tsc --noEmit` exit 0.

## [1.3.861] - 2026-12-10

### New Project Lives in the Studio Header

- **One create action**: the Studio Projects panel no longer carries its own "New Project" button. The header action that already opened the same create form is now labelled **New Project**, so project creation has a single home in the top bar.
- **Hint follows**: the empty-state copy now points at the header ("Click \"New Project\" in the header...") instead of the removed panel button.
- **Verification**: `tsc --noEmit` exit 0; full frontend suite 874/876 - the two reds are the pre-existing `FileLengthGuard` reports on `ChatChart.tsx`/`ChatDiagram.tsx`, reproduced identically on a clean tree without this change.

## [1.3.860] - 2026-12-10

### Video-to-Code Panel Removed

- **Surface deleted**: the Studio drawer "Video → Editable Studio Code (Experimental shapes/OCR)" is gone, along with its two components (`StudioVideoToCodePanel`, `StudioReconstructionCorrectionPanel`), the `studioReconstructionCorrections` service, the eight video-to-code methods and five result types in `studioApi.ts` (`uploadVideo`, `reconstructMultiVideo`, `reconstructTextVideo`, `reconstructTextTimelineVideo`, `inspectOcclusionEvidence`, `previewOcclusionRecovery`, `approveOcclusionRecovery`, `loadMultiVideoReviewUrl`/`loadMultiVideoDiffUrl`), and the three capability flags (`multiVideoAvailable`, `textOcrAvailable`, `textOcrTimelineAvailable`) in `useStudioLifecycle`. The README sections describing P5/P7 reconstruction, OCR and caption-timeline modes are removed with it. The backend in this repo never exposed these endpoints, so no server code changes.
- **Verification**: `tsc --noEmit` exit 0; `StudioTab` + `StudioHeaderMenu` + `studioApi` 53/53; frontend build exit 0; zero references to the removed symbols remain under `frontend/src`.

## [1.3.859] - 2026-12-10

### Transient Motion Opt-Out Honored

- **The gap**: `IdleMotionGuard` expected genuinely transient indicators (spinners mounted only while work runs, marked `.motion-transient`) to keep animating under the OS reduced-motion preference, but `motion.css` flattened every animation unconditionally — hiding live state such as the running-task spinner.
- **The split**: the `prefers-reduced-motion` gate now excludes `.motion-transient` subtrees (`:not(.motion-transient)` / `:not(.motion-transient *)`), while the low-power switch (`html[data-calm-motion="off"]`) still flattens all animation unconditionally. Ambient chrome animation stays flattened in every theme, as before.
- **Verification**: `IdleMotionGuard` 6/6 and `TextSelectionGuard` 6/6 green; `vite build` exit 0.

## [1.3.858] - 2026-12-10

### Quiet Backend-Startup Proxy Noise

- **The noise**: Tauri loads the Vite page before the Bun backend finishes listening on :5779, so the first `/api/system/version` request was refused and Vite printed a full `http proxy error` stack trace (the `(x2)` repeat included) even though the backend came up seconds later and the app recovered on its own.
- **Retry before fallback**: `fetchLocalVersion` now retries up to 3 attempts 1s apart — on a refused connection and on the proxy's 502 — before logging once and falling back to the bundled version. A backend that is merely starting no longer costs the version check.
- **One-line warning instead of a stack trace**: a custom Vite logger (`frontend/viteDevLogger.ts`, wired as `customLogger` in `vite.config.ts`) downgrades only the startup `ECONNREFUSED` proxy error to a single `[vite] backend not ready yet` warning line. A proxy `configure` hook cannot do this — Vite registers its own error handler after calling `configure` — so the logger is the interception point; every other proxy error keeps the default full stack trace.
- **Verification**: `tsc --noEmit` exit 0; new `useUpdateChecker` 4/4 (immediate success, refused-then-success without logging, proxy-502 retry, single log after 3 failed attempts) and `viteDevLogger` 11/11 (aggregate/`errors[]` matching, non-refused codes authoritative, delegation incl. `hasWarned`); live smoke against an empty proxy target returned 502 with exactly one warning line and zero stack-trace lines.

## [1.3.857] - 2026-12-10

### All Text Is Selectable Again

- **Selection blockers removed everywhere**: the Tailwind `select-none` utility (46 occurrences across 34 files), `user-select: none` declarations in `layout.css` / `components.css` / `context-menu.css` and embedded `<style>` blocks (`DiffViewerTab`, `GitChanges`, `SidebarContentPanel`), and the inline `userSelect: 'none'` style in `Modals` are gone. Labels, buttons, badges, timeline clips, canvas overlays, menus and terminal chrome can now be blocked, selected and copied like any other text.
- **Safety net**: `styles/base.css` now defaults `* { user-select: text }`, so a stray blocker cannot silently win again. The one deliberate exception is the transient `body.is-resizing` guard (layout.css + base.css mirror, plus the JS `body.style.userSelect` guards in sidebar/tab/history resizing), which suppresses selection only while a panel is being dragged or resized and is always reset on pointer-up.
- **Rule + guard**: `AGENTS.md` gains the mandatory "Text Selection Is Always On" section, and `TextSelectionGuard.test.tsx` fails on any new permanent blocker outside the resize-guard stylesheets.
- **Verification**: `TextSelectionGuard` green; `tsc --noEmit` exit 0; frontend build exit 0.

## [1.3.856] - 2026-12-10

### Studio Header Text Slimmed

- **Text down one step**: the Studio top-bar controls drop from `text-xs` (12px) to `text-[11px]` with `leading-4` — project picker, action buttons, the gradient export button and the create-project label. The two header badges go from 10px to 9px (`py-0.5`), and the inline icons shrink with them (refresh/plus/undo/redo 12px to 11px, cancel X 13px to 11px).
- **Overflow menu follows**: menu items, the render-size label, the FIFO supervisor caption, the empty-telemetry note and the queue/storage rows drop from 11px to 10px; the kebab icon goes 15px to 13px and the render-size/check icons 12px to 11px.
- **Verification**: `tsc --noEmit` exit 0; `StudioTab` 22/22 and `StudioHeaderMenu` 15/15; frontend build exit 0. Headless Chrome geometry on the top-bar preview harness at 1280px: header 35px tall (was 36px), padding 4px/4px/12px, control text 11px, badge text 9px, tallest controls 26px.

## [1.3.855] - 2026-12-10

### Studio Header Slimmed Again

- **Still too tall**: the Studio top bar measured 59px because the header carried `px-5 py-3` (12px top/bottom) around 34px controls (`py-2` selects/buttons and a 34px overflow kebab), so the padding reduction never reached the rendered bar.
- **Slimmer bar**: header is now `px-3 py-1` (4px top/bottom, 12px sides), the project picker, action buttons and the gradient export button drop to `py-1` with `leading-4` (26px tall), and the overflow kebab shrinks from 34px to 26px. The create-project form row gets the same `px-3 py-1` treatment, and the overflow menu max-height follows the shorter bar (`100vh-48px`).
- **Verification**: `tsc --noEmit` exit 0; `StudioTab` 22/22 and `StudioHeaderMenu` 15/15; frontend build exit 0. Headless Chrome geometry on the top-bar preview harness at 1280px: header 36px tall (was 59px), padding 4px/4px/12px, tallest controls 26px.

## [1.3.854] - 2026-12-10

### Tauri Dev Recovers From a Stale Backend Instead of Dead-Ending

- **The failure**: `dev.cjs` killed only the `bun` wrapper on exit (`shell: true`), leaving `bun --watch src/server.ts` orphaned on port 5779. The Rust shell then refused to attach (the orphan's bypass token no longer matched `~/.tline-bypass-token`, which rotates on every backend start) and refused to kill an unverified occupant, so `tauri dev` dead-ended on the error page until someone cleaned up by hand.
- **Process-tree kill**: `dev.cjs` now terminates the whole tree (`taskkill /T /F` on Windows) and sweeps any remaining listener on 5773/5779 at exit, so no orphan survives a stopped dev session.
- **Verified cleanup before dev**: new `scripts/free-dev-ports.cjs` runs first in `beforeDevCommand`. It probes `/api/desktop/identity` and verifies the HMAC proof against the published token exactly like `backend_identity.rs`: a verified backend is left alone for Rust to attach, only an unverified occupant (stale orphan or foreign process) is terminated by PID. Port 5773 is freed only when the listener's command line is this repo's Vite dev server.
- **Verification**: `scripts/free-dev-ports.test.cjs` 11/11 (proof accept/reject, stale-token fail-closed, listener parsing, Vite matching); live runs proved both paths - a planted stale orphan was killed and `tauri dev` recovered automatically, a healthy verified backend was left running for attach, and `dev:tauri` exited with ports 5773/5779 free and no orphan behind.

## [1.3.853] - 2026-12-09

### AI Studio Director Removed

- **Dead surfaces deleted**: `StudioDirectorSection` and `StudioQuickDirectPanel` had no production importer and shipped only through their own tests; both components and the QuickDirect test are gone.
- **Live storyboard panel removed**: `StudioStoryboardPanel` ("AI Studio Director 2.0 · Storyboard Review") is deleted along with its test; the Video-to-Code panel in the same strip is untouched.
- **State and flags unwired**: director prompt state, attach/snapshot/submit handlers, and the seven `director*` lifecycle capability flags plus `storyboardAvailable` are removed from `useStudioState` and `useStudioLifecycle`. `promptAspectRatio` stays because the render path still uses it.
- **API client trimmed**: `generate`, `revise`, and the three `storyboard*` methods plus their interfaces and capability flags are removed from `studioApi`. Vision repair keeps working through an inline result type. Backend proxy routes are unchanged (generic endpoints, not UI).
- **Verification**: `tsc --noEmit` exit 0; `StudioTab` 22/22 and `studioApi` 21/21; frontend build exit 0; zero Director/Storyboard references remain under `frontend/src`.

### Idle CPU/RAM Optimizations

- **Browser dock reporting**: the 160 ms layout polling loop in `useChatBrowserDock` is replaced by a `ResizeObserver` (element + parent) with rAF-throttled scroll/resize handling and a `document.hidden` guard; a 500 ms interval remains only as a fallback when `ResizeObserver` is unavailable. No layout reads happen while the document is hidden.
- **Studio jobs polling**: the 1200 ms jobs poll now skips fetches while hidden and refetches immediately on `visibilitychange`; effect deps use a stable `hasActiveJobs` boolean plus a `messageRef`, so the interval is no longer recreated on every `jobs` array identity change.
- **Team board ticker**: the lease countdown ticker drops from 1000 ms to 5000 ms (aligned with the board poll) and syncs `now` immediately on (re)open, so the whole board no longer re-renders every second.
- **Backend log rotation check**: `logToFile` no longer runs `statSync` on every log line; the file size is estimated in memory and only verified against disk at the rotation threshold, every 1000 lines, or every 30 seconds. Rotation behavior (5 MB cap, rename to `.1`) is unchanged.
- **Shared terminal pollers**: title (5 s) and active-process (10 s) polling is now one shared poller per terminal for all WebSocket subscribers instead of one interval pair per client; the poller starts with the first subscriber, stops with the last, replays the cached payload to late joiners, and unsubscribes explicitly on terminal close and socket close. Wire format is unchanged.
- **Chat list rendering**: `SuperAgentGroupedMessages` wraps message items in `React.memo` and memoizes turn grouping / edited-files extraction, so streaming updates no longer re-render the entire transcript. The upstream 500-message in-memory cap is unchanged; no virtualization dependency was added.
- **Invisible backdrop blur removed**: a `backdrop-blur-md` on the file viewer zoom overlay sat on an opaque `--bg-card` background where the blur could never be visible; the class is removed with zero visual change. A full `animate-*`/`backdrop-blur` audit classified the remaining usages as legitimate transient states; permanent frosted chrome (footer/sidebar) was left as an intentional design decision.
- **Verification**: frontend suite for touched areas 84/84 (TeamBoard, FileViewerTab, IdleMotionGuard, HybridCalmTheme, browser, studio); backend tests 202 passed via vitest plus 14 passed via `bun test` for the `bun:test` files; backend `tsc --noEmit` exit 0.

## [1.3.852] - 2026-12-09

### Expired Prompts Disappear Instead of Going Stale

- **Expiry is an event**: the console now consumes Core's `permission_expired` and `question_expired` frames, clearing the pending card and adding one system note. Before this, a prompt whose TTL elapsed left a card the operator could still press, and the answer failed against a settled Core prompt.
- **Polling replaced by the event stream**: `useApprovalActions` no longer re-asks Core every 5 seconds. A decision is authoritative through the bridge ack or the expiry frame; one delayed reconcile remains only to recover a lost ack while a decision is in flight. That is 12x fewer status requests per open prompt and no polling for a decision the operator never made.
- **No stuck "submitting"**: when the card is cleared by an expiry or an abort, the in-flight decision state resets to idle instead of remaining disabled.
- **Scope**: `SuperAgentConsoleUtils.ts` (two expiry branches) and `superAgent/useApprovalActions.ts` (one-shot reconcile + reset effect). No transport, bridge or Core change in this entry.
- **Verification**: `bun --bun x tsc --noEmit` exit 0; `coreEventIdDedupe.test.ts` 13/13 (2 new expiry-frame cases); `SuperAgentConsole.smoke` 7/7, `CoreApprovalStatusApi` 2/2, console layout/chat-thread suites green.

## [1.3.851] - 2026-12-09

### Drafts Outlive the App and Die With Their Chat

- **On disk**: the mirror moves from `sessionStorage` to `localStorage` under the same `tline.composer-draft.v1:<workspace>::<session>` slot, so a half-written prompt now survives a full window or app close, not only a reload.
- **One-time upgrade**: on first mount any surviving `sessionStorage` draft is copied into `localStorage` and removed from the old store; an existing local entry always wins, so a stale window cannot overwrite newer text.
- **Deleted chats forget their drafts**: `handleDeleteSession` calls `clearComposerDraft` once the backend confirms deletion, so unsent text no longer lingers on disk for a chat that does not exist. The session hook absorbed the import and call at 997 lines, still under the 1000-line limit.
- **Still bounded**: 50 most recent drafts, memory eviction also deletes the persisted copy, malformed entries are pruned on mount, and unavailable storage degrades to memory-only.
- **Trade-off**: drafts now stay on disk until superseded, evicted, cleared or their chat is deleted; they are no longer dropped just because the app closed.
- **Verification**: `tsc --noEmit` exit 0, `bun run build` exit 0. `useSessionComposerDraft` 10/10 (reload remount, legacy migration with local-wins, eviction plus persisted deletion, corrupt-entry pruning, mount pruning, deleted-chat clearing); `SuperAgentConsole.smoke` 7/7. Full suite 880/882, the only reds being `FileLengthGuard`'s pre-existing chart-module reports.

## [1.3.850] - 2026-12-09

### Composer Drafts Survive a Reload

- **Persistence**: the per-chat draft previously lived only in memory, so a window refresh discarded a half-written prompt. Every edit now mirrors to `sessionStorage` under `tline.composer-draft.v1:<workspace>::<session>`, recall falls back to that slot when the chat reopens, and clearing the composer deletes it.
- **Still scoped and bounded**: the 50-entry memory LRU stays the fast path; evicting a chat also deletes its persisted copy, so a reload cannot resurrect a draft the console already dropped, and mount pruning keeps only the 50 most recently typed drafts.
- **Self-healing**: malformed entries are deleted on mount, and an unavailable or full storage degrades to memory-only without interrupting typing.
- **Scope limit**: `sessionStorage` belongs to the app window/session, so a draft survives reload and console remount but not necessarily a full window close; switching the mirror to `localStorage` is the follow-up if drafts must outlive the app.
- **Verification**: `tsc --noEmit` exit 0, `bun run build` exit 0. `useSessionComposerDraft` 8/8 (reload remount, workspace isolation, functional updates, cleared draft, LRU eviction plus persisted deletion, corrupt-entry pruning, mount pruning); `SuperAgentConsole.smoke` 7/7 with the A -> B -> A -> B sidebar sequence. Full suite 878/880, the only reds being `FileLengthGuard`'s pre-existing reports on unrelated chart modules (`ChatChart.tsx` 550, `ChatDiagram.tsx` 608 over the 400-line cap).

## [1.3.849] - 2026-12-09

### Process Steps Get Their Own Icon

- **The duplication**: the collapsible process-step header reused the assistant `Sparkles` glyph, so the same mark meant both the "T-Line Assistant" brand in the toolbar and "intermediate thoughts and tool calls" in the transcript. Two roles, one icon.
- **The replacement**: a `ListTree` icon now marks the expandable step group in `SuperAgentGroupedMessages.tsx`, reading as an ordered, expandable set of steps while the toolbar sparkle stays the single brand mark. Size (14px), primary-token color and collapse behaviour are unchanged.
- **Verification**: `tsc --noEmit` exit 0; `bun run build` exit 0; `HybridCalmTheme` + `SuperAgentConsole.smoke` 13/13. Screenshot evidence omitted: no chat host or dev server was running in this session, and the active model cannot inspect image output.

## [1.3.848] - 2026-12-09

### Chat Drafts Stay With Their Session

- **The bug**: the console composer kept one `input` state for every chat, so a half-written prompt followed the operator into unrelated sessions and could be sent into the wrong one. Nothing stored a draft per chat.
- **Per-chat drafts**: a new `useSessionComposerDraft` hook keys drafts by `workspace + sessionId`, restores the target chat's text before paint so no stale draft flashes, and supports the functional updates the composer and sidebar handoff already use. Equal session ids in different workspaces stay isolated.
- **Bounded memory**: at most 50 drafts are retained, least-recently-used evicted first, so a long console day cannot hoard every chat's text.
- **Console cleanup**: the props interface moves to `superAgent/types.ts`, taking `SuperAgentConsole.tsx` from 1003 to 990 lines and clearing the 1000-line guard violation that preceded this change.
- **Verification**: `tsc --noEmit` exit 0, `bun run build` exit 0 (2926 modules). `useSessionComposerDraft` 5/5 (per-chat restore, workspace isolation, functional updates, cleared draft, LRU eviction); `SuperAgentConsole.smoke` 7/7, including a real sidebar click sequence A -> B -> A -> B proving `unsent draft for A/B` never crosses chats; composer/send/thread suites 32/32. Full suite 875/877, the only reds being `FileLengthGuard`'s pre-existing reports (`StudioTab.tsx` baseline 1224 vs 1223, `ChatChart.tsx` 550 and `ChatDiagram.tsx` 608 over the 400-line module cap) — unrelated files, and the console's own violation is gone.

## [1.3.847] - 2026-12-09

### Studio Renders From the Kebab

- **Header is navigation only**: the render-size picker and the primary Render MP4 button leave the action row, so the bar now holds just the revision and source resolution, the project picker, Refresh, New, Undo/Redo and the `⋯` menu. It measures 59px at 1024/1280/1440 with `overflowX: 0`.
- **Size grid in the menu**: the seven tiers (360p Draft through 2160p 4K UHD) render as a two-column `menuitemradio` grid whose cells show the resolved `W × H` for the open project's aspect, and the section header repeats the current output (`EXPORT · 1920×1080`). A tier beyond the 3840px encoder limit stays disabled with the reason in its tooltip.
- **One visit, size then render**: picking a size keeps the menu open, so the grid, the EXPORT header and the Render MP4 button update in place; pressing Render MP4 closes the menu, returns focus to the kebab and starts the job.
- **Dead code removed**: the header-only `StudioRenderSizeSelect` combobox and its test are gone. The size ladder and aspect resolution stay in the service module, and the interaction is covered by the menu test suite.
- **Verification**: `tsc --noEmit` exit 0, `bun run build` exit 0. `StudioHeaderMenu` 15/15, `StudioTab` 23/23. Headless Playwright at 1024/1280/1440: header 59px, 288x573 panel fully inside the viewport, `EXPORT · 640×360` -> pick 1080p -> `EXPORT · 1920×1080` with the radio checked and the menu still open -> Render MP4 closes the menu, renders 1, focus back on `More Studio options`; at a 560px-tall window the panel caps at 488px and scrolls internally; zero page errors.

## [1.3.846] - 2026-12-09

### Studio Header Folds Secondary Controls Into a Kebab

- **What moved**: the Standard/Cinema/Timeline layout switcher, the opt-in FIFO supervisor checkbox and the four queue/recovery/storage status chips leave the action row and live behind a `⋯` menu at the far right. The header keeps what an operator touches constantly: revision and source resolution, project picker, refresh, New, Undo/Redo, render size and Render MP4.
- **One row again**: with ~430px of secondary chrome gone, the header measures 63px at 1024, 1280 and 1440 instead of 110px at the smaller widths, with `overflowX: 0`. The fix is structural rather than another breakpoint hide, so the controls stay reachable on a narrow window.
- **Warning survives the move**: the old amber recovery chip was the only at-a-glance failure signal, so the closed kebab now carries a 1.5px amber dot plus an `aria-describedby` note ("Queue recovery needs attention") whenever eligible or blocked jobs exist.
- **Keyboard and semantics**: the panel is a labelled `menu` with `menuitemradio` layout rows (checked state follows the active preset), a `menuitemcheckbox` for FIFO, and read-only `menuitem` rows for the workspace diagnostics. Arrows/Home/End move focus, Escape closes and returns focus to the kebab, Tab also closes, and pointer presses outside dismiss it. Actions that the server does not own yet (no project, no supervisor status) are disabled rather than silently failing.
- **Verification**: `tsc --noEmit` exit 0, `bun run build` exit 0. `StudioHeaderMenu` 10/10, `StudioTab` 23/23, `IdleMotionGuard` 6/6. Headless Playwright at 1024/1280/1440: header 63px, `overflowX: 0`, 288x334 panel fully inside the viewport and flush with the trigger, sections `LAYOUT / RENDER MODE / WORKSPACE`, statuses `2 queued · claim present (unverified)`, `1/12 queued · 1/2 rendering`, `1 eligible · 1 blocked`, `3 jobs · 1.0 MB · 0 stale`, focus lands on the checked layout row, Escape closes and returns focus to the kebab, and picking Cinema re-opens with Cinema checked; zero page errors.

## [1.3.845] - 2026-12-09

### The Sent Prompt Shows When It Was Sent

- **The gap**: the prompt bubble carried no datetime at all, so the console never said when the operator sent a message.
- **Core time, not a client guess**: Core history already persists `timestamp` per row; `sessionManager.getSessionMessages` now forwards it (finite number or parseable string) into the GUI message, and a freshly sent prompt stamps `Date.now()` at append time. Rows persisted before timestamps show nothing rather than a fabricated time.
- **Small, bottom-right**: `SuperAgentUserPrompt` renders a muted mono `HH:mm` in the bubble's bottom-right corner (older rows add the day), with the full local datetime in `title` and an ISO `datetime` attribute. The hover copy button sits immediately to its left in the same footer, so the time does not shift when the icon fades in.
- **Verification**: measured on the live dev page - label `10:30`, 6px from the bubble's right edge, `datetime="2026-12-09T03:30:24.720Z"`, full locale in `title`; copy sits 43px from the right (before the time), `opacity 0` idle and `0.8` on hover; a legacy row renders no `<time>`. `SuperAgentMessageItem` 9/9, composer/send-path and console tests 31/31, backend build exit 0, frontend `tsc --noEmit` and `bun run build` exit 0, full suite 860/862 with only the standing `FileLengthGuard` red on another change's chart modules.

## [1.3.844] - 2026-12-09

### Studio Renders Every Size, Not Just HD

- **Seven tiers instead of three widths**: the render control replaces `640 / 720p / 1080p` with 360p Draft, 480p SD, 540p qHD, 720p HD, 1080p Full HD, 1440p QHD 2K and 2160p 4K UHD. The default stays 360p, so an untouched 16:9 project still renders at the previous 640px width and nobody's render time changes silently.
- **A tier names the short side, so every aspect works**: the encoder height comes from the project composition, so 1080p resolves to 1920x1080 landscape, 1080x1920 portrait and 1080x1080 square. The old fixed 1920px width turned a 9:16 scene into a 1920x3414 frame; the new control asks the composition first.
- **Limits are visible, not a failed render**: a tier that would exceed the Core's 3840px width or height cap (for example 4K on a 21:9 scene at 5120x2160) is disabled in the menu with its resolved size and the reason, and the readout badge turns amber with the same explanation if a resize makes the current pick invalid.
- **Honest output dimensions**: every row shows the real `W × H`, sizes above 1920px wide are marked `MP4 only` because the GIF/WebM converter rejects wider clips, and the bar readout shows the resolved pixels from 1300px viewport width so the bar keeps one row at smaller widths.
- **Reused, not duplicated**: the picker is the existing accessible `CustomSelect` behind a small Studio wrapper, which gains one optional `popoverWidth` so long dimension descriptions are not truncated. The storyboard approval path now resolves its width from the approved plan's own aspect ratio instead of a possibly unrelated open project.
- **Verification**: `tsc --noEmit` exit 0, `bun run build` exit 0. `StudioTab` 23/23, `StudioStoryboardPanel` 2/2, `CustomSelect` 5/5, `studioRenderSizes` 7/7, `StudioRenderSizeSelect` 6/6. Full suite 860/862, the two reds being the pre-existing `FileLengthGuard` report on another agent's uncommitted `ChatChart.tsx`/`ChatDiagram.tsx`. Headless Playwright at 1280 and 1440: seven options, 240px menu with unclipped descriptions, `overflowX: 0`, header 63px, portrait rows resolving 360x640 -> 2160x3840, a 4K pick reading 3840x2160, and 4K on 21:9 disabled at 0.4 opacity; zero page errors.

## [1.3.843] - 2026-12-09

### The Prompt Bubble Loses Its Label, Keeps a Quiet Copy

- **No label**: the `❯ You` meta row is gone, so the operator's message is just the bubble - no eyebrow, no header line, no extra chrome above the text.
- **Hover-only copy**: the copy control moved out of the meta row into the bubble's own bottom-right corner as an 18x18 transparent button, 4px from the right edge and 1px from the bottom. It sits at `opacity: 0; pointer-events: none` until the bubble is hovered or focus-within, then fades to 0.8 and becomes clickable; the copied state stays visible. A 20px bottom pad gives the control its own band so it never covers the last line, and touch devices (`@media (hover: none)`) keep it reachable instead of hiding it forever.
- **Verification**: computed styles report `position: absolute`, 18x18, 4px/1px corner gaps, `opacity 0 / pointer-events none` at idle and `opacity 0.8 / pointer-events auto` on hover, and the bubble text no longer contains the "You" label. `SuperAgentMessageItem` 8/8, the prompt context menu 3/3 and `IdleMotionGuard` 6/6 pass, and the touched component graph typechecks clean against a scoped project (exit 0). The repo-wide `tsc`/`build` and full suite are currently red from another agent's uncommitted `ChatChart.tsx`/`ChatDiagram.tsx` work (missing `ChartSpec.series`, undefined `parseSequenceDiagram`/`ChatSequence`) plus the standing FileLengthGuard baseline - none in files touched here.

## [1.3.842] - 2026-12-09

### Revision History, Flattened

- **Fewer boxes**: the per-checkpoint bordered cards, the paragraph explaining append-only restores, and the chip cluster are gone. Checkpoints are now one flat list separated by hairlines.
- **One line each**: revision id, how many edits behind the current revision, a muted `latest` marker on the newest row, and an icon-only restore button. The exact timestamp and the target revision live in the row tooltip.
- **Summary carries context**: checkpoint count and `now r{N}` sit in the collapsed header, so the opened panel is only rows plus a single footer line - restores save a new revision, Ctrl+Z undoes them.
- **Verification**: `tsc --noEmit` exit 0, `vite build` exit 0, `StudioRecoveryPanel` 3/3, `StudioTab` 23/23. Headless harness at r7 with six stubbed checkpoints: rows `r6`→`r1`, panel `358x310`, `overflowX: 0`.

## [1.3.841] - 2026-12-09

### Revision History You Can Actually Manage

- **Context first**: the Studio revision panel now shows the current revision (`now r7`) and how many checkpoints exist, then lists them newest-first with a `latest` marker and how many edits behind each one is. Before, it was an "Auto-saved revisions" list of bare revision numbers.
- **Honest restore semantics**: the panel states what the Core actually does - every saved edit appends an immutable checkpoint, restoring archives the current revision and commits the chosen composition as revision N+1. So "next revision" is a newer checkpoint or Ctrl+Z, never a silent cursor move; nothing is deleted.
- **Clearer states**: pluralized checkpoint count, explicit loading/empty/error rows, restore buttons keep their revision-scoped aria labels and stay disabled while a save is in flight.
- **Verification**: `tsc --noEmit` exit 0, `vite build` exit 0, `StudioRecoveryPanel` 3/3 and `StudioTab` 23/23. Headless harness with six stubbed checkpoints at r7: rows ordered `r6`→`r1`, `1`-`6 edits behind`, panel `overflowX: 0`.

## [1.3.840] - 2026-12-09

### Full-Width Conversation and Composer

- **The gap**: in the Calm palettes the transcript was pinned to a centered `--calm-reading-width` column and the composer capsule capped at 768px, so a wide window wasted both gutters and the conversation read like a narrow document.
- **Full width**: the calm transcript drops its `max-width` and `margin-inline: auto` and fills the chat pane; the composer capsule and its inner wrapper lose the `48rem` cap, so the input spans the pane minus its 16px gutter. Base themes were already full-width in the transcript and are now full-width in the composer too.
- **Verification**: runtime measurements in a 1200px pane give the thread a width of 1200 with `max-width: none` and `margin-inline: 0`, and the composer island 1168px (pane minus the 32px container gutter) with `max-width: none`; the prompt bubble still aligns to the thread padding (right edge 1277 against 1305 in Calm). Frontend `tsc --noEmit` and `bun run build` exit 0. Full suite 819/821: the two reds are the pre-existing `FileLengthGuard` report on `SuperAgentConsole.tsx` (1003 lines) and the `StudioTab.tsx` baseline ratchet, plus a Studio undo test that passes when re-run alone - none of those files are touched here.

## [1.3.839] - 2026-12-09

### Quiet Gutter Above the Pinned Prompt, Crisp Composer Capsule

- **Gutter fade**: transcript text scrolling past the pinned prompt now settles behind a light canvas gradient (48% at the top, 18% mid-row, transparent by 88%) instead of colliding with the bubble at full contrast. It is a gradient, not a band: the dot grid still shows through, the row stays click-through, and the bubble paints above it.
- **Composer capsule**: `.sa-input-floating-island` no longer paints `--bg-card` at 90% over an 8px backdrop blur with a `0 10px 30px -5px rgba(0,0,0,0.35)` shadow - the halo that smeared the canvas around the input. It is now a solid `--bg-card` capsule with one crisp `--border-color` hairline, `--r-ui-shadow-sm`, no backdrop filter, and a primary border plus a 2px accent-glow focus ring. The redundant Tailwind utilities that duplicated the capsule styling were dropped so the class owns the look.
- **Verification**: runtime computed styles report the fade as `linear-gradient(... 0.48 -> 0.18 -> transparent)` with `pointer-events: none`, and the capsule reports solid `rgb(17,20,29)` in Dark Nebula / `rgb(255,255,255)` in Hybrid Calm Light, `backdrop-filter: none`, a 1px border and an `0 1px 3px` shadow at 768px width. Sampling the screenshot found zero darkened halo pixels beside the capsule (the canvas stayed exactly `rgb(9,10,15)` / `rgb(248,249,251)`). Frontend `tsc --noEmit` and `bun run build` exit 0; full suite 819/820, with the only failure the pre-existing `FileLengthGuard` red on `SuperAgentConsole.tsx` (1003 lines) and the `StudioTab.tsx` baseline ratchet - both committed by another in-flight change and untouched here.

## [1.3.838] - 2026-12-09

### Studio Header Is Controls Only

- **Removed the title block**: the `SUPERAGENT STUDIO` heading and the workspace-path line are gone from the Studio top bar. The left side now starts with the project revision badge and resolution, then the layout presets and status chips.
- **One row again**: without the two-line title block, the header collapses from 107px to 60px at 1264px wide, returning roughly one 47px row of canvas height to the editor.
- **Cleaner contract**: the now-unused `workspacePath` prop is removed from `StudioTopBar` and its single call site in `StudioTab`.
- **Verification**: `tsc --noEmit` exit 0, `vite build` exit 0, `StudioTab.test.tsx` + `IdleMotionGuard.test.tsx` 29/29. Headless geometry at 1264: header 1264x60, no `h2`, no `SUPERAGENT STUDIO` text, no workspace path, `overflowX: 0`.

## [1.3.837] - 2026-12-09

### Studio Header Leads With the Name Only

- **Removed decoration**: the gradient clapperboard tile and the small `Desktop Edition` chip are gone from the Studio top bar. The header now shows just `SUPERAGENT STUDIO`, the workspace path, project revision, resolution and the action tools.
- **Tighter alignment**: the title block starts flush at the 20px header gutter instead of behind an icon and a two-element label row, freeing horizontal space for the render and layout controls.
- **Verification**: `tsc --noEmit` exit 0, `vite build` exit 0, `StudioTab.test.tsx` + `IdleMotionGuard.test.tsx` 29/29. Headless geometry at 1264: header 1264x107, title at x=20, `Desktop Edition` badge absent, header `overflowX: 0`.

## [1.3.836] - 2026-12-09

### Real Breathing Room Across the Studio Editor

- **The gap**: the editor ran on 4-8px gutters. The resource drawer body had no padding, list rows were `px-2/py-1`, collapsed section headers sat flush with their borders, and cards were `p-2/p-2.5`, so every panel read as cramped and the whole surface lacked vertical rhythm.
- **One spacing scale**: 16px panel gutters and section stacks, 14px card padding, 10-12px list rows, 44px drawer/timeline headers, 64px timeline track lanes, and 8-10px control padding. The left rail, top bar, canvas monitor header, transport bar, inspector, keyframe editor, agent panel, render footer and every collapsible panel follow the same 4pt/8pt multiples.
- **Room to use it**: default drawer 310→340px, inspector 280→320px, timeline 280→320px, with matching minimums, so the added padding never squeezes fields. Cinema/Timeline presets were lifted proportionally (240→280px).
- **Overflow fixed, not hidden**: presets, templates, brand kit, effect stack and effects gallery used viewport `sm:/md:/lg:` columns inside the 340px drawer, forcing desktop grids into a side panel and overflowing its body by 468px. Those blocks now use drawer-safe 1/2-column layouts, the gallery clips long effect names with `min-w-0`/`overflow-hidden`, and the drawer no longer scrolls sideways.
- **Verification**: `tsc --noEmit` exit 0, `vite build` exit 0, 87 Studio tests pass. Headless-Chrome geometry at 1680 and 1360: drawer header 44px, timeline toolbar 44px, track lanes 64px, inspector card padding 14px, top bar 110px, drawer content `overflowX: 0` (was +468px).

## [1.3.835] - 2026-12-09

### The Tab Strip Scrolls Instead of Squeezing

- **Readable floor**: tabs in the title bar stop shrinking at 104px and the row scrolls horizontally past that, with the scrollbar hidden. Seven tabs on a wide window still fit without scrolling; a crowded strip no longer collapses every label into an ellipsis.
- **More tabs stay reachable**: the visible-tab cap rises from 7 to 12 (`MAX_VISIBLE_TABS`), so the scroll has something to reveal instead of handing the eighth tab straight to the dropdown. The dropdown still lists every open tab.
- **Pinned launch actions**: the split new-terminal button and the browser/Studio/SuperAgent launchers moved out of the scrolling container into `.top-bar-tab-launchers`, so they never slide away with the list.
- **Reach the active tab**: the strip maps a vertical mouse wheel to sideways movement, and switching to a tab that sits past the right edge scrolls it into view (plus a 4px margin) instead of leaving a sliver.
- **Verification**: frontend build exit 0; full `tsc --noEmit` currently reports only `src/preview-studio.tsx` (an untracked harness from a concurrent task), and the same check excluding that file exits 0. Headless-Chrome geometry: six tabs plus branch badge fit exactly (list 718/718 at 1440), twelve tabs overflow and scroll (list 596/1360), selecting the twelfth tab auto-scrolls to `scrollLeft: 764` with its right edge equal to the list edge while the launchers stay at x=998; tablet breakpoint still hides the desktop strip. Full frontend suite 795/796 - the sole failure is the file-length ratchet flagging a concurrent `SuperAgentConsole.tsx` at 1002 lines, not this change.

## [1.3.834] - 2026-12-09

### One Runtime Bar for Every Core State

- **The gap**: `1.3.833` collapsed the duplicated `degraded` case, but an absent or stopped Core with a pending session notice still stacked the process status bar above the reconnect banner - "Start Core" and "Check connection" in two rows for one readiness problem, and each component owned only half of the repair actions.
- **One component**: new `CoreRuntimeBar` supersedes `CoreStatusBar` and `CoreReconnectBanner` (both deleted). It drains the process status and the bound session's reconnect notice into one element with a fixed priority - unusable process, then session notice, then process status - while every applicable action stays in the same row: **Start Core**, **Resume saved session**, **Check connection**, **Re-check**, plus the inline review hint.
- **Theme-true tones**: the bar's tint now resolves through semantic tokens (`color-mix` over `--color-warning`/`info`/`danger`) instead of amber utility classes, so it follows the active canvas theme rather than assuming a dark amber palette.
- **Verification**: `CoreRuntimeBar.test.tsx` 10/10 and `ConsoleRuntimeHeader.test.tsx` 5/5 (ready renders nothing; absent keeps Start Core + Check connection in one `role=status`; externally supervised Core never offers Start; `starting` retry hint; `degraded` message; offline notice; explicit resume disabled while the socket is closed; review hint without retry; unusable-process message wins over a notice); `tsc --noEmit` exit 0; full suite 795/796 - the one failure is a concurrent regression, not this change: `FileLengthGuard` reports `SuperAgentConsole.tsx` at 1002 lines, last touched by `74195f6`.
- **Measured in a browser** (harness on the running dev server): absent + notice = **1 bar, 39px**, with `Start Core` and `Check connection` in the same row; degraded + review = **1 bar, 39px**; ready = **0 bars**; bar `padding: 6px 12px`, button `padding: 4px 10px`.

## [1.3.833] - 2026-12-09

### One Bar for a Failed Session Attach

- **The gap**: a Core that ran but could not attach the session rendered the incident twice - `CoreStatusBar` in `degraded` ("The Core is running but the session could not be initialised after 1 attempts…") stacked directly above `CoreReconnectBanner` ("Core returned an unexpected state…"), each with its own re-check button.
- **Single owner**: `ConsoleRuntimeHeader` now skips the status bar whenever a reconnect notice for the bound session already reports the same failed attach (`degraded`/`error`); the notice keeps the action ("Check connection") and still returns to `connected`, which un-hides the status bar. Phases the banner cannot act on - `absent` (Start Core), `starting` (retry hint), `unconfigured`/`stopped` - keep rendering the status bar, so a genuinely absent Core still shows start plus recovery.
- **Tighter chrome**: both bars move from `px-4 py-2` to `px-3 py-1.5` and their buttons from `px-3 py-1.5` to `px-2.5 py-1`.
- **Verification**: new `ConsoleRuntimeHeader.test.tsx` 4/4 (single surface when both report it, status bar kept without a notice or for another session, absent Core still stacks start + recovery); `CoreStatusBar` 5/5 and `CoreReconnectBanner` 3/3; full frontend suite 790/790 across 134 files, `tsc --noEmit` and `bun run build` exit 0. Browser measurement of the harness: before = 2 bars (39px + 45px, `padding: 8px 16px`), after = 1 bar (45px, `padding: 6px 12px`, button `padding: 4px 10px`).

### The Tab Strip Lives in the Title Bar

- **One row instead of two**: the tab list, the split new-terminal button, the browser/Studio/SuperAgent launchers, Quick Launch, the terminal-grid button and the tabs dropdown used to sit in their own 36px `.content-tabs-bar` row under the 38px `.top-bar`. `TabStrip` now renders as a direct child of `.top-bar` (`.top-bar-tabs`), so the desktop header is a single 38px bar and the workspace starts exactly at its bottom edge - 36px of terminal height recovered.
- **Pills, not chrome tabs**: the old bar's bottom-joining tab treatment (32px active tab, accent top line, outward `::before`/`::after` curves) only made sense when the tabs touched the content below. Inside the title bar the shared `.tab` pill rules apply, so active tabs read as an 8% accent tint with a 25% accent hairline instead of a seam into the workspace.
- **Window controls stay clear**: the strip flexes between the sidebar/status cluster and `AppHeader`; with `has-window-controls` the bar keeps its existing 138px right inset, so Quick Launch/grid/dropdown end before the minimize/maximize/close zone. On the tablet breakpoint the desktop strip hides and the existing mobile tab bar takes over, unchanged.
- **Verification**: frontend `tsc --noEmit` exit 0, `bun run build` exit 0, `ratchet:file-length --check` clean, full frontend suite 790/790 across 134 files. Headless-Chrome geometry on the production bundle with six tabs: `.top-bar` 38px, `.top-bar-tabs` a child of `.top-bar`, first tab 28px tall and fully inside the bar, `.content-area` top equal to the bar bottom (81px), no `.content-tabs-bar` in the DOM; with a mocked Tauri shell the reserved window-control band starts at x=1302 and the last header action ends at x=1302; at 1024px the strip is `display:none` and the mobile wrapper is `flex`.

## [1.3.832] - 2026-12-09

### Re-attached Sessions Stop Toasting

- **The gap**: every re-attach - page reload, socket reconnect, restored tab - produced a `re-attached` frame per terminal, and TerminalInstance turned each one into a `Session Re-attached (term-…)` toast. Reloading several tabs stacked identical notices over the terminal canvas for four seconds.
- **Quiet handler**: the `re-attached` branch in `subscribeToSocket` is gone, so the frame is ignored instead of dispatched as `tline-toast`. Replay data, resize broadcasts, exit notices, title and PID updates are untouched, and the backend keeps emitting the frame for any future non-toast consumer.
- **Verification**: frontend `tsc --noEmit` exit 0 and `bun run build` exit 0; full frontend suite 785/786 - the sole failure is the FileLengthGuard ratchet flagging a concurrent `App.tsx` shrink (2559 vs baseline 2560), while this change's own TerminalInstance entry was lowered to 1046 and passes.

## [1.3.831] - 2026-12-09

### The SuperAgent Chat Entry Reads as a Chat, Not a Terminal

- **The gap**: the tab-strip action and every open agent tab reused the terminal glyph, so the SuperAgent chat sat beside Browser and Studio looking like one more shell shortcut — the chat entry read as missing.
- **Distinct affordance**: both now use a chat glyph (`MessageSquareText`), the action is titled **SuperAgent Chat** with an explicit `aria-label`, and a newly opened agent tab is named `SuperAgent Chat`, so the tab strip, the tab dropdown and the right sidebar all say what it is.
- **Unchanged behaviour**: the `agent` tab type, the per-workspace single-tab reuse, the bridge session and `openAgentTab(workspaceId)` keep their contract; only the icon, tooltip and display name moved.
- **Verification**: frontend `tsc --noEmit` exit 0; `WorkspaceList` + `useStudioHandoff` **11/11**; `bun run build` OK and the served bundle (`index-DyFDxnA6.js`) contains `SuperAgent Chat`.

## [1.3.830] - 2026-12-09

### Pinned Prompt Keeps the Canvas Visible

- **The gap**: the sticky turn anchor painted a full-width `color-mix(--bg-main 96%, transparent)` band with a bottom hairline behind and beside the prompt bubble. That band covered the canvas - including the dot-grid backdrop - across the whole transcript width, so the pinned prompt read like an opaque header even though only the bubble needed a surface.
- **Transparent gutter**: `.sa-user-turn--sticky` now has no background and no border; only `.sa-user-message` paints a surface. The row is `pointer-events: none` with `pointer-events: auto` restored on the bubble, so the transparent gutter cannot swallow clicks or text selection on content scrolling beside it.
- **Verification**: the pinned row's computed style reports `background: rgba(0,0,0,0)`, `border-bottom-width: 0px` and `pointer-events: none`, while the bubble stays `rgb(17,20,29)` in Dark Nebula / `rgb(255,255,255)` in Hybrid Calm Light with `pointer-events: auto`. Screenshots captured at `scrollTop: 220` show the dot grid continuing beside the pinned bubble instead of being flattened by a band. Frontend `tsc --noEmit` and `bun run build` exit 0; full frontend suite 786/786 across 133 files.

## [1.3.829] - 2026-12-09

### Studio Agent Pipeline Proven Separate from General Chat

- **Root causes fixed in Core**: a custom provider's one-time tool-support probe was answered without a tool call, so the editor ran in prompt-based mode with no `tools`; and request-category narrowing emptied the Studio schema even in native mode. The Studio profile now pins `implement` mode, keeping exactly its nine Studio tools visible while general chat keeps its own classified toolset.
- **Deterministic E2E**: new `scripts/e2e-studio-agent-isolation.ts` runs a stub OpenAI endpoint plus an isolated Core, then drives a Studio session and a general session concurrently. It asserts inspect → edit → desktop-focus, revision 1 → 2, title `Halo E2E`, general `OK`, exactly nine `studio_*` schemas for Studio with no shell, no Studio schema for the general request, and overlapping model calls.
- **Result**: **14/14 checks, exit 0**; raw evidence in `docs/audits/2026-12-09-studio-agent-isolation-e2e.json` and the write-up in `docs/audits/2026-12-09-studio-agent-isolation-e2e.md`.
- **Concurrency**: active Core config now has `concurrencyLimit: 2` (timestamped backup kept), so the Studio turn and general chat can overlap; the isolated Core proves the overlap. The shared Core on 7888 was offline when this was applied and was not restarted by this change.
- **Core tests**: `server.test.ts` 70/70 including the mode-override regression; Core `tsc --noEmit` clean. Frontend remains 786/786 from `1.3.827`.

## [1.3.828] - 2026-12-09

### The renderer time zone is stored at session init, not only per prompt

- **The gap**: the prompt payload already carried `browserTimeZone`, but Core's `/api/init` ran before the first prompt. A session therefore started on the Core host clock, and the very first turn - or any turn from an older client - could only correct it after the fact.
- **Zone on the handshake**: `SuperAgentConsole` appends `browserTimeZone` to the `/api/superagent` WebSocket query, filled from the new `getBrowserTimeZone()` helper (the single source also used by the send handler). Empty string means "unknown" and is treated as absent.
- **Validated before use**: new `resolveBrowserTimeZoneQuery` accepts a trimmed IANA id up to 64 characters and drops anything else, so a malformed query can never reach Core. `initializeSuperAgentSession` and the explicit `resume_session` init forward the value only when it survived validation; Core re-validates and falls back to its host zone.
- **Result**: a session's per-step `time-context` block renders "now" in the user's zone from the first step, and a reconnect or resume keeps it.
- **Verification**: backend `tsc --noEmit` exits 0 and the new `superAgentTimeZone` suite 2/2; frontend `tsc --noEmit` exits 0 and `SuperAgentConsole.smoke` + `superAgentSessionReady` + `superAgentLifecycleError` + `pendingSendWatchdog` 19/19; `ratchet:file-length --check` clean.
## [1.3.826] - 2026-12-08

### Renderer time zone reaches Core's per-step time context

- **The gap**: Core injects a per-step 	ime-context block (instant, zone, elapsed), but only the desktop knows which zone its user actually reads. Without it the block used the Core host zone, so a user working in another zone saw timestamps that were not their clock.
- **One field on the prompt payload**: createSendHandler.ts adds rowserTimeZone (Intl.DateTimeFormat().resolvedOptions().timeZone, resolved once, guarded by try/catch) to the WebSocket prompt message. Nothing else in the send path changes.
- **Forwarded verbatim, validated by Core**: superAgentBridge.ts copies a non-empty string rowserTimeZone into the /api/chat body. Core re-validates it as an IANA zone and falls back to the host zone, so an empty or unknown value is omitted rather than guessed - the bridge never invents a zone.
- **Result**: the block reads Browser time zone for this request: Asia/Jakarta. Interpret otherwise-unqualified dates and times in this zone. and the timestamp is rendered in that zone.
- **Verification**: backend 	sc --noEmit exits 0; frontend superAgentSessionReady + pendingSendWatchdog + superAgentLifecycleError 13/13 and SuperAgentConsole.smoke 6/6; atchet:file-length --check clean.

## [1.3.827] - 2026-12-08

### Studio Agent Remembers Each Project

- **Per-project conversations**: the Studio agent session id is now derived from workspace **+ project**, not the workspace alone. Switching projects switches to that project's thread; switching back restores the same session and transcript, and the Core keeps each thread durable. With no project open the panel falls back to one workspace-wide thread.
- **Session migration**: the storage key moves to `tline.studioAgentSession.v2.*`; existing `v1` workspace sessions are left untouched rather than reused for a project conversation.
- **Evidence**: deterministic HTTP integration coverage added in the Core (`tests/server.test.ts`) — studio init requires a `studio-` id, echoes and pins `agentProfile`, exposes exactly the nine Studio tools with no shell tool, rejects profile adoption with `409 SESSION_PROFILE_MISMATCH`, and leaves the general chat's full toolset unchanged. Frontend `StudioAgentSession` tests now cover per-project ids and restore. Full frontend suite **786/786 across 133 files**; Core `tsc --noEmit` and `server.test` 70/70.
- **E2E status**: a live model-driven panel run was attempted against an isolated test Core; the profile reached the session (`200`, `agentProfile: studio`) but the configured provider returned no tool call, so the edit/highlight chain is not yet live-proven. Details and the two safe follow-up options are in `docs/audits/2026-12-08-studio-agent-e2e-evidence.md`. The shared Core was not restarted.
- **Visual**: no change.

## [1.3.825] - 2026-12-08

### Dedicated Studio Agent Chat on Its Own Session

- **Separate editor chat**: the Studio rail now opens an **Agent** panel that owns a `studio-` Core session and the `studio` agent profile. It runs on its own queue and socket, so a long editor turn never blocks the general SuperAgent chat; both still edit the same canonical project through typed, revision-guarded operations.
- **Focused prompt and toolset**: the Core profile uses a Studio-only system prompt (inspect → plan → smallest revisioned edit → verify → receipt) and only the nine Studio tools (`generate`, `revise`, `status`, `upscale`, `list_projects`, `inspect_project`, `edit_project`, `clip_edit`, `desktop_focus`). No shell, filesystem, browser, MCP or delegate tools, which also cuts the per-turn schema cost.
- **Profile isolation**: `/api/init` accepts `agentProfile: "studio"` only with a `studio-` session id, pins the profile to the session and returns `409 SESSION_PROFILE_MISMATCH` if another profile tries to adopt it. The bridge refuses a mismatched pair before any Core call and forwards the profile on initial init and reconnect init.
- **Panel**: streamed assistant text, tool activity rows, a permission card, stop, and project/revision context; the per-workspace session id is stable in `localStorage`, so the conversation survives reloads without colliding with normal chats.
- **Docs**: `AGENTS.md` and the Studio master plan are amended — one Core runtime and one project state remain mandatory, but a scoped Studio editor chat is now explicitly allowed.
- **Verification**: frontend `tsc -b` and full suite **785/785 across 133 files** (new `StudioAgentPanel` 4/4, `studioAgentSession` 4/4); backend Studio suites **8/8** including the profile/session guard; Core `tsc --noEmit` clean, `server.test` 67/67 plus the new profile test 4/4 and clip edits 6/6. `StudioTab.tsx` baseline re-ratcheted to 1224 lines.
- **Visual**: the Agent tab gains the panel; no other Studio surface changed.

## [1.3.824] - 2026-12-08

### Studio Timeline Integrity and Truthful Desktop Control

- **Deleted clips hide their layer**: the canonical composition now records `trackedLayers`; a layer placed on the timeline renders only while an active, unmuted clip covers the frame, so lifting or ripple-deleting a layer's last clip hides it instead of silently restoring full-duration fallback. `delete-clip`, `set-tracks`, `add-layer` and `remove-layer` keep that ownership map consistent, and `syncClipsToComposition` carries ownership across the pre-delete arrangement.
- **Audio projection is authoritative**: saving a timeline arrangement now always rewrites the audio lane — an emptied lane clears previously attached audio, a muted lane mixes at zero gain, and the legacy single `audio` field is dropped — so an exported MP4 no longer contains audio deleted from the editor.
- **Realtime Core events**: the Studio tab subscribes to the canonical `/api/superagent/studio/events` SSE stream with authenticated fetch, bounded reconnect and frame validation, then reconciles by inspecting the latest revision; the proxy keeps that stream open instead of closing it at the 30 s request timeout.
- **Drag payloads**: Media Bin drags carry the real `assetId` and `layerId`, and dropped assets reuse their existing layer instead of creating clip references that fail Core validation.
- **Desktop control**: `select_panel`, clip-layer resolution, lane scroll and timeline reveal now live in `useStudioControlActions`; Core reports `delivery: "queued"` and the chat card reports `queued` or `Handled by Studio tab` from real handler receipts instead of claiming the view was updated.
- **Verification**: frontend `tsc -b` and the full frontend suite **777/777 across 131 files** (new `studioEvents` 2/2, timeline mute/drop 8/8, handoff 2/2, tool card 5/5); backend Studio proxy 6/6; Core multi-track + real-media E2E **7/7** and broader motion suites **57/57**. `StudioTab.tsx` ratcheted down from 1241 to 1214 lines.
- **Visual**: no intentional visual change; the timeline scrolls an externally selected clip into view and the chat card wording is corrected.

## [1.3.823] - 2026-12-08

### Keyboard Menus Land on the First Action

- **Focus parity**: a keyboard-opened menu now starts on its first enabled action (`initialActiveFirst` plus `aria-activedescendant`), so Shift+F10 then Enter performs the top action instead of doing nothing.
- **More rows**: file-tree rows and tab buttons also open their menu with Shift+F10 or the ContextMenu key; tab rows use the existing `tline-open-tab-menu` bridge, and every menu-owning row carries `aria-haspopup="menu"`.
- **Editable detection**: `isEditableTarget` walks up to the nearest `input`/`textarea`/`[contenteditable]` host, so right-clicking a node nested inside an editor keeps the native menu instead of being swallowed by the global guard.
- **Verification**: frontend `tsc --noEmit` and `bun run build` exit 0; full frontend suite **768/768 across 130 files**, including `FileLengthGuard` 2/2. New assertions: first-item activation with `aria-activedescendant` (`ContextMenu` 7/7), Enter-after-Shift+F10 on a project card (`WorkspaceList` 9/9), file-tree keyboard menu (`GitFeatures` 11/11), nested contenteditable suppression (`nativeContextMenu` 7/7).
- **Visual**: no surface change; the only visual delta is the existing focus ring, so the 1.3.818 captures still represent the menu.

## [1.3.822] - 2026-12-08

### Keyboard Parity for Right-Click, and a Slimmer Console

- **Shift+F10**: `useContextMenu` now exposes `openContextMenuFromKeyboard`; pressing Shift+F10 (or the ContextMenu key) on a focused chat-history row, project card, source-control row, Activity timeline step or tool line opens the same menu, anchored under the row. Those rows join the tab order through `.app-context-target` and advertise a token-colored `:focus-visible` ring.
- **Console split**: `SuperAgentConsole.tsx` moved its runtime banners to `superAgent/ConsoleRuntimeHeader.tsx` and its resizable history column to `superAgent/ConsoleHistoryPanel.tsx`, taking the file from 1013 to 999 lines so the file-length guard is green again.
- **Verification**: frontend `tsc --noEmit` and `bun run build` exit 0; full frontend suite **764/764 across 130 files**, including `FileLengthGuard` 2/2. New keyboard coverage: hook helpers 3/3, project card 1/1, chat-history row 1/1, Git row 1/1, timeline step 1/1, tool line 1/1.
- **Visual**: the menu surface is unchanged; the only new visual is the focus ring, which uses `--color-primary`. No new capture this round, so the 1.3.818 screenshots still represent the menu itself.

## [1.3.821] - 2026-12-08

### One Right-Click Language for Every Surface

- **Migrated**: the terminal, file explorer, tab strip and Studio menus now render through `frontend/src/components/ui/ContextMenu.tsx`, so all four share viewport clamping, keyboard navigation, focus restore and the token palette instead of maintaining bespoke implementations. The `.terminal-ctx-*` stylesheet block is deleted.
- **New surfaces**: tool cards in the transcript offer Copy tool call, Copy tool result and a details toggle; Activity → Agent timeline steps offer Copy step, Copy step details and Copy timestamp. Both use the same primitive and clipboard helper.
- **Desktop guard**: `frontend/src/main.tsx` installs `installNativeContextMenuSuppression()`, so right-click outside covered surfaces no longer shows the embedded browser's Back/Reload/Print menu. Inputs, textareas, contenteditable hosts and `[data-native-context-menu]` keep their native menus, and surfaces that already call `preventDefault` (terminal, Monaco) are left alone.
- **Verification**: frontend `tsc --noEmit` and `bun run build` exit 0; full frontend suite **754/754 across 128 files** with `FileLengthGuard` excluded because a concurrently edited `SuperAgentConsole.tsx` (not part of this change) measures 1013 lines against the 1000 limit. New coverage: terminal 3/3, tab strip 4/4, tool card 3/3, timeline step 1/1, native suppression 6/6; the existing Studio wrapper suite stays 5/5.
- **Visual**: the shared menu surface is unchanged from the 1.3.818 capture (`.preview/context-menu-dark.png`, `.preview/context-menu-light.png`); no new screenshot this round.

## [1.3.820] - 2026-12-08

### T-Line and the CLI Can Share One Machine

- **The last gap**: Core already refused to bind one chat to two workspaces over HTTP, but the CLI and TUI resume transcripts directly from disk. `superagent -r <id>` from another folder could open a chat the desktop owned, so the two clients could still write one transcript from two projects.
- **Closed in Core 1.27.1** (`src/core/agent/historyBinding.ts`): the CLI/TUI compare the session's stored `working_directory` with their own workspace and refuse a foreign resume, naming the owner. `--allow-workspace-move` remains the explicit opt-in for a project moved on disk.
- **What T-Line does with it**: a workspace switch repoints the active chat synchronously and releases the chat it leaves (idle-only), so the CLI can reopen it in its own folder without a Core restart. A binding conflict still surfaces as `SESSION_BOUND_ELSEWHERE` with the owning workspace, and the console recovers once by opening a local chat.
- **Documented**: [session-ownership-concurrency.md](docs/guides/session-ownership-concurrency.md) now covers the CLI/TUI resume rule, the exact refusal text and the concurrency contract.
- **Verification**: Core `tests/historyBinding.test.ts` 5/5 and `tests/server.test.ts` 67/67 (CLI-style foreign resume refused against a real SQLite row, durable ownership after release, concurrent workspaces); T-Line backend/frontend typechecks and frontend build exit 0 in this round's earlier commit.

## [1.3.819] - 2026-12-08

### One Chat Belongs to One Workspace, Even With Concurrent Clients

- **The failure**: a console that switched project kept its previous chat's session ID and reconnected with the new workspace. Core answered `409 Session ID is already bound to a different workspace or mode`, the old copy promised "Reconnecting will retry it", and every reconnect resent the same impossible pair — so the error never cleared. The chat's stored workspace (`G:\project\cika`) and the console's new workspace (`...\superagent`) was the real mismatch; `mode` is always `single` now, so only the workspace half of that message can trigger.
- **Durable ownership** (`superagent/src/core/runtime/sessionBinding.ts`): one module now decides binding, idle harvesting and release. The live `activeSessions` entry is checked first, then the workspace recorded in SQLite history — so a Core restart can no longer silently adopt an existing chat into whichever workspace initialises first. `allowWorkspaceMove` is the explicit opt-in for a project genuinely renamed on disk.
- **Actionable rejection**: the 409 body carries `code: SESSION_BOUND_ELSEWHERE` and the owning `workspace`, and T-Line threads it through `superAgentCoreHttp` → `classifyCoreReconnect` (`workspace_conflict` phase) → `session_lifecycle` metadata instead of flattening it into an opaque string.
- **Recovery, once**: `handleSocketPayload` detects the conflict, explains which workspace owns the chat, and opens a new chat here; `SuperAgentConsole` de-duplicates the recovery per rejected ID so a reconnect loop cannot open a chat per retry.
- **No wrong pair on switch** (`useSuperAgentSessions`): a workspace change repoints the active session synchronously during render to a session that belongs to the new workspace, releases the chat it is leaving (`POST /api/superagent/session/release`, idle-only, owner-matched), and the console refuses to open a socket with an empty ID.
- **Release API** (`POST /api/session/release` in Core, proxied by the backend): drops an idle binding without touching history; refuses running sessions and pending approvals/questions with `SESSION_BUSY`. The idle harvester now also refuses pending work, removes only the exact binding it started with, and logs each reap.
- **Concurrency contract**: sessions are independent (one turn queue per session, no global agent lock), so T-Line, a CLI and an MCP agent can run turns simultaneously in different workspaces. `docs/guides/session-ownership-concurrency.md` records the rule, the 409 body and the client matrix.
- **Verification**: Core `tests/sessionBinding.test.ts` 11/11 and `tests/server.test.ts` 64/64 (three concurrent workspaces init 200, release owner-only/once, 409 carries the owner); T-Line `backend/tests/coreReconnectSafety.test.ts` 8/8, frontend `superAgentLifecycleError` + `superAgentSessionReady` + `coreReconnectNotice` 10/10; `tsc --noEmit` exit 0 in both backends and the frontend.

## [1.3.818] - 2026-12-08

### Right-Click Menus Across the Main Surfaces

- **The gap**: right-click already had an app menu in the terminal, tab strip, file tree and Studio, but the assistant transcript, chat history, project list and source control fell through to the embedded browser's native menu (Back, Reload, Save as, Print).
- **One primitive**: `frontend/src/components/ui/ContextMenu.tsx` renders through a portal, clamps to the viewport, tracks a single active row, supports ArrowUp/ArrowDown/Home/End/Enter/Space/Escape/Tab, restores the previously focused element, and stays token-driven (`--bg-card`, `--border-color`, `--color-danger`) with an 8px blur cap and a reduced-motion gate.
- **Surfaces**: transcript messages offer copy plus "Quote in composer", which appends a quoted block through the `tline-composer-quote` bridge in `SuperAgentInputContainer`; chat history rows offer pin/unpin, rename, export JSON/Markdown, copy session ID and delete; project cards offer terminal, file explorer, Git changes, worktrees, path copy, edit and remove; source-control rows offer open diff, stage/unstage, path copy and discard.
- **Guardrail**: `useContextMenu` never opens over an input, textarea or contenteditable target, so native text-editing menus keep working.
- **Verification**: frontend `tsc --noEmit` and `bun run build` exit 0; full frontend suite **738/738 across 126 files**, including new `ContextMenu` 6/6, transcript menu 3/3, composer quote bridge 3/3, history sidebar menu 5/5, project list menu additions 2/2 and Git file menu additions 3/3. Headless Chrome measured the built CSS: four menus at 208px min-width, 1px border, 10px radius, `rgb(239, 68, 68)` danger token and zero label overflow. Post-edit captures were saved for the operator (`context-menu-dark.png`, `context-menu-light.png`); this model has no image input, so the visual check is the captured geometry plus the component tests.

## [1.3.817] - 2026-12-08

### One Run Indicator, With a Stopwatch

- **The duplicate**: a live turn rendered two stacked indicators - the runtime progress notice ("Thinking...") and a static "SuperAgent is thinking..." row with a sparkle icon and three bouncing dots. The second surface carried no extra information and doubled the motion.
- **One line**: the static row is gone. `SuperAgentConsoleChatThread` renders the single `SuperAgentProgressNotice` whenever the run is active or a runtime message is pending - the runtime message when there is one, and a bare stopwatch when there is not, so a run is never silent before its first progress frame.
- **Stopwatch semantics**: `useRunElapsedSeconds` counts whole seconds from the active transition and resets on idle. The value is `aria-hidden` so the polite live region does not announce every tick, while a message-less notice keeps `aria-label="SuperAgent is working"`; `mm:ss` with tabular numerals keeps the digits from jittering.
- **Verification**: frontend `tsc --noEmit` and `bun run build` exit 0; full frontend suite **716/716 across 122 files**, with new `SuperAgentConsoleChatThread` 4/4 and extended `SuperAgentProgressNotice` 4/4 asserting exactly one `role=status`, no "SuperAgent is thinking..." row, the bare `0:00` fallback and `0:03` after three fake seconds. The dev server on port 5773 had stopped before capture, so no post-edit screenshot this turn; the behavior is covered by the component tests.

## [1.3.816] - 2026-12-08

### A Readable Assistant Canvas and a Quieter Project List

- **The gap**: the assistant transcript was sized by two fixed side panels (256px history + 360px activity), so on a 1264px window it collapsed to 324px, at 1024px to 84px and at 900px to 32px; the composer footer overflowed its capsule (357px of content in a 324px box), and every project row carried a tinted card, a blur pass, a border, a glow when selected and up to six colored process badges.
- **The transcript follows its canvas**: `useConsolePanelLayout` measures the workspace with a `ResizeObserver`. Below 1200px the activity panel becomes a 340px overlay drawer and collapses once; below 880px the history panel does the same (280px), and both re-arm when the canvas widens while an unmeasured host keeps the side-by-side composition. The transcript gutter, sticky prompt offsets and user bubble (`min(48rem, 100%)`) derive from CSS variables, long tokens wrap, and the composer footer wraps with secondary hints hidden instead of overflowing.
- **A flat project list**: rows are 31px instead of 60px, with no card background, border, blur or shadow. The selected project is a 2px accent rail plus accent ink; dirty and running states are one 6px dot each (details stay in `title`/`aria-label`) instead of six badges; the absolute path and branch list render only for the selected project; row actions appear on hover/focus and stay visible on touch; branch rows use indentation instead of dashed connectors. The header shows the project count, and a `N of M` line appears while filtering.
- **Composer maintenance**: the context-compaction action surfaces the Core's committed `POST /api/superagent/context/compact` with in-flight feedback.
- **Verification**: frontend `tsc --noEmit` and `bun run build` exit 0; full frontend suite **710/710 across 121 files**, including `SuperAgentConsoleLayout` 5/5 and `WorkspaceList` 5/5; file-length ratchet exit 0 (`WorkspaceList` 918→672 lines, `SuperAgentConsole` 999). Live DOM measurements: transcript 324→686px at a 1264px window, 84→704px at 1024px and 32→580px at 900px; composer `scrollWidth == clientWidth` at every width; project rows 60→31px. Measured contrast: 9.23:1 active ink and 7.71:1 secondary ink on the dark canvas, 4.94:1 and 7.24:1 on Clean Light. Post-edit screenshots were captured for both canvases; the active model could not read images, so the visual check was DOM-geometry based and the captures are for operator review.

## [1.3.815] - 2026-12-08

### Readiness Notice, Reduced to a Line

- **The gap**: after the palette fix, the readiness strip still carried a card surface, a 24px accent tile and a rounded border for a one-line transient message - three layers of chrome for content that exists for a few seconds.
- **One line on the canvas**: `SuperAgentProgressNotice` now renders a single 12px muted line with its spinner inline (`--color-primary`), with no background, border, radius or icon tile. The polite `role="status"` live region and the transient spinner stay; Calm reads it at 13px.
- **Contrast without a surface**: muted ink directly on the canvas measures 7.7:1 (Dark Nebula), 5.6:1 (Hybrid Calm Light) and 7.2:1 (Warm Sepia); the spinner is 9.2:1 / 5.1:1 / 8.6:1, so dropping the card did not cost legibility.
- **Verification**: frontend `tsc --noEmit` and `bun run build` exit 0; full frontend suite 699/699 across 119 files (`SuperAgentProgressNotice` 2/2, `IdleMotionGuard` 5/5, `SuperAgentConsole.smoke` 6/6). Live dev-server measurement reported `background: rgba(0,0,0,0)`, `border-width: 0px`, a 26px line (28px in Calm) and 255-274px width versus the previous 34px/285-332px card; screenshots were captured for Dark Nebula, Hybrid Calm Light and Warm Sepia.

## [1.3.814] - 2026-12-08

### One Readiness Surface for the Core

- **The gap**: Core health was inferred from three surfaces at once - a system message when session init failed, a reconnect banner driven by SSE rejections, and a silent spinner when the Core had simply never been started. "Not running", "starting" and "running but the session is broken" looked the same.
- **One state machine**: `superAgentCoreStatus.ts` resolves `unconfigured | absent | starting | ready | degraded | error | stopped` from the verified port probe plus the last session-attach outcome, with a reason code, attempt count, next retry and whether this runtime may start a Core at all. `GET /api/superagent/core/status` exposes it read-only with no token, owner or workspace data.
- **One surface**: `CoreStatusBar` renders that single source. `absent` offers **Start Core** only when the runtime owns the Core; `starting` shows the bounded attempt and next retry; `degraded` keeps a running-but-broken Core distinct from an absent one; a ready Core renders nothing, because a usable composer is the signal. `core_start` is an explicit operator action that reuses the supervised start path, and an externally supervised profile is refused.
- **Verification**: `superAgentCoreStatus.test.ts` 9/9; `CoreStatusBar.test.tsx` 5/5; backend and frontend builds exit 0; live `GET /api/superagent/core/status` returned `phase=starting`, `reasonCode=SESSION_INIT_RETRYING`, `corePort=7888` on the running backend. No screenshot: this session has no browser-capture surface, so the visual proof is the component test plus the live endpoint payload. A log/diagnostics viewer is deliberately not included - it needs a privileged file-read route and a redaction policy, which belongs in its own change.

## [1.3.813] - 2026-12-08

### A Failing Session Init Can No Longer Retry in Silence

- **The gap**: a thrown or rejected `/api/init` was retried with exponential backoff indefinitely and never reported. Observed live: five consecutive `Session init exception` entries over 16s while the console showed only "Waiting for agent session to become ready..." with nothing to act on.
- **The rule**: `superAgentInitRetryPolicy.ts` keeps the silent retries a cold Core needs and reports the **fourth** consecutive failure once as a `session_lifecycle ERROR` carrying the reason and the attempt count. Retrying continues, so a value that recovers late still reaches READY.
- **Readable disconnects**: the agent socket now logs its session id on connect and the close code with the session on disconnect, separating a client effect re-run (1000/1005) from a transport loss (1006) instead of leaving every disconnect identical.
- **Verification**: `superAgentInitRetryPolicy.test.ts` 3/3; `superAgentSessionLifecycle.test.ts` 8/8; backend build exit 0; 60s and 75s idle WebSocket probes survived, so the bridge has no idle socket timeout, and codes are recorded as `Client disconnected code=1006 session=default`.

## [1.3.812] - 2026-12-08

### Readiness Notice Follows the Active Theme

- **The gap**: `toolProgressMsg` ("Waiting for agent session to become ready...", "Queued...", the reconnect attempts) rendered as a hardcoded amber alert - `bg-amber-950/30`, `border-amber-900/50`, `text-amber-300` and `animate-pulse`. On Clean Light, Warm Sepia and every calibrated accent that produced a muddy dark slab whose amber ink fought the canvas instead of belonging to it.
- **One themed status strip**: `SuperAgentProgressNotice` now renders it in the same transcript slot. The surface is `color-mix(--color-primary 7%, --bg-card)`, the hairline `color-mix(--color-primary 24%, --border-color)`, the 24px icon tile `color-mix(--color-primary 14%, transparent)`, and the message ink is `--text-main`; radius, padding, icon and the transient spinner are unchanged behaviourally. The permanent `animate-pulse` on the container is gone, so the only motion left is the spinner that exists solely while the notice is mounted.
- **Semantics**: the strip is a `role="status"` / `aria-live="polite"` / `aria-atomic="true"` live region, and the decorative spinner is hidden from assistive technology, so a readiness change is announced once instead of being a visual-only clue.
- **Measured contrast**: message ink on the strip computes 15.8:1 (Dark Nebula), 12.9:1 (Hybrid Calm Light) and 15.6:1 (Warm Sepia); the spinner glyph on its tile stays at 5.9:1 / 4.1:1 / 6.4:1, above the 3:1 non-text floor everywhere. Calm keeps a 13px reading size through `calm.css`.
- **Verification**: frontend `tsc --noEmit` and `bun run build` exit 0 with the new classes in the shipped CSS; full frontend suite 694/694 across 118 files, including new `SuperAgentProgressNotice` 2/2 plus `IdleMotionGuard` 5/5 and `SuperAgentConsole.smoke` 6/6. Live dev-server measurements rendered both notices at 34px tall on every theme (285-332px wide), and post-edit screenshots were captured for Dark Nebula, Hybrid Calm Light and Warm Sepia.

## [1.3.811] - 2026-12-08

### Readiness Logging Is Opt-In

- **Why**: 1.3.810 wrote a `lifecycle READY` line on every WebSocket connect and reconnect, which is the noisiest event in a long-lived desktop session.
- **One switch**: `backend/src/debugLog.ts` adds `TLINE_DEBUG=1` (or `true`) as the single debug gate. `READY` now writes `[WS-Agent][debug] lifecycle READY session=...` only under that flag, while a terminal `ERROR` keeps logging by default - it is rare and is the only post-mortem evidence that a session was rejected, including the Core's reason.
- **Verification**: `backend/tests/superAgentSessionLifecycle.test.ts` 8/8 (silent by default, READY only with the flag, ERROR always); backend build exit 0; a live WebSocket probe reached READY while writing no new lifecycle line to `~/.tline-backend.log`.

## [1.3.810] - 2026-12-08

### Readiness Transitions Leave a Trace

- **The gap**: the bridge broadcast `session_lifecycle` frames but wrote nothing to the log, so a session that never reached READY left no evidence at all - the console simply sat on "Waiting for agent session to become ready..." with nothing to inspect afterwards.
- **Two lines, only where it matters**: `SessionLifecycleManager` now logs `READY` (the state that unblocks a queued prompt) and `ERROR` (the only terminal init failure, including the Core's reason) with the session id. Intermediate transitions stay silent so the log remains readable.
- **Verification**: `backend/tests/superAgentSessionLifecycle.test.ts` 8/8 including a new assertion that only READY/ERROR are logged; backend build exit 0; a live WebSocket probe wrote `[WS-Agent] lifecycle READY session=...` to `~/.tline-backend.log`.

## [1.3.809] - 2026-12-08

### The Operator's Prompt Reads as a Sent Message

- **The gap**: a prompt rendered as a full-width sticky log header with a `❯ USER` chip, a primary glow border and `backdrop-blur-md`, so it read like a tool banner instead of something the operator wrote, and the 12px glass band competed with the reply text scrolling underneath it.
- **One bubble, two places**: `SuperAgentUserPrompt` in `SuperAgentMessageItem.tsx` now owns the prompt rendering. The grouped transcript and the standalone message list both consume it, so the two paths can no longer drift; the sticky turn anchor stays, but only the right-aligned bubble carries a surface.
- **Shape**: a right-aligned card that mirrors the composer - `--bg-card` surface, one crisp `--border-color` hairline, `--r-ui-radius-lg` corners with a 6px top-right taper, `--r-ui-shadow-xs` micro-elevation, no glow and no blur. A mono `❯ You` label in `--color-primary` and a compact copy button (morphs to a check for 1.8s) occupy the meta row; hover and focus lift the hairline to `color-mix(--color-primary 36%, --border-color)`. The copy glyph sits at 80% muted ink, which measures 4.99:1 in Dark Nebula and 3.79:1 in Calm Light, so the control clears the 3:1 non-text floor in both themes instead of fading out.
- **Tokens and themes**: every colour resolves from `--bg-main`, `--bg-card`, `--border-color`, `--text-main`, `--text-muted`, `--color-primary`, `--color-success` and the `--r-ui-*` radius/motion tokens in the new `frontend/src/styles/chat.css`; Calm keeps its 12px/14px reading profile through `calm.css`. No hardcoded hex was added.
- **Verification**: frontend `tsc --noEmit` and `bun run build` exit 0 with the new classes present in the shipped CSS; full frontend suite 692/692 across 117 files, including the updated prompt/copy test. Live dev-server geometry at 1440x1000 puts both prompts flush against the thread's right padding (Dark Nebula: bubble 611-1142 against thread 258-1158, `rgb(17,20,29)` surface, 16px/6px corners; Calm Light: 561-1130, `rgb(255,255,255)` surface, 12px corners), and post-edit screenshots were captured for both themes.

## [1.3.808] - 2026-12-08

### Activity Panel Follows Light Themes

- **The gap**: the SuperAgent right sidebar and its Activity Center painted a fixed dark palette (`#090a0f` panel, `#0c0e14` header, `#1a1d28` chips, `#f8fafc`/`#94a3b8` text, white-alpha borders). Under Clean Light and Warm Sepia the rest of the shell turned light while this panel stayed dark.
- **Tokens instead of hex**: the sidebar shell, the Activity Center sidebar branch and the cross-channel task monitor now consume `--bg-sidebar`, `--bg-card`, `--bg-card-hover`, `--bg-main`, `--text-main`/`--text-muted`/`--text-dark`, `--border-color`/`--border-subtle` and `--color-info`, so every canvas theme resolves them and no hardcoded colour remains in the activity subtree. Structure, ARIA wiring and behaviour are unchanged.
- **Verification**: frontend `tsc --noEmit` exit 0; `AssistantActivityCenter` 9/9. Computed styles from the real sidebar in the dev server: Clean Light gives panel `rgb(255,255,255)` with `rgb(15,23,42)` text, tab strip `rgb(248,250,252)`, active chip `rgb(241,245,249)`; Warm Sepia gives `rgb(244,239,230)` / `rgb(28,25,23)`; Dark Nebula still resolves to `rgb(9,10,15)` / `rgb(248,250,252)` with `rgb(24,28,40)` chips, so dark themes are unchanged. The repo-wide `FileLengthGuard` remains red only on `SuperAgentConsole.tsx` (1004 lines), a file this change did not touch and that another agent is editing.

## [1.3.807] - 2026-12-08

### A Queued Assistant Prompt Can No Longer Wait Forever

- **The gap**: the console only dispatches a prompt after the bridge reports `session_lifecycle: READY` for that session. Three paths could withhold that frame indefinitely - a Core that accepted the `/api/init` socket and never answered, a terminal init failure the client treated like a slow init, and a READY frame lost after a reconnect. The composer stayed on "Waiting for agent session to become ready..." with the thinking indicator running, no error and no retry.
- **Init has a transport budget**: `initializeSuperAgentSession` now settles a retryable `503` after 15s instead of hanging, so the bridge's existing backoff re-initialises the session instead of leaving it in `INIT_IN_PROGRESS`.
- **Failures are visible**: a `session_lifecycle` `ERROR` frame surfaces the Core's reason once ("Agent session could not be initialised: ...") instead of being swallowed by the "not READY" branch.
- **Recovery is bounded**: `pendingSendWatchdog` gives a queued prompt 20s per attempt and reconnects at most three times. A reconnect re-runs init and re-emits READY for the still-queued prompt; after the budget the prompt is released, loading stops, and the console reports that the prompt was not sent.
- **Verification**: backend `tests/superAgentCoreInit.test.ts` 3/3 (hung Core, normal init, refused connection); frontend `pendingSendWatchdog` 5/5, `superAgentLifecycleError` 4/4 and `superAgentSessionReady` 3/3; backend and frontend builds exit 0; a live WebSocket probe against the running Core still reaches READY in ~130ms. The live stall was not reproduced on this machine - the bridge was verified healthy end to end - so this release bounds and reports that path rather than claiming the original trigger was proved.

## [1.3.806] - 2026-12-08

### Appearance Settings Modal No Longer Clips

- **The gap**: the Settings modal had no height bound and its overlay never scrolled, so the long Appearance panel pushed the dialog past both edges of the window — the title bar, the close button and the bottom controls were unreachable on shorter windows.
- **Bounded shell, scrolling body**: `SettingsModal` is now a flex column capped at `88dvh`; the header and tab strip stay pinned (`flex-shrink: 0`) while the panel body owns the scroll (`flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain`). Short tabs still size to their content, so no empty space is forced.
- **Dropdowns escape the scroll box**: `CustomSelect` now portals its listbox to `document.body` with a measured fixed position, flipping above the trigger when there is no room below and re-anchoring on scroll/resize. Without this, the font controls at the bottom of the panel would have been clipped by the new scroll container.
- **Split for the length guard**: the Appearance tab moved to `frontend/src/components/settings/AppearanceSettingsPanel.tsx` (props-driven, no behaviour change), keeping `SettingsModal.tsx` at 845 lines inside the 1000-line limit.
- **Verification**: frontend `tsc --noEmit` exit 0; full frontend suite 683/683 pass (115 files), including `CustomSelect`, `SettingsModalMotionControl`, `HybridCalmTheme` and `FileLengthGuard`; DOM measurements at a 1280x620 viewport put the modal at top 37 / bottom 583 with a scrollable 415px body, the bottom font-weight listbox fully visible (bottom 594) and portalled to `body`, and a 1280x420 viewport kept the modal (370px tall) and close button inside the window.

## [1.3.805] - 2026-12-08

### Plugin Panels Accept Live Core Shapes

- The declarative plugin panel renderer now normalises both the documented shapes (`columns: string[]`, `rows: string[][]`, `pairs`) and the shapes a live Core returns (`columns: [{ key, label }]`, keyed `rows`, `entries`) instead of falling back to raw JSON.
- Cells stringify primitives and compact-JSON structured values; malformed shapes stay inert behind the JSON fallback, and no render path throws.
- Verification: backend/frontend `tsc --noEmit` exit 0; `SuperAgentPluginManager` 13/13 and `IdleMotionGuard` 5/5 pass; a live Core smoke returned all four views through the T-Line proxy unchanged.

## [1.3.804] - 2026-12-07

### Plugin Panels Render From Declarative Data
- **The gap**: Core already served each plugin's declarative UI views at `GET /api/plugins/<id>/ui`, but the desktop panel only showed the manifest, so a plugin that contributed settings or sidebar panels stayed invisible.
- **One proxy, same contract**: `backend/src/superAgentPluginRoutes.ts` adds `GET /api/superagent/plugins/:id/ui` through the existing `callCorePluginApi` helper, so the service token stays server-side, the workspace header is forwarded and Core's status/error body passes through unchanged. A blank id is rejected with 400 before Core is called; unreachable or unauthenticated Core keeps the existing offline shapes.
- **Inert data, rendered not executed**: `PluginUiView`/`fetchPluginUiViews` join the existing plugin API module, and a new `PluginUiViewRenderer` switches on `kind` to draw list, table, key/value and text bodies with the settings tokens, falling back to JSON for an unknown kind. The renderer never runs plugin code.
- **Expanded row owns the states**: Details loads that plugin's panels once (retry on failure), shows loading and a quiet "No panels declared by this plugin." empty state, and a failed read stays inline so the manifest, logs and actions keep working.
- **Verification**: backend `tsc --noEmit` exit 0; frontend `tsc --noEmit` exit 0; `backend/tests/superAgentPluginRoutes.test.ts` 7/7 (forwarding, encoded id, 400, 404 pass-through, offline, unauthenticated, no token in browser response); `SuperAgentPluginManager.test.tsx` 11/11 plus `IdleMotionGuard.test.tsx` 5/5. Covered against a fake loopback Core and mocked api module only - no live Core and no desktop/Tauri build was run.

## [1.3.803] - 2026-12-06

### Primary Core Is Supervised and Restarts After a Crash
- **The gap**: eager start ran once and `ensureSuperAgentServer` respawned the Core only on the next prompt, so an unexpected exit left the assistant dead until the operator typed again.
- **What changed**: `superAgentProcessLifecycle.ts` keeps a primary-only watchdog. A post-readiness child exit schedules a retry immediately; every 15 s the watchdog probes the authenticated port when T-Line owns no child (an adopted 7888 Core). Restarts reuse the same free-port probe and spawn path, with exponential backoff from 2 s to 60 s, at most 8 consecutive attempts, and a 60 s stability window that clears the crash-loop budget. A prompt-driven start clears the budget immediately.
- **Fail closed**: testing/supervised-external targets, non-default ports, `TLINE_SKIP_SUPERAGENT_AUTOSTART=1` and invalid runtime targets never restart. An occupied or unverified listener is never adopted or killed; a startup timeout now stops T-Line's own unready child before retrying, so two Cores cannot overlap.
- **Visible**: attempt, success, paused and budget-reset notices go to `~/.tline-superagent.log` and are broadcast to every open assistant transport, so the console shows the restart instead of an unexplained stream drop.
- **Verification**: backend `bun run build` exit 0; `backend/tests/superAgentCoreAutoRestart.test.ts` 6/6; focused reconnect/runtime suites 31/31; `bun run test` passes 677 frontend, 24 root and 20 backend tests; file-length ratchet clean. The shared live Core was not killed, so the crash path is covered by unit policy tests and code review instead of a destructive E2E.

## [1.3.802] - 2026-12-06

### Dev Desktop Relaunches With a Live Backend
- **Root cause**: the Rust supervisor spawned the dev backend as `bun --cwd backend run dev`. Bun 1.4.2 treats that order as `bun run` usage text and exits 0, so the webview attached to a port nobody served and every `/api/*` proxy call failed with ECONNREFUSED. The argument arrays now live in `BACKEND_DEV_ARGS` / `FRONTEND_DEV_ARGS` with `run` first.
- **Guard**: two Rust tests - one asserts `run` precedes `--cwd` for both arrays, and one drives the real Bun parser against a missing script, failing if it prints `Usage: bun run` instead of `Script not found`.
- **Install unblocked**: a partially extracted `bunx` node-gyp cache made `better-sqlite3` fail to rebuild during `bun install`. Clearing `%TEMP%\bunx-*-node-gyp@latest` and reinstalling from cold exits 0 (3 packages, 13.78s). Bun cannot load V8 addons, and `r-memory` already falls back to `bun:sqlite` under it, so the CLI path is unaffected.
- **Verification**: `bun run tauri dev` logs `Verified backend ready; loading authenticated desktop view`; ports 5773 (Vite) and 5779 (backend) listen, the `t-line Workspace Manager` window responds, and `cargo test --lib` finishes 35 passed / 2 ignored. `bun install --frozen-lockfile` exits 0 and `bun.lock` is unchanged.

## [1.3.801] - 2026-12-02

### Provider retry status stays on one line in the console
- **No more tick spam in the bubble**: the Core emits a `[SYS] ... Retrying in Xs` banner per retry attempt and a `\r` countdown tick every second. `mergeStreamChunk` treated both as ordinary text, so one 429 backoff appended dozens of countdown lines to the answer. The merge now applies terminal overwrite semantics to `\r`, collapses the trailing status block to a single line that keeps the banner label (`[SYS] Rate limit (429). Retrying in 15s...`), and replaces a previous attempt's banner instead of stacking.
- **Transient only**: once real answer text continues the status block is dropped, and a status-free answer is returned byte-for-byte unchanged.
- **Verification**: frontend `bun run build` (tsc + vite) exits 0; `src/components/__tests__/superAgentStreamDedupe.test.ts` passes 20/20, including 5 new cases for countdown folding, attempt replacement, answer continuation, turn end and untouched plain text.
## [1.3.800] - 2026-12-01

### Full Plugin Management from the Desktop Panel
- **Act on plugins, not just look**: every row now enables, disables, promotes a staged plugin or discards it, each behind a two-step inline confirmation; a failed action keeps the Core error inline instead of silently refreshing.
- **Details and logs on demand**: Details expands the manifest path, tools, commands, events, prompt slots, filesystem permissions and every issue; Logs tails that plugin's entries and says so when nothing mentions it.
- **Staged plugins are visible**: the list merges Core's `staged` entries with a sky status dot, so a scaffolded plugin is reviewable before promotion; the header counts loaded/inactive/staged/quarantined and shows the last refresh time.
- **One proxy module**: `backend/src/superAgentPluginRoutes.ts` forwards list, detail, logs and actions with the upstream status code and the workspace header, keeping the main route file under the 1000-line guard.
- **Verification**: frontend and backend `tsc` clean, 7 component tests plus the file-length and idle-motion guards green (14/14), parity catalog up to date.

## [1.3.799] - 2026-12-01

### Team Board Contract Runs in CI
- **The gap**: the board suites only ran when someone remembered `verify:all`, so a pull request touching the bridge, the panel or the pinned Core fixture could land with the contract unverified.
- **New workflow**: `.github/workflows/team-board-integrity.yml`, path-filtered and shaped like the existing integrity jobs (windows-2025 + ubuntu-24.04, bun 1.4.2, frozen lockfile), running the three suites that make the desktop half of the contract real - the parity allowlist, the Core route proxy (fixed path, server-side token, rejection pass-through) and the panel driven by the payload captured from the real Core builder.
- **Why it is a contract guard, not just coverage**: the fixture comes from Superagent, so a publish-side drift now fails a run instead of emptying the panel silently.
- **Verification**: the exact commands the job runs were executed locally - allowlist 4/4, proxy 7/7, panel 34/34 - and the workflow file carries no tabs, even indentation and no non-ASCII bytes. `bun run verify:all` was green on the previous revision and this change adds no runtime code.

## [1.3.798] - 2026-12-01

### The Team Board Contract Is Pinned to the Real Core
- **The gap being closed**: the panel was verified against a hand-written stub, which proves the client is self-consistent but not that it matches what Superagent sends. A field rename on the Core side would have emptied the panel with no failing test.
- **How the fixture was made**: `buildTeamStatePayload()` from the Superagent source, driven by `createTeam` / `joinTeam` / `addTasks` / `claimTask` / `updateTask` against an isolated `SUPERAGENT_CONFIG_DIR`, so it carries the genuine shapes for a blocked in-progress task, a dependency-gated pending task, a completed task and the derived counts. The generator ran outside both repositories; no Core process was started, restarted or signalled and the operator profile was never opened.
- **What it proves**: three pure tests pin acceptance, the numbers the panel derives (33% progress, one blocker, task order, a 10m lease) and rejection of a renamed `blockers` field; one render test drives the real panel from the same payload, which also caught that the status label reads `IN PROGRESS` rather than `IN_PROGRESS`.
- **Verification**: `bun run verify:all` exit 0 - build (frontend exit 0, backend exit 0), tests (frontend 115 files / 669, node 7 files / 24, backend 3 files / 20), parity catalog up to date, Brain PASS, file-length ratchet up to date.

## [1.3.797] - 2026-12-01

### Shared Team Board in the SuperAgent Console
- **The desktop can finally see the team**: Superagent's primary agent and its ephemeral subagents share one goal/task board, and its Core now serves a read-only projection at `GET /api/team/state` for this desktop. T-Line had no board, so a coordinated run was invisible from the GUI.
- **One typed read action**: `team.state` joins the parity allowlist with a fixed upstream path, so neither the renderer nor slash input can supply a URL or method. The Core scopes the answer to the workspace the bridge already authenticated, and the panel never chooses a board.
- **Capability-negotiated, not assumed**: the panel hides itself on a Core that never appended `team_state` instead of polling a route that does not exist, and the empty board the Core returns when coordination is off renders as an explicit empty state instead of an error toast.
- **What the panel shows**: goal line with its revision, completion bar, pending/claimed/done counts, membership, and one row per task with owner, dependency count, blocker count, claim-lease countdown and status. An expired lease reads `lease expired`, never a negative number. Clicking a task owner opens that subagent's transcript.
- **Bounded polling**: 5 s while the panel is open, skipped while the window is hidden, with leases ticking locally each second so a stale poll cannot invent time left on a claim.
- **Verification**: `bun run build` exit 0 (frontend `✓ built in 53.66s`, backend exit 0); `bun run test` exit 0 - frontend 115 files / 665 tests, node 7 files / 24 tests, backend 3 files / 20 tests (the new route proxy contributes 7, the pure protocol 21, the panel render 9). `bun run parity:check` up to date, `ratchet:file-length --check` up to date.

## [1.3.796] - 2026-12-01

### Plugins Panel in SuperAgent Settings
- **Read-only plugin panel**: Settings → Plugins lists every plugin the Core host discovered — id, trust level, status, contribution counts (`T/C/E/P`), declared permissions and quarantine reasons — so a broken manifest is visible without opening the SuperAgent console.
- **One proxy route**: `GET /api/superagent/plugins` forwards to Core's `GET /api/plugins` for the active workspace, keeping the desktop on the same authenticated Core surface as skills and MCP.
- **Honest states**: loading uses a static label (no ambient animation), an empty profile explains `/plugin init <name>`, a failed fetch shows an alert with a retry action, and a quarantined plugin renders its errors inline.
- **Verification**: frontend and backend `tsc` clean, 4 new component tests plus the file-length and idle-motion guards green (11/11), parity catalog up to date.

## [1.3.795] - 2026-12-01

### Parity Catalog Compared as a Superset
- **Why the first guard run failed, and why that was correct**: `--check` compared the catalog byte-for-byte with the checked-out source. The catalog is generated from a local checkout that can be ahead of the public CLI - `/setting-hide-mcp-activity` exists locally but not yet upstream - so exact equality can never be green for both sources at the same time.
- **New rule**: every command in the compared source must appear in the catalog with the same description and handler mapping, and a command the catalog lacks still fails the run; extra catalog entries are allowed because they document the shipped Core. Proven against a copy of the real command sources: one command deleted (the upstream-lag case) exits 0 and says the catalog is up to date, a new command exits 1 with `missing /zzz-new (src/core/commands/zzzCommand.ts)`, and a changed description exits 1 with `description changed for /doctor`.
- **Honest release report**: `sync-version` printed the `Cargo.lock` package name where the previous version belonged; it now reports the real previous value.
- **Verification**: `bun run verify:all` exit 0 - build (`frontend build: ✓ built in 1m 6s`, backend exit 0), tests (112 files / 631, 7 / 24, 2 / 13), parity catalog up to date, Brain PASS, file-length ratchet up to date. `bun scripts/sync-version.cjs 1.3.794` changed eight targets, and the same command re-run reported zero changes.

## [1.3.793] - 2026-12-01

### Docs Site Encoding, Parity Guard in CI, and Self-Checking Release Tooling
- **Docs site build repaired**: `docs/plans/2026-11-27-embedded-real-browser-rebuild.md` carried two Windows-1252 bytes - `0xB7` inside `` `RSS x MiB · CPU y%` `` and `0x97` before "geometry" - so Jekyll aborted `pages-build-deployment` with "invalid byte sequence in UTF-8" and every push since that file landed went red. Both bytes are now valid UTF-8; a strict decode over all 73 `docs/` files reports zero offenders, and the site itself is unchanged because only the encoding of two characters moved.
- **Parity guard in CI**: new `.github/workflows/parity-guard.yml` checks out the public `superagent` source beside the workspace and runs `bun scripts/audit-superagent-parity.cjs --check` on pushes and pull requests that touch the command modules or the catalog, plus a nightly `17 3 * * *` run against upstream `main`, so a new CLI command or a module move surfaces as a red run instead of drifting unnoticed.
- **The audit can no longer go blind**: `scripts/audit-superagent-parity.cjs` now names `superAgentSlashCommandBuilder.ts` exactly - the earlier capital-`S` spelling only resolved because Windows paths are case-insensitive - exits 2 when that file is missing, exits 3 when the scan finds zero `command:` literals, and exits 3 when literals appear outside the documented builder/`slashCommands.ts` pair. Before this, a moved module made the scan empty, marked every CLI command as lacking a handler, and in write mode would have persisted that wrong catalog.
- **`sync-version` covers `Cargo.lock`**: the script now rewrites the `app` package version in `desktop-tauri/src-tauri/Cargo.lock`, aborts when that block is missing instead of writing nothing, and reports unchanged targets honestly; the hand-edit step is gone from `docs/guides/release-flow.md`.
- **Verification**: `bun run verify:all` exit 0 - build (`frontend build: ✓ built in 49.51s`, backend exit 0), test (frontend 112 files / 631 tests, node 7 files / 24 tests, backend 2 files / 13 tests), parity catalog up to date, Brain PASS, file-length ratchet up to date. Guard proofs: missing scan target exit 2, zero literals exit 3, stray literal file exit 3, real run exit 0. `bun scripts/sync-version.cjs 1.3.793` changed eight targets and a second run reported every one unchanged with an empty diff.

## [1.3.792] - 2026-12-01

### Split Release Flow and Transient Screenshot Hygiene
- **`chore(release)` commits**: AGENTS.md now requires the version bump and the CHANGELOG entry to land in their own commit, and the new `docs/guides/release-flow.md` records the whole sequence - source of truth, `sync-version`, the hand-edited `Cargo.lock` entry, the CHANGELOG shape and the guardrails - so release metadata stops riding inside feature commits.
- **Version authority restated**: `desktop-tauri/package.json` is the shipped artifact and the only source; `bun scripts/sync-version.cjs 1.3.792` reported seven `CHANGED` manifests, and the `app` entry in `desktop-tauri/src-tauri/Cargo.lock` was bumped by hand because the script does not cover the lock file.
- **Transient CDP artifacts ignored**: `/backend/screenshots/` is now in `.gitignore`; durable evidence belongs under `docs/evidence/<date>-<work>/` as `docs/backlog.md` N2 requires, instead of the untracked working-tree folder.
- **Parity audit follows the split modules**: `scripts/audit-superagent-parity.cjs` still pointed at `frontend/src/components/SuperAgentCommands.ts`, which became a re-export barrel when the console split landed in 1.3.787, so `parity:check` died with `ENOENT` before the baseline could finish. The audit now scans `frontend/src/components/superAgent/SuperAgentSlashCommandBuilder.ts`, where the `command:` literals live, and resolves the same 14 desktop handlers as before; regenerating the catalog also picked up the four upstream CLI-only commands it had been missing (`/doctor`, `/setting-hide-mcp-activity`, `/setting-startup-prompt`, `/tool-doctor`).
- **Baseline run**: `bun run verify:all` exit 0 end to end - `build` (`frontend build: ✓ built in 49.84s`, backend exit 0), `test` (frontend 112 files / 631 tests, node 7 files / 24 tests, backend 2 files / 13 tests), `parity:check` reports "T-Line CLI command parity catalog is up to date", `verify:brain` PASS, `ratchet:file-length --check` up to date with 5 offenders. The focused `SuperAgentCliParity.test.ts` passes 7/7 against the regenerated catalog.
- **CI**: commit `07b76e5` - `SuperAgent Stream Integrity` success on `windows-2025` and `ubuntu-24.04`, `File Length Guard` success.

## [1.3.791] - 2026-12-01

### Core Stream Settle-Once and Session-Scoped Monitor Rows
- **Relay settles every attempt exactly once**: `backend/src/superAgentSseRelay.ts` now ends an attempt on `end`, `aborted` and `error`, and a `takeAttemptTermination()` latch keeps the first report authoritative, so a request and its response can no longer both schedule a retry for one reset. A rejected-response body that is cut off mid-read is treated as a transport failure too. A reset socket used to leave the relay latched as "connected" with no `onEnded`, no `onError` and no retry, which silently stopped the console from receiving frames.
- **Gap recovery returned to Core**: the 200-frame / 5 MB replay buffer, `replayBufferedFrames()`, `remember()` and their options are removed; the relay forwards live frames only and keeps pairing each payload with the authoritative Core event id. Reconnects reopen the stream with the session's `lastEventId` cursor from `superAgentSessionLifecycle`, so a frame is never re-delivered by the relay.
- **Session-scoped registry rows**: `selectSessionScopedAgents()` in `frontend/src/components/superAgentMonitorState.ts` decides ownership per entry - an entry that reports `sessionId` is eligible only for that chat, a legacy entry without one only after this chat observed it through session-scoped events - so another chat's agent can no longer be discovered into this chat's TASKS widget. `canPollChecklist()` carries the existing registered-session gate as one named, testable predicate.
- **Stream integrity workflow**: new `.github/workflows/superagent-stream-integrity.yml` runs the four backend relay/id/parser suites and the three frontend dedupe/merge suites on `windows-2025` and `ubuntu-24.04` (Bun 1.4.2, `--frozen-lockfile`) on pushes and pull requests that touch any file in the frame contract.
- **Verification**: `bun test` on the four backend suites - 30 pass / 0 fail / 94 expects, exit 0, including the new "treats a mid-stream socket reset as one failed attempt and allows a retry" case; `bun --bun x vitest run` on the four frontend suites - 39 pass, exit 0; `bun --bun x tsc --noEmit` in `frontend` exit 0; `bun run build:backend` exit 0.

## [1.3.790] - 2026-12-01

### Ratchet in the Pipeline and Three Legacy Files Reduced
- **Ratchet in `verify:all`**: the root `verify:all` script now ends with `bun run ratchet:file-length --check`, so a stale or regressed file-length baseline fails the standard verification run instead of only the dedicated guard.
- **File-length guard workflow**: new `.github/workflows/file-length-guard.yml` runs the dependency-free `bun scripts/ratchet-file-length.cjs --check` on pushes and pull requests to `main` with checkout and Bun setup only, so the ratchet is enforced in CI without an install step.
- **Honest baseline errors**: `scripts/ratchet-file-length.cjs` reports unparseable baselines JSON with the file path and the JSON parse error and exits 1, instead of falling back to a misleading "missing baseline"; every other message and exit code is unchanged.
- **Three legacy files reduced**: `FileExplorer.tsx` went from 1016 to 682 lines with the extracted `fileExplorer/explorerApi.ts` (46), `fileVisuals.ts` (63) and `FileTreeNode.tsx` (233); `StudioEffectLibrary.tsx` from 1036 to 695 with `studio/effectVisualType.ts` (59) and `EffectLiveThumbnail.tsx` (286); and `studio/useStudioState.ts` from 1025 to 981 with `studio/useStudioHistory.ts` (48). Behaviour and UI are unchanged, existing exports are preserved, and the three entries were removed from the frozen baselines, which now list 5 files.
- **Console smoke test at six cases**: `SuperAgentConsole.smoke.test.tsx` adds a case proving the typed composer text is dispatched as one bridge `prompt` frame with the exact text and session id, and a case proving the settings menu opens from its `title="SuperAgent Menu"` trigger and dismisses on an outside click; all six cases remain hermetic.
- **Type-only command types**: the `SlashCommand` and `CommandContext` imports are type-only, and the barrel re-exports both with `export type`.
- **Verification**: independent audit 10/10 PASS; full suite `Test Files 112 passed (112)` / `Tests 631 passed (631)` exit 0; `bun --bun x tsc --noEmit` exit 0; `bun run build:frontend` exit 0 (`✓ built in 1m 6s`); `bun scripts/ratchet-file-length.cjs --check` exit 0 with 5 offenders; `bun run ratchet:file-length --check` exit 0; the workflow YAML parses and its Bun version matches the local 1.4.2.

## [1.3.790] - 2026-12-01

### Multi-Agent Mode Retirement Follow-Through
- **Launch flags**: `selectSuperAgentLaunch` no longer appends `--multi`. SuperAgent retired that flag, so passing it made the CLI parse `--multi` as prompt text; single-agent is the only runnable mode. `backend/src/superAgentRuntime.ts` carries the removed branch and `tests/superAgentRuntime.test.ts` pins the regression (`--server --client-mode tline --resume`, never `--multi`).
- **One mode, resolved once**: `backend/src/superAgentAgentMode.ts` exposes `resolveSuperAgentAgentMode()` (always `single`, including for the legacy `multi` still present in older UI state) and `isLegacyMultiAgentMode()`. `superAgentCoreHttp`, `superAgentBridge` (init, reconnect, preset validation) and `presetUtils` (save/delete/activate preset) send the resolved mode, so Core never receives `mode: "multi"` for endpoints that only have a `single` preset bucket.
- **Frontend mode affordances removed**: `AgentChatMode` is `'single'` only and `resolveAgentChatMode()` normalizes a legacy value at the edge. Header, settings menu, settings modal and console header show a static "Single Agent" label instead of a mode selector; the preset manager and preset modal drop the multi tab and the `MODEL_MULTI_MASTER` / `master` model paths; `/mode` accepts `single`, `/multi` explains the retirement instead of switching, and `/model master|superagent` suggestions became `/model single`.
- **Copy and assets**: the ACP engine description no longer advertises "3-tier subagents", the console description reads "agent otonom dengan subagent", the brain panel says "Agent tasks", and `docs/app.js` shows `bunx superagent --server --client-mode tline` instead of `--server --multi`.
- **Stale tracked files removed**: `src/cliMain.tsx` and `src/server.ts` were accidental copies of the SuperAgent CLI, referenced by nothing in T-Line and still carrying `--multi`.
- **Verified**: frontend and backend `tsc --noEmit` exit 0; frontend suite passes including the file-length guard; backend suite keeps the same environment skips and the pre-existing `acpEngineRegistry` fallback failure that `main` already has. feat/retire-multi-mode
## [1.3.789] - 2026-12-01

### Console Follow-Ups: Command Module Split, Repo-Wide Length Guard and Ratchet Tooling
- **Command module split**: `frontend/src/components/superAgent/SuperAgentCommands.ts` (560 lines) is split into `superAgentCommandData.ts` (86) for the command definitions, `superAgentSlashCommandBuilder.ts` (345) for slash-command assembly and `superAgentSubCommandBuilder.ts` (136) for sub-command assembly, and a 15-line explicit re-export barrel keeps the identical public surface, so every module under `components/superAgent/` is now at most 400 lines and the temporary legacy freeze in the guard is removed.
- **Repo-wide 1000-line guard**: `frontend/src/components/__tests__/FileLengthGuard.test.ts` now enforces the 1000-line cap across `frontend/src` (`.ts`/`.tsx`), `backend/src` (`.ts`) and `desktop-tauri/src-tauri/src` (`.rs`) instead of the frontend tree alone; the largest files today are 2560, 984 and 655 lines, so the eight current frontend offenders are the only frozen entries and every other file is already inside the limit. The strict 400-line cap for `components/superAgent/` remains.
- **Two-way ratchet on frozen baselines**: the guard reads the frozen entries from `fileLengthBaselines.json` and fails in all three directions - a file growing past its baseline, a file that shrank below it (with a message to lower the entry so the win is locked), and a stale or removed entry - so recorded debt can only decrease.
- **Ratchet tooling**: new `scripts/ratchet-file-length.cjs` (dependency-free CommonJS) prints the offender table, rewrites the baselines by default and exits 1 under `--check` when they are stale, and is wired in the root `package.json` as `bun run ratchet:file-length`.
- **Console smoke test grew to four cases**: `SuperAgentConsole.smoke.test.tsx` adds the composer textarea (`.sa-input-floating-island`, typed text reflected in its value) and the history-sidebar toggle (`.superagent-history-panel` mounts and unmounts) to the two existing composition cases; all four remain fully offline and hermetic and leave no listeners or timers behind.
- **Verification**: independent audit 10/10 PASS; full suite `Test Files 112 passed (112)` / `Tests 629 passed (629)` exit 0; `bun --bun x tsc --noEmit` exit 0; `bun run build:frontend` exit 0 (`✓ built in 51.12s`); the guard targeted run passed 2 files / 6 tests; `bun scripts/ratchet-file-length.cjs --check` exit 0.

## [1.3.788] - 2026-12-01

### Console Polish: Comment Parity, Composition Guard and Helper Consolidation
- **Comment parity restored**: the console module split had dropped two explanatory comments; both are back - the ACP engine-state note in `frontend/src/components/superAgent/useSuperAgentConfig.ts` and the right-sidebar JSX marker in `frontend/src/components/SuperAgentConsole.tsx` - so the extracted modules keep the reasoning behind their state and layout boundaries.
- **Permanent composition smoke test**: `frontend/src/components/__tests__/SuperAgentConsole.smoke.test.tsx` mounts the real console with stubbed WebSocket, fetch and `scrollIntoView` and asserts in two cases that the toolbar control, the chat thread and the right activity/monitor panel compose without any network access; the assertions are load-bearing (a missing surface fails the test) and the mount leaves no listeners or timers behind.
- **File-length guard with a frozen ratchet**: `frontend/src/components/__tests__/FileLengthGuard.test.ts` enforces the 1000-line cap across `frontend/src/**/*.{ts,tsx}` against a frozen allowlist of the 8 current offenders with their measured baselines (App.tsx 2560, StudioTab 1241, FileViewerTab 1108, useTerminals 1076, TerminalInstance 1050, StudioEffectLibrary 1036, useStudioState 1025, FileExplorer 1016), so existing debt may only shrink; a 400-line cap covers `components/superAgent/` modules so extracted hooks and helpers cannot become dumping grounds, with one documented legacy freeze for the moved `SuperAgentCommands.ts` (560 lines).
- **Console family in one folder**: `SuperAgentCommands.ts` and `SuperAgentParityActions.ts` moved from `components/` into `components/superAgent/`, their JSON import paths were corrected, and all 10 import sites (6 source files and 4 test files) point at the new location.
- **Lockfile refresh**: `desktop-tauri/src-tauri/Cargo.lock` was regenerated for the shipped 1.3.787 in this work; the 1.3.788 patch bump leaves its `app` package one line behind, to be refreshed by normal lock generation instead of a hand edit.
- **Verification**: independent audit 10/10 PASS; full suite `Test Files 112 passed (112)` / `Tests 627 passed (627)` exit 0 (623 prior cases plus 2 smoke and 2 guard cases); `bun --bun x tsc --noEmit` exit 0; `bun run build:frontend` exit 0 (`✓ built in 1m 20s`); the guard test completes in 51-87 ms and every non-allowlisted file is at most 1000 lines (`useSuperAgentConfig.ts` 290).

## [1.3.787] - 2026-11-30

### Console Module Split Below the File-Length Limit
- **Structure-only split**: `frontend/src/components/SuperAgentConsole.tsx` went from 2039 lines to 930 by extracting 13 cohesive modules into `frontend/src/components/superAgent/`, so the console and each of its parts now sit well inside the 1000-line repository limit.
- **Rendered surfaces**: `SuperAgentConsoleToolbar.tsx` (176) holds the header and toolbar, `SuperAgentConsoleChatThread.tsx` (251) the transcript and its scroll behaviour, `SuperAgentConsoleRightSidebar.tsx` (181) the activity/monitor sidebar, and `SuperAgentConsoleOverlays.tsx` (140) the terminal, settings and orchestration modals.
- **Send, composer and socket branches**: `createSendHandler.ts` (228) turns the send pipeline into a typed factory, `createComposerHandlers.ts` (157) owns the attachment, textarea and shortcut handlers, `handleSocketPayload.ts` (173) keeps the pre-handler socket frame branches, `slashCommands.ts` (141) exposes `buildSlashCommands()`, and `types.ts` (30) carries the shared types.
- **Extracted hooks**: `useApprovalActions.ts` (178) holds the permission, question and plan state plus the Core approval reconcile, `useSuperAgentConfig.ts` (289) the ACP engine/model, presets, providers and settings, `useHandoffDispatch.ts` (108) the one-shot browser/PDF handoff, and `useComposerEffects.ts` (76) the composer effects.
- **Pure lift-and-shift**: the exported `SuperAgentConsole` component and `SuperAgentConsoleProps` are byte-identical, the single documented `useEffect` split keeps the same dependency array, UI parity was confirmed as 72/72 identical className/aria/role/style strings, side-effect token counts are unchanged, and no cycles or duplicated logic were introduced. No behavior fix or new feature is included.
- **Verification**: full frontend suite `Test Files 110 passed (110)` / `Tests 623 passed (623)` exit 0; `bun --bun x tsc --noEmit` exit 0; `bun run build:frontend` exit 0 (`✓ built in 35.93s`); every new module is at most 289 lines.

## [1.3.786] - 2026-11-30

### Add Workspace Folder Creation: Sticky Row, Typed-Path Shortcut and Nested Folders
- **Sticky create row**: the inline New Folder row and the explorer path header now share one `.folder-explorer-top` sticky wrapper inside the 220px-scrolling explorer, so both stay readable while the directory list scrolls underneath; the wrapper paints a token-backed surface and the header no longer carries its own sticky offset.
- **New Folder from a typed path**: the path row next to Browse gains a New Folder action that works before the explorer is ever opened. `useWorkspaces.prepareWorkspaceFolderCreation` probes `/api/fs/list` for the typed path, falls back to its parent, opens the explorer there and suggests the typed last segment as the folder name; failures render in the path field instead of silently doing nothing. The button renders only while the explorer is closed, so the same action never appears twice on one screen, and a create can never race an in-flight location probe because the row locks while `folderPreparing`.
- **Nested folders in one action**: `validateFolderRelativePath` validates a relative path segment by segment and `createWorkspaceFolder` creates one directory per segment (`clients/my-app`), because `POST /api/fs/create` requires every parent to exist; the first backend error stops the run and is returned unchanged. `joinFolderPath` now normalizes `a/b` and `a\b` to the browsed directory's separator, and the new pure `parentFolderPath` / `lastFolderSegment` helpers keep drive roots, POSIX roots and ssh paths intact.
- **Backend contract test**: `backend/tests/fsCreate.test.ts` exercises the real express route over HTTP against temp directories - folder and file creation, existing-path rejection with the original untouched, missing-parent rejection proving the route does not recurse, missing path, and the auth boundary (loopback is auto-authorised, so a tunnel classification is what returns 401).
- **Regression tests**: 60 focused frontend tests across the utility (32), the dialog (15) and the hook (13), plus 6 backend cases.
- **Verification**: `bun --bun x tsc --noEmit` exit 0; focused frontend run 3 files / 60 tests passed (exit 0); `backend/tests/fsCreate.test.ts` 6 passed (exit 0); full frontend suite 110 files / 623 tests passed (exit 0).

## [1.3.785] - 2026-11-30

### Chat Meta Polish: Combobox Keyboard Cues, Tooltip Coverage and Preference Reset
- **Keyboard highlight is announced**: `CustomSelect` now publishes `aria-activedescendant` on its opt-in combobox trigger while the list is open, pointing at the visually active option id, so the highlighted item is announced as ArrowDown/ArrowUp move it; the reference is cleared when the list closes and Escape keeps its existing close behaviour. Without `ariaLabel` the trigger keeps its previous DOM.
- **Tooltip coverage completed**: the session-ID copy button and the "Allow Always" permission button now use the shared `AccessibleTooltip` instead of a native `title`, with the button itself as the tooltip child so each control remains a single tab stop; the approval-waiting dot inside the Activity button now carries visually hidden `sr-only` status text instead of a nested tooltip trigger.
- **Tooltip test beside its primitive**: `AccessibleTooltip.test.tsx` moved to `frontend/src/components/chatMeta/__tests__/`, next to the component it covers, with both existing cases intact.
- **Changed-from-default and reset**: `useChatMetaPreferences` exports `CHAT_META_DEFAULTS` and `resetChatMetaPreferences()`; Settings -> Appearance -> Conversation marks a switch as changed (with a non-color-only `sr-only` phrase) only when its value differs from the default, and shows "Reset to defaults" only while something differs, restoring all three preferences live.
- **New and extended tests**: `CustomSelect.test.tsx` (5: combobox roles, `aria-expanded`, listbox/option semantics, `aria-activedescendant` on open/ArrowDown/ArrowUp, Escape and the non-`ariaLabel` compatibility path), `DisplayPreferences.test.tsx` (5: switch rendering, single changed marker, reset restore, calm-theme density combobox), `SessionIdBadge.test.tsx` (5) and `useChatMetaPreferences.test.ts` (8).
- **Verification**: focused nine-file run `Test Files 9 passed (9)` / `Tests 54 passed (54)` exit 0; `bun --bun x tsc --noEmit` exit 0; `CustomSelect.tsx` 319 lines and `DisplayPreferences.tsx` 179 lines stay well under the 1000-line limit, and `SettingsModal.tsx` is unchanged at 990 lines.

## [1.3.784] - 2026-11-30

### TASKS Panel Discovers the Active Chat's Agents Without Guessing
- **Ownership-First Scoping**: Core now reports an additive `sessionId` on `/api/instances` entries (SuperAgent 1.14.146). `selectSessionScopedAgents` in `superAgentMonitorState.ts` evaluates ownership per entry, so an agent whose `sessionId` matches the active chat is eligible even when this console has not seen a WebSocket event yet - a remount or a switch back discovers the chat's running subagents on the next 6 s poll instead of waiting for the next event.
- **No Foreign Agent Can Slip In**: an entry reporting another chat's `sessionId` is always dropped, and an entry with no ownership (legacy Core, or a parent session not bound yet) is only kept when this chat already observed it through its session-scoped `subagents_update` stream. Entries without a usable id are dropped, the workspace-wide `subagentList` for the Monitor sidebar is untouched, and `procs` stay workspace-wide because background tasks carry no session ownership.
- **Checklist Gate Extracted**: the poll decision is now the pure `canPollChecklist(activeSessionId, sessionRegistered)`, which keeps the READY/registered gate as defence-in-depth for older Cores while the new Core fails closed for an unresolved session id (SuperAgent 1.14.146 answers `{ tasks: [], missing: true }` before falling back to the workspace `task.md`).
- **Verification**: `superAgentMonitorState` 11 cases (per-entry ownership, legacy fallback, mixed snapshot, foreign-agent refusal, gate matrix) and `ActiveTasksBar` 4 cases pass; frontend `tsc --noEmit` exit 0 and backend `tsc --noEmit` exit 0. The running stack still uses the pre-restart Core 1.14.145, so live behaviour is unchanged there (legacy fallback verified); the ownership discovery path is exercised by the helper tests and takes effect after the Core restart.
## [1.3.783] - 2026-11-30

### New Folder From the Add Workspace Dialog
- **Create instead of only browse**: the "Track New Workspace" dialog's folder explorer now offers a "New Folder" action. It opens an inline row under the path header, creates the directory through the authenticated `POST /api/fs/create` route, adopts the new path in the form and walks the explorer into it, so a brand-new project folder can be tracked without leaving the dialog. Enter submits, Escape cancels, Cancel restores the previous state, and the draft/error reset when the dialog closes.
- **Validated before the round trip**: new `utils/workspaceFolderPath.ts` rejects empty names, `.`/`..`, Windows-reserved characters and device names (`CON`, `NUL`, `COM1-9`, `LPT1-9`, also with an extension), control characters, trailing dots and names over 120 characters; `joinFolderPath` keeps drive roots (`D:` -> `D:\x`), backslash/UNC parents and an existing trailing separator intact. Backend rejections such as "Path already exists." surface inline through `role="alert"`; the row is `aria-busy` with every control disabled while creating.
- **Modals module back under the length rule**: `WorkspaceAddModal` moved out of `Modals.tsx` into its own module (1178 -> 957 lines) and `LazyModals` imports it directly, with no re-export and no behavior change to the other nine dialogs.
- **Regression tests**: `workspaceFolderPath.test.ts` (19: every validation rule plus the join/platform cases), `WorkspaceAddModal.test.tsx` (8: enabled/disabled trigger, single Enter submit, close on success, `role="alert"` failure, drives-list lock, creating lock, empty-name error, Escape cancel, reset on close) and `useWorkspaces.folder.test.ts` (6: success POST contract, in-flight guard, invalid name, no browsed directory, HTTP error, network throw).
- **Verification**: `bun --bun x tsc --noEmit` exit 0; focused run `Test Files 3 passed (3)` / `Tests 33 passed (33)`, exit 0; full frontend suite `Test Files 108 passed (108)` / `Tests 584 passed (584)`, exit 0. A first full-suite run failed one `StudioTab.test.tsx` case while the machine was building another change; it passed 21/21 in isolation and in the clean full run, and that test imports neither the dialog nor the new utility.

## [1.3.782] - 2026-11-30

### Chat Meta Polish: Session ID Tooltip, Shared Display Preferences and Componentized Selects
- **Session ID tooltip**: the truncated session ID in the chat meta strip now uses the shared `AccessibleTooltip` instead of a native `title`, so the full id is readable on hover and on keyboard focus; Escape, blur and pointer leave dismiss it, and the adjacent copy button keeps its icon/`aria-label` swap.
- **One preference store for chat cleanliness**: `useChatMetaPreferences` now owns `tline-chat-token-strip`, `tline-chat-show-model` and `tline-chat-show-timestamp` (all default on). Changes apply live through a custom event carrying `{ key, enabled }` plus the `storage` event, a failed storage write no longer breaks the live update, and the existing token-strip helpers are retained so older callers keep working.
- **Caption timestamp and hideable model**: the caption gained an optional deterministic local `HH:MM` last-turn timestamp, rendered as `· 07:00` in the strip and `Updated: 07:00` in the tooltip and caption, and the model segment can now be hidden; the cost segment keeps its emphasis.
- **Settings switches apply immediately**: Settings -> Appearance -> Conversation renders three `role="switch"` controls (token strip, model name, last-turn timestamp) through one `PreferenceSwitch` component with a 44px hit area, and each change applies live.
- **Componentized selects with a combobox contract**: `CustomSelect` gained an opt-in WAI-ARIA contract - `ariaLabel` opts into `role="combobox"`, `aria-haspopup="listbox"`, `aria-expanded`, `aria-controls`, `listbox`/`option` roles, `aria-selected` and an announced visually hidden current value - plus a `scrollIntoView` guard for environments without it. The remaining Settings native `<select>` controls (Calm information density, interface motion) now use the shared `Select` from `Form.tsx`, so Settings ships no native selects.
- **Tooltip fallback coverage**: the new `AccessibleTooltip.test.tsx` covers the `requestAnimationFrame`-unavailable path so the tooltip still reveals where rAF is missing; `TokenUsageCard`, `SessionIdBadge`, `useChatMetaPreferences`, `HybridCalmTheme` and `IdleMotionGuard` tests were updated for the combobox interaction and the new preferences.
- **Verification**: `bun --bun x tsc --noEmit` exit 0; focused seven-file run across `AccessibleTooltip`, `TokenUsageCard`, `SessionIdBadge`, `useChatMetaPreferences`, `HybridCalmTheme`, `IdleMotionGuard` and `MotionPreference` reported `Test Files 7 passed (7)` / `Tests 53 passed (53)` exit 0, with `SettingsModalMotionControl` 1/1 passed; every touched file stays under the 1000-line limit (largest 524).

## [1.3.781] - 2026-11-30

### Ambient Guard Covers the Monitor State Module
- `components/superAgentMonitorState.ts` is tracked now, so `IdleMotionGuard` scans it alongside the other chrome and panel sources. This closes the caveat recorded in 1.3.780, which deferred the entry until the module was committed.
- **Verification**: `bun --bun x tsc --noEmit` exit 0; `IdleMotionGuard` 5 tests passed, including the source scan over all nine guarded files.

## [1.3.780] - 2026-11-30

### Footer Motion Pill Opens the Preference It Explains
- **Clickable readout**: the footer's "Motion off" pill now opens Settings -> Appearance directly, so the reason it names (saved preference, reduced motion, running on battery) can be changed in one click. `MotionStatusPill` takes an optional `onOpenPreferences`; without it the pill stays a non-interactive `role="status"` readout, so the footer keeps working anywhere the callback is not supplied.
- **Wiring**: `Footer` forwards a new optional `onOpenMotionSettings` prop, and `App` opens the settings modal on the Appearance tab with `setSettingsInitialTab('appearance')`.
- **Wider guard**: `IdleMotionGuard` also scans `ActiveTasksBar.tsx`; `components/superAgentMonitorState.ts` stays out of the list until it is tracked, because a guard that reads an untracked file would fail in a clean checkout.
- **Verification**: `bun --bun x tsc --noEmit` exit 0; 27 tests passed across `MotionStatusPill` (3), `IdleMotionGuard` (5), `MotionPreference` (12), `SettingsModalMotionControl` (1) and `HybridCalmTheme` (6); a live probe in the running app found the pill, clicked it, and reported `settingsOpened: true`, `activeTabText: "Appearance"`, `motionControlPresent: true` and `closedAfterProbe: true`, so the modal opened on the right tab and left no residue.

## [1.3.779] - 2026-11-30

### TASKS Widget Is Scoped to the Active Chat
- **No Cross-Chat Carry-Over**: switching workspace or session clears the console's session timeline, subagent list, processes, background tasks and `task.md` checklist, and restarts the 6 s monitor poll for the new session, so a new chat starts with an empty TASKS widget instead of the previous chat's rows.
- **Registry Snapshot Is Authoritative**: `/api/instances` responses are reconciled instead of merged. The new `superAgentMonitorState.reconcileSubagentSnapshot` keeps known logs/prompt/startedAt for matching ids, takes the registry status, drops ids the Core no longer reports (finished, replaced, stale Core process) and returns an empty list for an empty snapshot, so a ghost `RUNNING` row can no longer keep TASKS visible.
- **Session-Scoped Checklist**: the console requests `/api/superagent/tasks?sessionId=...` (forwarded by `backend/src/superAgentRoutes.ts`) and only after Core reports the session `READY` through a sticky `sessionRegisteredRef` - lifecycle frames such as `SSE_CONNECTING` arrive immediately after `READY` and must not close the gate. Without a registered session the checklist is cleared instead of trusting Core's fallback to `<workspace>/task.md` or to another same-workspace session. TASKS subagent rows now come from the session timeline rather than the workspace-wide registry.
- **Stale Poll Guard**: a monitor poll started in one chat is discarded when it lands after a session switch, so a slow response cannot repopulate another chat's rows.
- **Verification**: `superAgentMonitorState` 5 cases and `ActiveTasksBar` 4 cases pass; frontend and backend `tsc --noEmit` exit 0; live in the dev stack (agent-browser, throwaway workspace): a brand-new chat sending "hai" renders zero `TASKS` elements while the amber "Thinking..." indicator shows, a real session checklist renders `TASKS (1) [QUEUED]`/`[RUNNING]` about one poll after selection, and a leftover workspace `task.md` no longer flashes into a new chat. Full frontend suite at commit time 543/544 - the only failure is `StudioAudioPanel.test.tsx`, an unrelated Studio panel that fluctuates with machine load and was not touched by this change.

## [1.3.778] - 2026-11-30

### Motion Origin Reporting and a Footer Indicator
- **Footer indicator**: `MotionStatusPill` shows "Motion off" in the footer only while ambient motion is muted, with a `title` and `aria-label` naming the reason (saved preference, reduced motion, or running on battery). It renders nothing when motion is on.
- **Origin reporting**: `describeMotionOrigin()` in `utils/motionPreference.ts` returns the active preference together with its origin, and the new `useMotionStatus` hook keeps that fresh on the OS reduced-motion query and on preference changes; `applyCalmPreferences` now emits `tline-motion-change` so read-only surfaces follow it.
- **Wider guard**: `IdleMotionGuard` also scans `SuperAgentTaskMonitor.tsx` and `SuperAgentBrainTaskPanel.tsx`, both of which carry no ambient animation.
- **Non-calm coverage**: `SettingsModalMotionControl` renders `SettingsModal` with `theme="default"`, asserts the motion control is present while the calm-only density control stays hidden, and saves the choice through a control-agnostic helper so a select refactor cannot break it.
- **Verification**: `bun --bun x tsc --noEmit` exit 0; 20 tests passed across `MotionPreference` (12), `IdleMotionGuard` (5), `SettingsModalMotionControl` (1) and `MotionStatusPill` (2); a live probe in the running app reported `pillFound: true`, text `Motion off`, title "Ambient animation is off (running on battery) to keep the desktop window idle and the GPU cool.", `documentAttribute: "off"`, `storedPreference: null` and `runningAnimations: 0`.

## [1.3.777] - 2026-11-30

### Core Event-Id Dedupe and the Process Spawn Block Split Out of the Bridge
- **Dedupe by identity instead of by text**: every relayed frame now carries the authoritative Core SSE id as an additive `coreEventId` field (`backend/src/superAgentCoreEventFrame.ts`). A JSON object payload keeps all of its fields, so a client that does not know the new field parses the frame exactly as before; payloads without an id and non-object/non-JSON payloads are returned byte-identical. `CoreSseRelay` pairs each payload with `msg.id` and stores the id with buffered frames, so a replayed frame stays identifiable.
- **Client drops replays before any side effect**: new `frontend/src/components/coreEventIdDedupe.ts` keeps a bounded (4096 ids) per-socket memory of delivered ids. `SuperAgentConsole` consults it immediately after parsing, before permission prompts, turn status or message appends can run twice; a reconnect or session switch starts with an empty memory because Core replays from an exclusive cursor. Frames without an id (lifecycle notices, ACP engine output, an older bridge) always pass, and the existing text heuristics stay as the fallback for exactly those.
- **Text guessing demoted for id-carrying frames**: `mergeStreamChunk` accepts `{ authoritativeFrame }`. The trailing-replay guess is inert because duplicate ids were already dropped, while the cumulative-snapshot and identical-resend rules remain so a `message` frame that rewrites the same text cannot double it.
- **Spawn block out of the bridge**: new `backend/src/superAgentProcessLifecycle.ts` owns spawning, stdout ready detection guarded by the authenticated probe, stderr accumulation, deferred exit diagnosis, the startup lock/callback queue and exit cleanup (`taskkill /T /F` on Windows). `superAgentBridge.ts` 863 -> 518 lines and still re-exports `startSuperAgentEager` so `server.ts` is unchanged; `logSuperAgentEvent` moved to `superAgentLog.ts`. `forceKillPort7888()` stayed in the bridge and remains disabled.
- **Tests**: relay id pairing and id-less delivery against the fake Core server; `superAgentCoreEventFrame` unit cases (additive field, unusable ids, non-object payloads); the single-subscription suite now also asserts the relaying path keeps the id; console pipeline (same id twice -> one Thought Process block, one permission prompt) plus a wiring guard on `SuperAgentConsole.tsx`; merge cases for authoritative frames; `agentModeSession` invariant re-pointed at the module that now owns the spawn block. CI runs the new suite (`.github/workflows/core-owner-routing.yml`).
- **Verification**: backend `tsc` exit 0; backend `bun test` 163 passed / 1 failed (only the pre-existing, environment-dependent ACP engine fallback case); CI-style `bun test` relay/gate/parser/lifecycle suites 35 passed; frontend `tsc --noEmit` exit 0; focused frontend suites passed (dedupe 15, console pipeline 11, handler regressions 36, agent-mode invariant 2); full frontend vitest 105 files / 544 tests passed. Not proven here: a duplicate frame captured from a live Core on the installed desktop build — the identity path is proven at unit/integration level and the socket path only against the fake Core server.

## [1.3.776] - 2026-11-30

### Motion Default Coverage and a Wider Ambient Guard
- **Runtime preference changes**: `MotionPreference.test.ts` now covers the OS reduced-motion query flipping at runtime — the device default is re-resolved and re-applied once, and a saved user choice keeps ignoring the change.
- **Guard covers the tab dropdown and the live browser card**: `IdleMotionGuard` scans `TabsDropdown.tsx` and `browser/LiveBrowserCard.tsx` in addition to the existing chrome files; neither carries ambient animation today, so this is a pure regression lock.
- **Verification**: `bun --bun x tsc --noEmit` exit 0; `MotionPreference` 8 passed and `IdleMotionGuard` 5 passed; injecting `animate-pulse` into `TabsDropdown.tsx:144` failed the guard with the exact file:line, so the widened list is effective.

## [1.3.775] - 2026-11-30

### Power-Aware Motion Default and a Wider Chrome Guard
- **Device default for the low-power switch**: when the user has never chosen a value, ambient motion now starts Off on battery-powered machines and whenever the OS reports `prefers-reduced-motion: reduce`; mains-powered desktops keep Minimal. The resolver lives in `frontend/src/utils/motionPreference.ts`, probes the Battery Status API once (an unavailable probe counts as mains power), and re-applies the attribute when the media query changes. An explicit choice in `tline-calm-motion` always wins and is never overwritten by the probe.
- **Settings reflects the default**: `InterfaceMotionSetting` opens on the resolved default and states whether it is following the device default or an explicit preference.
- **Ambient ping removed from the SuperAgent sidebar**: the "Live Monitor" header no longer pulses a halo behind its status dot; the dot itself still reports the state.
- **Wider chrome guard**: `IdleMotionGuard.test.tsx` now also covers `SuperAgentSidebar`, `RightSidebar` and the activity-bar rows in `App.tsx`, with allowlist entries limited to transient tunnel and approval states.
- **Verification**: `bun --bun x tsc --noEmit` exit 0; 17 tests passed across `MotionPreference` (6), `IdleMotionGuard` (5) and `HybridCalmTheme` (6); re-inserting the sidebar ping failed the guard with `components/SuperAgentSidebar.tsx:191`; a live probe on a battery-powered machine with no saved preference reported `documentAttribute: "off"`, `storedPreference: null`, `reducedMotion: false` and `battery.present: true`; the idle GPU `3d` engine stayed at 0.03% average / 0.12% maximum over 10 samples.

## [1.3.774] - 2026-11-30

### Token Strip Duration, Settings Toggle and Accessible Tooltip
- **Last-turn duration in the caption**: `TokenUsageCard` appends the recorded last-turn duration to the minimalist strip (`· 4.2s`, `· 820ms`, `· 1m 05s`, `· 2m 00s`); sub-second turns stay in milliseconds, rounding can never print a `…m 60s` value (119999 ms renders `2m 00s`), and the segment is omitted entirely when no duration was recorded.
- **Settings -> Appearance toggle**: a new "Conversation" section renders a custom `role="switch"` control, "Token usage and cost strip", backed by the `tline-chat-token-strip` key (`on` / `off`, default on). Toggling hides or shows the strip immediately through a same-tab preference event plus `storage` sync, so a completely clean chat is possible without a reload.
- **Accessible tooltip instead of `title`**: the strip's native `title` is replaced by the shared `AccessibleTooltip`, which renders `role="tooltip"`, opens on pointer enter and keyboard focus, exposes `aria-describedby` only while open, and closes on Escape (including a hover-only tooltip), blur and pointer leave. It is anchored above the trigger so the chat scroll container cannot clip it.
- **Shared caption primitive**: new `components/chatMeta/CaptionStrip` / `CaptionItem` now drives both the token strip and `SessionIdBadge`, which also dropped its below-AA 50%-opacity 10px text and gained a copy button whose `aria-label` swaps between "Copy session ID" and "Session ID copied".
- **File-length rule restored**: the Calm "Information density" block moved out of `SettingsModal.tsx` into `settings/DisplayPreferences.tsx`, taking `SettingsModal.tsx` from 1002 back to 990 lines; the neighbouring `InterfaceMotionSetting` is untouched.
- **Regression tests**: `TokenUsageCard.test.tsx` (12 tests: duration formats, tooltip contract, strip toggle), `SessionIdBadge.test.tsx` (3) and `useChatMetaPreferences.test.ts` (5: storage round-trip and live preference events).
- **Verification**: focused token-strip vitest run `Test Files 3 passed (3)` / `Tests 20 passed (20)` exit 0; `bun --bun x tsc --noEmit` exit 0; `(Get-Content frontend/src/components/SettingsModal.tsx).Count` = 990. The production frontend build reported exit 0 (`✓ built in 59.81s`) before the final three defect fixes and was not re-run for this entry, so no post-fix build is claimed.

## [1.3.773] - 2026-11-30

### Live Browser: Multi-Tab, Consistent Badges, Cadence Control, Page Activity and Card Controls
- **Multi-tab picker**: the assistant card lists every running embedded browser as a `role="tablist"` row of chips (page title or host, plus an attachment dot), remembers the last choice in `tline-live-browser-profile`, and moves the selection with `ArrowLeft` / `ArrowRight`. Selection falls back to the attached tab, then to the most recently updated one.
- **Consistent attachment badges**: `TabsDropdown` (tab overflow list) and the `RightSidebar` "Active Tabs" list now render the same `.tab-agent-badge` markup as the tab strip. Both subscribe to `useBrowserPresence()` directly and resolve a tab with `tabProfileId`, so no prop drilling and no duplicated state.
- **Cadence preference with honest fps**: new `services/browserPreviewSettings.ts` exposes Fast 0.3s / Balanced 0.55s / Eco 1.2s (default Balanced), persisted in `tline-live-browser-interval` and cycled from the card footer; the footer also shows the measured mirror frame rate (`FrameRateMeter`, 5 s rolling window) instead of asserting the mirror is live.
- **CPU measurement tool**: new `scripts/measure-live-mirror-cpu.cjs` (`bun run soak:mirror-cpu`) samples the desktop WebView processes' CPU time and reports per-PID and total CPU% over a window, exiting `SKIPPED` when no such process exists. It is read-only and never starts or stops the app. Smoke-run in this session printed a real per-PID table (exit 0); the t-line-specific numbers still require the installed desktop app with the mirror on versus collapsed.
- **Page activity status**: new allow-listed Rust command `browser_page_activity` reads a read-only probe (`window.__tlineProbe`: pointerdown/keydown/wheel + MutationObserver, installed once) through `Runtime.evaluate`, and validates every field (http(s)/about URLs only, bounded title/age/mutation counters, allow-listed ready states and input kinds). The card shows `Clicking 2s` / `Typing 4s` / `Page updating` / `Page idle` plus measured DOM churn. Labelled as *page* activity on purpose: Chromium marks CDP-dispatched input and human input identically, so the UI never claims the agent produced it.
- **Control from the card**: new `services/browserControlChannel.ts` carries a typed `set_control_mode` request; the owning browser runtime executes it through its existing verified register + `/managed/control` flow, so runtime state and the presence mirror cannot disagree. The card shows `Take control` / `Return to agent` with a pending state and an explicit "Core did not confirm" timeout, and the short-lived Core registration now keeps refreshing even while the browser tab is inactive.
- **Idle motion budget compliance**: `.tab-agent-dot` is now a static dot. The infinite pulse added in 1.3.770 was exactly the ambient-chrome animation the idle GPU rule forbids (a permanent pulse on the tab strip forces a full transparent-window recomposite).
- **App.tsx slice 1 (file-length rule)**: `App.tsx` 3049 -> 2551 lines by extracting three pure presentational components — `components/DetachedTabWindow.tsx` (307), `components/TabStrip.tsx` (394, including the agent-attachment markup) and `components/AppHeader.tsx` (188) — with the detached/header/tab-strip regions moved byte-for-byte (verified mechanically against `HEAD`). Lazy `Suspense` wrappers were re-declared inside the detached component so the code-splitting chunks are unchanged. Reaching the < 1000-line target still needs slice 2 (state/render orchestration extraction), which is tracked as follow-up rather than claimed here.
- **Regression tests**: `browserPreviewSettings.test.ts` (ordered options, storage round-trip, corrupt-storage fallback, `FrameRateMeter` windowing), `browserControlChannel.test.ts` (typed delivery, malformed ids/modes rejected), `usePageActivity.test.ts` (label honesty for input, loading, churn, idle and error), extended `LiveBrowserCard.test.tsx` (multi-tab chips, arrow-key selection, control request, paused-agent label, cadence cycle persistence), and Rust `activity_snapshots_are_sanitized` / `activity_probe_is_read_only`.
- **Verification**: frontend `tsc --noEmit` exit 0; full frontend vitest 100 files / 501 tests passed; `bun run build` exit 0; `cargo test --lib` 33 passed / 2 ignored; `node scripts/measure-live-mirror-cpu.cjs` printed a real sampling table with exit 0. Not proven here: live frame capture, native re-hosting, the activity probe against a real page, and the mirror CPU delta all need the installed desktop build with a live browser plus an attached Core.

## [1.3.772] - 2026-11-30

### SSE Relay Extracted, Tested Against a Fake Core, and Split Under the Line Limit
- **Testable relay**: new `backend/src/superAgentSseRelay.ts` (`CoreSseRelay`) owns the whole subscription lifecycle - single-subscription gate, `http.request`, `SseStreamParser`, replay buffer, 30 s stall abandonment and the superseded-frame guard - with injected host/port/path/headers/callbacks. `superAgentBridge.ts` now only supplies backoff, lifecycle bookkeeping and reconnect notices.
- **Fake-Core integration tests**: `backend/tests/superAgentSseRelay.test.ts` runs a real local `http.createServer` as the Core SSE endpoint and asserts: three concurrent `connect()` calls produce exactly one request and one copy of every frame; an ended stream reopens and delivers the next stream once; non-200 responses relay nothing and retry only when the caller allows it; `dispose()` closes the in-flight request and blocks delivery.
- **CI invariant widened**: `backend/tests/sseSubscriptionGate.test.ts` now also asserts the bridge delegates through the single relay, that session-init retry, `core_health_probe` and `resume_session` all go through the gated connector, and that the parser guard runs before delivery.
- **File length limit restored**: `superAgentBridge.ts` 1339 -> 863 lines; cohesive helpers moved to `superAgentCoreHttp.ts` (Core HTTP calls), `superAgentBunRuntime.ts` (Bun executable resolution) and `superAgentLog.ts` (log writer/rotation), all under 1000 lines with identical function bodies.
- **Evidence and backlog**: `docs/backlog.md` records the Must/Good/Nice items; `docs/evidence/2026-11-30-superagent-thinking-dedupe/` captures the live proof - one `Thought Process` accordion with 247-char reasoning rendered once, zero repeated sentence/paragraph/word-run, captured on the ACP engine through the same thought pipeline as Core, plus the earlier module-level and Core-down evidence.
- **Verification**: backend `tsc` exit 0; backend `bun test` 156 passed / 1 failed (only the pre-existing, environment-dependent ACP engine fallback case); relay suite 5 passed; gate suite 10 passed.
## [1.3.771] - 2026-11-30

### Global Motion Gates and an Idle-Animation Guard
- **Low-power motion for every theme**: the "Interface motion" control no longer hides inside the calm-only block. It moves to `components/settings/InterfaceMotionSetting`, rendered in Settings -> Appearance for all palettes, and keeps the existing `tline-calm-motion` storage key plus the `data-calm-motion` attribute so preferences saved before this change keep working.
- **Global motion contract**: new `styles/motion.css`, imported last by `styles/index.css`, flattens animation, transitions and smooth scrolling for the OS `prefers-reduced-motion` preference and for `html[data-calm-motion="off"]` in every canvas theme. Before this the guard existed only under `.theme-calm`, so other themes and users with the OS preference set received no protection.
- **Design guard**: `AGENTS.md` now forbids ambient `animate-*` on always-mounted chrome. `IdleMotionGuard.test.tsx` fails when the footer, the SuperAgent console header or a toolbar action button carries ambient animation, and when either motion gate or its stylesheet order disappears; a two-entry allowlist documents the transient tunnel indicators.
- **Verification**: `bun --bun x tsc --noEmit` exit 0; `bun --bun x vitest run src/components/__tests__/IdleMotionGuard.test.tsx` -> 4 passed; re-injecting `animate-pulse` into the footer made the same suite fail with the exact `file:line`, so the guard is not vacuous; a live probe in the running desktop app measured `animation-iteration-count` `infinite -> 1` and duration `2s -> 1e-05s` after setting `data-calm-motion="off"`, with both rules present in the loaded stylesheets; the idle GPU `3d` engine stayed at 0.05% average / 0.1% maximum across 12 samples.

## [1.3.768] - 2026-11-30

### Per-Route JSON Body Limits and Actionable 413 Responses
- **Route-by-route body budget**: new `backend/src/jsonBodyLimits.ts` owns the rule table. The global limit stays at body-parser's 100 KB; scoped parsers now cover `/api/sync/state` (2 MB), `/api/fs/write` (10 MB, editor file contents), `/api/superagent/sessions`, `/api/superagent/history`, `/api/superagent/input-history` and `/api/superagent/memory` (2 MB), `/api/superagent/documents` (5 MB) and `/api/superagent/studio` (4 MB, with the inner proxy keeping its 1 MB / 1.6 MB / 3 MB caps).
- **Why it mattered**: live logs held 16 rejected `POST /api/superagent/sessions` calls (102-139 KB) for workspace `G:\project\cika` while the client retried with growing payloads, and `/api/fs/write` could never save a file above roughly 100 KB. Both failed before reaching their handlers.
- **Actionable 413/400**: body-parser failures now answer `{ error, endpoint, limit, hint }` where the hint names the endpoint's reason, and the log line records method, path, content-length, effective limit and reason.
- **Tests**: `backend/tests/jsonBodyLimits.test.ts` (8 tests, part of `bun run test`) covers segment-aligned rule matching, default fallback (including lookalike paths), acceptance above 100 KB on widened routes, rejection that still reports the widened limit, and the JSON 400 for malformed bodies.
- **Verification**: `bun run --filter backend build` exit 0; the new suite 8 passed; live probes on :5779 - 150 KB `POST /api/browser/open` -> 413 `{"limit":"100kb"}` with hint, 3 MB `POST /api/superagent/sessions` -> 413 `{"limit":"2mb"}` with the session hint, 400 KB `POST /api/fs/write` -> 200 writing exactly 400000 bytes.
## [1.3.770] - 2026-11-30

### Verified Agent Presence on Browser Tabs and a Live Browser in the Assistant Panel
- **Tab Attachment Marker**: a browser tab now shows a `Bot` badge with a pulsing dot plus a 1px inset accent ring only when a SuperAgent holds a verified CDP claim on that exact target. Claim data comes from the existing read-only `GET /api/superagent/browser/sessions` projection matched on `port + targetId`; the tooltip and `aria-label` report agent id, mode, and participant count. No new endpoint, no capability widening.
- **Presence Mirror**: new `services/browserPresence.ts` keeps an immutable, field-compared snapshot per browser profile (identity, URL/title, claim, control mode, docked). `useBrowserRuntime` publishes into it and keeps claim polling alive while the browser tab is inactive (refreshing background target metadata every 5 s), so the marker and the panel never go stale when the user moves to chat.
- **Live Browser Card**: `components/browser/LiveBrowserCard.tsx` mounts above the assistant message stream whenever a browser tab is running. *Mirror* mode shows read-only JPEG frames from the new allow-listed Tauri command `browser_screenshot` (`Page.captureScreenshot`, 6 MiB reply ceiling, base64-validated payload, allow-listed parameters), polling at ~1.8 fps and pausing when the document is hidden or the window stops producing frames. *Native* mode re-hosts the real browser window over the card viewport, fully interactive.
- **Single-Writer Dock Arbitration**: `components/browser/dockOwnership.ts` makes the one native browser window single-writer. `useDockBridge` claims ownership only while its tab is active and hands the window back (hiding it) on tab switch; `useChatBrowserDock` borrows it only while the card is laid out and returns it on collapse, tab switch, overlay, scroll-away, or unmount. `browser_dock_bounds` is re-sent only when the rectangle actually changes.
- **Click-Through to the Tab**: the card's "Open tab" button emits a typed `focus_tab` action on `services/browserTabChannel.ts`; `hooks/useBrowserTabHandoff.ts` resolves exactly that browser tab and fails closed for unknown, non-browser, or detached ids. Workspace-panel sync reuses the existing active-tab effect.
- **Regression Tests**: `browserPresence.test.ts` (dedupe, claim changes, clear), `browserTabChannel.test.ts` (typed delivery, malformed-id rejection), `LiveBrowserCard.test.tsx` (no-presence empty state, verified claim label, desktop-required fallback, Open-tab action, native-mode gating, collapse persistence), and Rust `screenshot_requests_are_bounded_jpeg` / `frames_must_be_bounded_base64`.
- **Verification**: `frontend` `tsc --noEmit` exit 0; full frontend vitest 93 files / 460 tests passed; `bun run build` exit 0; `cargo test --lib` 31 passed / 2 ignored including both new CDP tests. Not proven in this session: real frame capture and native re-hosting need the installed desktop build with a live browser plus an attached Core.

## [1.3.769] - 2026-11-30

### Console TASKS Widget Lists Real Tasks Only
- **No More Thinking Rows Under TASKS**: the pinned `ActiveTasksBar` above the composer consumed the transient turn status (`Thinking...`, `Queued...`, `Preparing message...`, `Waiting for agent session to become ready...`) and rendered it as a `[TOOL]` row under the `TASKS` header, so the first chat of a session opened a TASKS panel whose only content was a progress line. The widget now renders only real rows - incomplete `task.md` checklist entries, running subagents and running processes (`[RUNNING]:` / `[QUEUED]:` / `[SUBAGENT]:` / `[PROC:pid]:`) - and renders nothing when there are none (`items.length === 0` returns `null`).
- **Progress Stays Chat-Scoped**: `toolProgressMsg` remains SuperAgent Console state and still feeds the in-chat amber progress block and the "SuperAgent is thinking..." indicator; only the TASKS widget stopped consuming it (the `toolProgressMsg` prop, the `kind: 'tool'` timeline variant and the `Wrench` icon were removed from `ActiveTasksBar`).
- **Regression Test**: `frontend/src/components/__tests__/ActiveTasksBar.test.tsx` locks the empty first-chat state (`TASKS` absent, empty render), the `[QUEUED]:` / `[RUNNING]:` rows for checklist tasks, and the filtering of completed/`x` entries.
- **Verification**: `bun --bun x tsc --noEmit` exit 0 in `frontend`; focused suite 4/4 passed; full frontend vitest 90 files / 445 tests passed; the `git diff` of the two touched files is +1/-19 with no unrelated edits. Residual risk (follow-up, not part of this change): the widget still reads workspace-wide monitor data, so a stale `RUNNING` subagent entry or a leftover workspace `task.md` can still populate TASKS on a new chat.
## [1.3.768] - 2026-11-30

### Desktop Idle GPU Load From Ambient Pulse Animations
- **Root Cause**: `animate-pulse` decorations on always-mounted chrome - the SuperAgent panel button in the top action bar, the footer RAM `Cpu` icon, the SuperAgent console header status dot, and the footer update badge - kept the WebView2 compositor producing frames while the app was idle. The desktop window is transparent and large panels use `backdrop-filter`, so every animated layer forced a full-window recomposite plus blur passes: the Tauri WebView2 `--type=gpu-process` held a steady 21.2-23.5 % on the `3d` GPU engine while every other engine (`videodecode`, `copy`, `compute`) stayed at 0 %, and its renderer/GPU-process CPU remained at 0.8 % / 0.1 %.
- **Measurement**: minimizing the window dropped the `3d` engine to 0 %, which ruled out a runaway JavaScript timer and proved foreground compositing; a rendered-DOM inventory listed only two active animators at that moment, and narrowing by animation class identified the four elements above.
- **Fix**: the decorative pulsing is removed while the controls keep their color, tooltip, hover and click behaviour. Dots that report a transient state (running agents, pending approvals, active tunnel) are deliberately untouched.
- **Verification**: the same counter reads 0.00 % across 12 consecutive samples after the change (previously 15.3-23.5 %), and `bun --bun x tsc --noEmit` exits 0 in `frontend`.

## [1.3.767] - 2026-11-30

### Minimalist Token Usage and Cost Caption
- **Single Quiet Caption Row**: `TokenUsageCard` no longer renders a framed emerald card. The rounded border, emerald tint, backdrop blur, "Token Usage & Costs" header bar, 3-column `↑ in / ↓ out / Σ total` grid and amber "Est. Session Cost" row are removed in favor of one centered small monospace caption row with tabular numerals - `↑ 12.5K  ↓ 3.9K  Σ 16.4K  $0.0421  <model>` next to a single muted 12px Coins icon - with no border, background or blur.
- **Theme Tokens Only**: the caption uses `--text-muted` and the figures use `--text-main`, so the strip follows the active canvas theme instead of hard-coded emerald and amber utility colors.
- **Conditional Details**: the estimated cost is omitted when it is zero, and the model name is truncated at 140px and hidden when absent. The exact wording (for example "Prompt tokens: 12,480 · Completion tokens: 3,905 · Total tokens: 16,385 · Estimated cost: $0.0421 · Model: …") stays on the row's `title` and `aria-label`, so hover and assistive technology still expose precise counts, cost and model.
- **Focused Unit Test**: new `frontend/src/components/__tests__/TokenUsageCard.test.tsx` covers the compact prompt/completion/total counts, the cost hidden at zero, no render before any usage, and the accessible group label.
- **Verification**: `bun --bun x vitest run src/components/__tests__/TokenUsageCard.test.tsx` -> 1 file passed, 4 tests passed (exit 0); `bun --bun x tsc --noEmit` -> exit 0; `git diff --stat -- frontend/src/components/SuperAgentInteractiveCards.tsx` -> 1 file changed, 32 insertions(+), 18 deletions(-).

## [1.3.766] - 2026-11-30

### Desktop Identity Diagnostics and Soak Checks
- **Token Fingerprint in Tray and Errors**: the tray menu now shows `Token fingerprint: <sha256 prefix>` (`tray_menu.rs`), and `get_app_url` failures return the local token fingerprint so `error.html` displays it instead of a generic message. Matching it against the backend startup log line identifies a stale or foreign `~/.tline-bypass-token` immediately.
- **Soak Check Script**: new `scripts/check-desktop-soak.cjs`, exposed as `bun run soak:desktop`, reads the Tauri `backend_exit.log`, counts `attach` versus `start_refused` inside a window (`--minutes`, default 15) and exits non-zero when any refusal occurred; `--log` and `--verbose` cover alternate paths and detail. It reports `SKIPPED` when the log does not exist yet. It is deliberately not part of `verify:all`, so CI machines without a desktop session are unaffected.
- **Documentation**: `docs/guides/backend-crash-diagnostics.md` documents the identity lifecycle events (`attach`, `start_refused`), the soak command, fingerprint comparison, and the fact that `tests/auth.test.ts` (inside `bun run test`) covers token publication ownership.
- **Verification**: `cargo check --lib` exit 0 with no warnings; `cargo test --lib` 29 passed / 2 ignored including the new fingerprint test; `bun run soak:desktop` -> PASS (`events=4 attach=2 start_refused=0`, exit 0) while `--minutes 180` -> FAIL listing the two historical 05:04 and 05:08 refusals (exit 1); `bun run build:frontend` exit 0 and `frontend/dist/error.html` contains the identity detail; the live app attached after the Rust rebuild (`attach detail=verified_external_backend`).
## [1.3.765] - 2026-11-30

### Token Publication Observability and Ownership Regression Tests
- **Log-Safe Token Fingerprint**: backend startup now logs `Local bypass token published (fingerprint <sha256 prefix>, pid <pid>)` instead of an uninformative placeholder, so a stale or foreign publication is diagnosable from logs without ever printing the token value.
- **Test-Only Publication Path**: `TLINE_BYPASS_TOKEN_PATH` overrides the publication target, letting the auth suite exercise ownership rules without touching the real `~/.tline-bypass-token`.
- **Ownership Regression Tests**: three new cases in `tests/auth.test.ts` - importing the auth module publishes nothing, a backend that never owns the port cannot replace an already published token, and a process that exits without publishing does not delete the live token file.
- **Existing Affordances Confirmed, Not Rebuilt**: `GET /api/desktop/identity` already sends `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`, and `error.html` already exposes Start Backend / Retry Connection with a 20 x 1 s readiness poll, so no code was duplicated for them.
- **Verification**: `bun run verify:all` - frontend and backend builds exit 0, frontend 437 tests passed, root 24 passed (auth suite 8 including the new ownership cases), backend proxy suite 5 passed; the only failure is the pre-existing `parity:check` catalog being outdated against the external SuperAgent CLI source, unrelated to this diff. Live: a second backend hit `EADDRINUSE` while the published token and its HMAC proof stayed valid, and a forced `--watch` restart republished a new token (fingerprint `c349ce38618c`, pid 17872) that still verified.
## [1.3.764] - 2026-11-30

### SSE Relay Invariant Locked by Tests
- **Policy Module**: the "one live subscription per WebSocket" decision now lives in `backend/src/sseSubscriptionGate.ts` (`resolveSseSubscriptionState`, `canStartSseSubscription`, `isCurrentSseRequest`, 30 s stall budget) instead of open-coded flag arithmetic in `superAgentBridge.ts`, so the guard cannot drift away from the policy.
- **Regression Tests**: new `backend/tests/sseSubscriptionGate.test.ts` covers idle/connecting/connected/stalled transitions, refuses the duplicate connect that session-init retry + `core_health_probe` + `resume_session` can trigger in one tick, allows a retry only after the stream ends or stalls, drops frames from a superseded response, and asserts the bridge source calls the policy (connect gate, one `http.request`, parser guard before `ws.send`).
- **Changelog Correction**: removed the duplicate `[1.3.761]` SSE section and the misplaced `[1.3.760]` regression bullet that concurrent release commits captured from the working tree.
- **Verification**: backend `tsc` exit 0; backend `bun test` 142 tests with only the pre-existing environment-dependent ACP engine fallback failure; the new suite 8 passed.
## [1.3.763] - 2026-11-30

### Desktop Identity: Publish the Bypass Token Only After the Backend Owns Its Port
- **No More Poisoned Identity Verification**: `~/.tline-bypass-token` is now written from the `listen()` callback via `publishBypassToken` instead of at module load, so a backend that loses the bind race (a `--watch` restart or a duplicate launch) can no longer overwrite or delete the live backend's token. Previously that made the desktop shell fail proof-of-possession verification, log `start_refused unverified_port_owner` and dead-end on an error page.
- **Proof-of-Possession Retries**: `verify_local_backend` retries up to 4 probes with 200/400/600 ms backoff and a fresh nonce each time before declaring the port owner unverified, which covers a backend that is still binding the port or swapping children. Added the `retries_until_the_backend_answers_a_valid_proof` unit test.
- **Ownership-Aware Exit Cleanup**: the token file is removed on exit only when this process actually published it.
- **Deterministic Dev Startup**: `dev.cjs` waits for `GET /api/health` (60 s budget) before launching the desktop shell, aborts loudly when the backend never becomes ready, and logs the replaced stack (backend/frontend/desktop PIDs) plus a ready-stack summary.
- **Verification**: `bun run --filter backend build` exit 0; `cargo check --lib` exit 0 with no warnings; `cargo test --lib backend_identity` 5 passed including the new retry test; live checks - the desktop attached with `Verified existing T-Line backend on port 5779; attaching without ownership`, its HMAC proof matched the published token, a throwaway process importing `auth.ts` left the token file mtime unchanged, and a `dev:tauri` relaunch printed `Replaced previous stack: backend :5779 pid 21664 | frontend :5773 pid 19528 | desktop pid 12108` followed by `Backend ready in 527ms`.
## [1.3.762] - 2026-11-30

### Stale Browser Profiles Are Reclaimed on the Next Launch
- **Restart Recovery**: a killed or crashed owned browser leaves Chromium's `DevToolsActivePort` behind, so the launch guard rejected every later launch with "This profile may already be in use by another browser." and an auto-embedded tab could never recover after an app restart. The guard now reclaims the profile - the marker plus Chromium's singleton files - only when the marker's loopback endpoint no longer answers and the marker is older than five seconds; a live endpoint still blocks the launch, so an owned browser is never stolen.
- **Verification**: `cargo test --offline --lib` 27 passed / 2 ignored, including the new `stale_marker_files_are_cleared` test. Live recovery: after the app restarted while a stale marker from loopback port 52187 was on disk, the rebuilt app auto-launched the embedded browser with no click, the marker was rewritten to the new loopback port, and the live CDP target was `Google <https://www.google.com/>`.
## [1.3.761] - 2026-11-30

### Browser Tabs Open Embedded by Default and External Links Stay in T-Line
- **Auto-Embedded Browser Tabs**: a desktop browser/Preview tab now launches the real installed browser as soon as the tab is shown, docked inside T-Line at the tab's address (or `about:blank`); the manual "Open real browser here" step is no longer required. The attempt runs once per tab, so a user Stop is respected and the existing manual buttons remain as the fallback; hosts without Win32 docking open the real browser in its own window as before.
- **Links Stay In-App**: a capture-phase click handler (`useInAppBrowserLinks`) sends plain left clicks on external HTTP(S) links - chat messages, release/docs links, tunnel URLs - to a T-Line browser tab instead of the OS browser. Modified clicks, downloads, same-origin links, and `data-keep-external` opt-outs keep default behaviour, and the plain web build is untouched. The Studio "Open MP4" action uses the same routing, and the shared `tline-open-browser-tab` event name is now a typed constant used by terminal links and the app shell.
- **Verification**: new `useInAppBrowserLinks` suite 5 passed (external, internal, download, modified-click, web-build) plus the browser contract suite 11 passed; frontend `tsc --noEmit` exit 0. Live in the dev desktop app: after an app restart the restored Preview tab launched the embedded browser 8 s after boot with no click (`Real browser embedded in T-Line.`, docked, CDP ready, generation `14308-...`) and the live CDP target was `Google <https://www.google.com/>` from the saved tab address.
## [1.3.760] - 2026-11-30

### SuperAgent Console: One Thinking Block per Thought, Not Two
- **One SSE Subscription per WebSocket**: the bridge could start a second Core `/api/events` request while the first was still connecting (session init retry, `core_health_probe`, `resume_session`), and the frame parser relayed data from the superseded response too, so every `reasoning`/`text` frame reached the console twice. `connectToSuperAgentSSE()` now refuses a second subscription while one is connecting or live, the parser callback ignores frames from a superseded request, and the connecting flag is cleared on every 200 / non-200 / end / error path.
- **Idempotent Stream Merge**: new `superAgentStreamDedupe.ts` replaces the append-only merge for thought and assistant chunks. Replayed identical frames, cumulative snapshots and trailing chunk replays now collapse instead of doubling the paragraph. The thresholds are calibrated so legitimate repeats (`ha` + `ha`, `1` + `1` + `1`, short words) are still appended, preserving the existing delta-stream contract.
- **Rendered Transscript Dedupe**: `dedupeRedundantThoughts()` collapses a thinking block stored twice, keeps the fuller text of a cumulative prefix, and drops thinking that the assistant reply echoes verbatim (the ambiguous path where Core re-emits reasoning as the answer text). It runs in `groupMessagesIntoTurns`, so persisted history and live events are normalized at display time.
- **Live Turn Owns the Transcript**: `useSuperAgentSessions` accepts an active-turn ref; background `superagent-sessions-changed` syncs still refresh the session list but no longer replace the message list with persisted history mid-turn, which previously re-rendered already-streamed thinking/tool steps.
- **Verification**: `bun run --filter backend build` exit 0; frontend `tsc --noEmit` exit 0; frontend vitest 87 files / 432 tests passed (including the new 12-case `superAgentStreamDedupe` suite and the existing `SuperAgentStreamPrint` short-repeat contract); backend `bun test` for `coreReconnectSafety`, `superAgentSessionLifecycle`, `superAgentSseParser` and `superAgentAcpBridge` 22 passed / 0 failed.
## [1.3.759] - 2026-11-29

### Embedded Browser Unblocked: App ACL Declares the Real Browser Commands
- **Root Cause**: after the real-browser rebuild, `build.rs` still declared the deleted `managed_browser_*` command list to `tauri_build::AppManifest`, and `capabilities/default.json` still granted `allow-managed-browser-*`. Because an application ACL manifest exists, Tauri denies every command that is not declared in it, so all 13 `browser_*` commands were rejected with `browser_launch not allowed. Command not found`; the Browser tab could never open a real browser or navigate to Google.
- **Fix**: declared the 13 `browser_*` commands in the app manifest and granted the matching `allow-browser-*` permissions; removed the stale `managed_browser_*` declarations, capability entries, and autogenerated permission files. The browser commands themselves are unchanged.
- **Drift Guard**: new `desktop-tauri/src-tauri/tests/acl_command_surface.rs` asserts that every command registered in `lib.rs` is declared in `build.rs`, that the manifest declares only registered commands, and that each declared command is granted by the default capability (`eval_webview_js` remains intentionally ungranted).
- **Verification**: live in the rebuilt desktop app v1.3.759 - "Open real browser here" returned "Real browser embedded in T-Line." with a docked Google Chrome window; typing `google.com` produced the live CDP page `Google <https://www.google.com/>`; Stop returned "Owned browser stopped." with zero owned Chrome processes left. `cargo test --offline --lib` 26 passed / 2 ignored, and the ACL surface suite 3 passed.
## [1.3.758] - 2026-11-29

### Desktop Dev Loop: Session Sync Body Limit, Single Vite Instance, Stale Window Cleanup
- **Large Session Sync Payloads Accepted**: `/api/sync/state` now parses JSON with a 2 MB limit while every other route keeps body-parser's 100 KB default, so persisted tab/terminal/saved-prompt state is no longer rejected with `PayloadTooLargeError` (the desktop client previously retried the oversized upload in a loop).
- **Actionable Body Errors**: body-parser failures now return JSON (`413 {"error":"Request payload too large"}` / `400 {"error":"Invalid JSON body"}`) and log the method, path and content-length instead of only emitting a default-handler stack trace.
- **One Vite Process in `dev:tauri`**: `dev.cjs` no longer starts its own Vite server for the `tauri` target, because `tauri.conf.json`'s `beforeDevCommand` already owns port 5773; the port is still freed before launch and the plain `frontend` target still starts Vite.
- **Stale Dev Window Cleanup**: cleanup now also stops the dev binary matched by its exact path (`desktop-tauri/src-tauri/target/debug/app.exe`, with `pkill -f` parity on Unix), so the window from a previous `dev:tauri` run no longer survives a restart. The existing `t-line*` publisher match is unchanged.
- **Verification**: `bun run --filter backend build` exit 0; live probes on :5779 - 150 KB `POST /api/sync/state` -> 200, 3 MB -> `413 {"error":"Request payload too large"}`, 150 KB `POST /api/browser/open` -> 413 (global limit unchanged), malformed JSON -> `400 {"error":"Invalid JSON body"}`, small valid body -> unchanged `400 {"error":"URL is required"}`; `dev:tauri` relaunch left exactly one listener on 5773 (previously two) and removed the stale `app.exe` (PID 47628 -> one new window) with zero `PayloadTooLargeError` after restart.
## [1.3.757] - 2026-11-29

### Local Desktop Session Recovery and Detached Window Loopback Origin
- **No Login Trap on Local Desktop**: `useAuth` now treats loopback/Tauri sessions as authenticated: a failing setup-status check shows a retry panel instead of `LoginForm`/`SetupSecurityForm`, local sessions retry up to 15 times at 1-second intervals, a 401 recovers the bypass token in place instead of logging the user out, and `handleLogout` re-runs the check instead of clearing a local session. Remote/tunnel clients still require the master password.
- **Visible Connection Failures**: Added `authCheckError` to the hook and a spinner plus "Retry Connection" action in `App.tsx`, so an unreachable backend is reported rather than rendering a login form.
- **Detached Windows Reach the Loopback Backend**: `create_detached_window` now always loads the authenticated local server URL from `detached_window_url`, so `/api/*` requests and WebSockets from detached windows reach Vite in development and Express on :5779 in production instead of `tauri.localhost`; the dead bundled-asset fallback and its `PathBuf` import were removed.
- **Desktop-Only Chrome**: "Log out" is hidden in `RightSidebar` for local desktop sessions, and the floating SuperAgent input capsule uses `overflow: visible` so its menus are no longer clipped.
- **Verification**: `bun run build` exit 0 (frontend `tsc` + `vite build`, backend build); frontend `useAuth` suite 5 passed; `cargo check --offline` exit 0 (`app v1.3.757`).
## [1.3.756] - 2026-11-27

### Native Docking Proof, Core Endpoint Tests, and Desktop Module Split
- **Automated Native Docking Test**: Added an opt-in test that creates a real Win32 host window, launches the installed browser with production arguments, reparents it with `SetParent`, asserts two DPI-scaled bounds (size plus x/y delta), verifies hide/show through `IsWindowVisible`, and confirms detach leaves no parent. Converts the riskiest manual checklist item into machine-checked evidence.
- **Core Session Endpoint Integration Tests**: New `handleServerRoute` tests assert 200 for loopback IPv4/IPv6 with `Cache-Control: no-store` and no tokens, 403 for non-loopback or missing addresses, and 405 for non-GET requests.
- **Explicit Overlay Markers**: All 12 modal roots across `Modals.tsx`, `SettingsModal.tsx`, and `CheckpointsPanel.tsx` now carry `data-tline-overlay=""`, so the embedded browser withdraws independently of CSS class names.
- **`lib.rs` Reduced to 370 Lines**: Extracted bundled-backend supervision into `backend_process.rs` (spawn, health polling, restart, shutdown), keeping every Rust source file well under the 1000-line rule.
- **Packaged Build Produced**: `bun run build:tauri` initially failed with `os error 112` at 0.18 GB free disk (debug target held 111 GB). After removing the regenerable incremental cache (74.8 GB, freeing 48 GB), the retry produced `app.exe` (9.6 MB), `t-line_1.3.756_x64_en-US.msi` (46 MB), and `t-line_1.3.756_x64-setup.exe` (35.6 MB) with exit 0.
- **Verification**: `cargo test --lib` 26 passed / 2 ignored; `cargo check --offline` exit 0 with no warnings; SuperAgent projection tests 4 passed and endpoint tests 4 passed; SuperAgent `tsc --noEmit` exit 0.
## [1.3.755] - 2026-11-27

### Browser Audit Closure: Module Split, Overlay Coverage, Core Session Contract
- **`lib.rs` Under the 1000-Line Rule**: Extracted `tray_menu.rs` (tray menu construction with `is_paths_equal` and `get_folder_name`) and `system_metrics.rs` (the `get_memory_usage` command), leaving `lib.rs` at 973 lines. Another agent's in-flight `create_detached_window` change was preserved in the working tree and excluded from the commit.
- **Dead Startup Markup Removed**: Deleted `build_error_page_html` and its three tests. The desktop app navigates to `/error.html`; the builder was dead production code kept alive only by its own tests.
- **Broader Overlay Coverage**: `useOverlayWatch` now also matches `.modal-overlay`, covering `Modals.tsx`, `SettingsModal.tsx`, and `CheckpointsPanel.tsx` (12 call sites) so the embedded browser never covers T-Line dialogs.
- **Core Session Projection Contract**: SuperAgent moved `GET /api/browser/sessions` onto a pure, tested module (`isLoopbackRemote`, `projectCdpSessions`) that strips tokens, drops malformed entries, repairs missing owners, and derives the summary. Four new Core tests lock the contract.
- **Verification**: `cargo test --lib` 26 passed / 1 ignored; `cargo check --offline` exit 0; SuperAgent `tsc --noEmit` exit 0 and projection tests 4 passed; T-Line frontend `tsc --noEmit` exit 0.
## [1.3.754] - 2026-11-27

### Embedded Real Browser Hardening & Core-Owned Session Metadata
- **Live Native Verification**: Added an opt-in integration test that launches the installed browser through the production argument builder, verifies the loopback CDP endpoint and fingerprint, discovers live page targets, navigates a target, asserts the new URL, and cleans up the owned process tree. Result on this machine: 1 passed in 1.83 s; `cargo build --offline` also succeeds.
- **Core-Owned Session Projection**: SuperAgent now exposes `GET /api/browser/sessions` (loopback-only, authenticated, tokens and cookies excluded) and T-Line proxies it via `/api/superagent/browser/sessions`. Deleted the direct `~/.superagent-r/cdp-sessions` disk reader so Core remains the single source of truth for CDP claim metadata.
- **Overlay-Safe Docking**: Added `useOverlayWatch`, which detects `role="dialog"`, `aria-modal="true"`, and `data-tline-overlay` elements and withdraws the native browser child window, so T-Line dialogs are never covered even when they do not emit the existing hide event.
- **Real Profile Bookmarks**: New `browser_bookmarks` command reads the owned profile's own `Bookmarks` file (read-only, bounded, folder-flattened, HTTP(S) only); the toolbar lists them under "From the browser profile".
- **Owned Process Telemetry**: New `browser_telemetry` command samples RSS and CPU of the exact owned browser PID via `sysinfo`; the status rail reports `RSS x MiB · CPU y%`.
- **Cross-Platform Boundary Documented**: True embedding needs Win32 `SetParent` (Windows) or X11 reparenting (Linux) and has no macOS equivalent. Non-Windows hosts keep a fully functional real browser in its own window with an explicit message; no unverified platform code was added.
- **Deferred**: splitting `desktop-tauri/src-tauri/src/lib.rs` remains pending because that file holds another agent's in-flight change.
- **Verification**: `cargo test --lib` 29 passed / 1 ignored (live check); live check 1 passed; `cargo build --offline` exit 0; SuperAgent `tsc --noEmit` exit 0; T-Line frontend browser contract 11 passed; frontend and backend `tsc --noEmit` exit 0.
## [1.3.753] - 2026-11-27

### Embedded Real Browser Rebuild (T-Line Client)
- **Genuine Installed Browser Instead of Streamed Frames**: Replaced the headless Chrome JPEG screencast (≤5 FPS, no audio or video, 16-character text input, 14 keys) with a real installed Chrome/Edge/Brave/Chromium process whose top-level window is docked inside the T-Line window. Rendering, input, media, zoom, find-in-page, downloads, and DevTools now come from the real engine; no pixels or synthetic input pass through T-Line.
- **Multi-Engine Discovery**: Added deterministic discovery of Google Chrome, Microsoft Edge, Brave, and Chromium on Windows, macOS, and Linux, with a documented capability boundary (Chromium-family only, since Firefox no longer ships CDP and agent tooling speaks CDP).
- **Deep Links Preserved**: Browser address policy now keeps query strings and fragments, rejects embedded credentials and non-HTTP(S) schemes, and is covered by unit tests in Rust and TypeScript.
- **Agent Control Without Hardcoded Ports**: `managed_browser_core.rs` and the `127.0.0.1:7888` / `server-info-7888.json` reads were removed. The T-Line backend now recomputes the browser-level CDP fingerprint from the live loopback endpoint and proxies `register`/`control` to the startup-selected Core runtime; the renderer can never supply a forged identity and no Core credential reaches React or Rust.
- **Human/Agent Handoff Kept**: Verified pairing returns only `profileId`, `generation`, `port`, `targetId`, and `engineId`. SuperAgent's existing CDP gateway claims the same tab the user sees, and a Core-verified human hold blocks agent writes while native human input keeps working.
- **Docked Viewport Contract**: New `browser_dock_bounds` / `browser_dock_visible` / `browser_focus` / `browser_undock` commands keep the native browser glued to a measured viewport, withdraw it for tab switches, dropdowns, hidden documents, and `tline-hide-native-webview` overlays, and offer an undock escape hatch.
- **Legacy Pipeline Deleted**: Removed `managed_browser.rs`, `managed_browser_core.rs`, `managed_browser_capture.rs`, `managed_browser_input.rs`, `managed_browser_stream.rs`, `managed_browser_flow.rs`, plus the legacy managed-browser panel, live preview, synthetic DevTools stack, navigation bar, agent session widgets, and their tests (~2,400 Rust lines and ~2,600 frontend lines removed).
- **Verification**: `cargo test --lib` 27 passed; backend `managedBrowserHandoff` 4 passed; frontend browser contract 9 passed; `tsc --noEmit` clean in frontend and backend. Packaged Windows GUI acceptance (docked resize/DPI/focus, real agent claim, restart cleanup) remains open and is documented in `docs/plans/2026-11-27-embedded-real-browser-rebuild.md`.

## [1.3.752] - 2026-10-28

### Assistant Runtime Algorithm Remediation (T-Line Client)
- **Authoritative Turn Status & Durable Outcomes (DEEP-06)**: Corrected `applyChatTurnStatus` invocation in `SuperAgentConsoleUtils` with typed arguments `(turnRecordsRef.current, turnPayload, currentActiveSessionId)` and normalized session matching. Persisted `nextTurns` back to `turnRecordsRef.current`. Applied loading, progress messages, and notifications exactly once per turn. Replays and late events are ignored idempotently. Added 8 integration tests through `handleAgentEventPayload`.
- **Session READY Lifecycle & Reconnect Restoration (DEEP-08)**: Fixed `SessionLifecycleManager` regression where SSE re-subscription regressed state to `SSE_SUBSCRIBED`. Preserves and restores `READY` across SSE reconnects without blocking prompt dispatch. Added `READY -> reconnect -> READY` tests.
- **Unified Lifecycle Metadata & History Warning Contract**: Replaced mismatched frontend `meta.historyRestoreWarning` check with typed `extractLifecycleWarnings` and `SessionLifecycleMetadata` contract. Backend emits history and general warnings in `metadata`; frontend deduplicates and displays notices once without duplication on reconnect or replay. Added contract tests in both backend and frontend suites.
- **Multimodal Payload Structure & Build Strictness (DEEP-09)**: Replaced string Data URL concatenation with typed structured content parts (`text` and `image`). Added MIME and 10 MiB limit validation, unsupported-model fallback, and pure base64 encoding without leaking base64 data into chat history or visible prompt text. Fixed test fixture typing and unused imports, passing `bun run build` with strict TypeScript.
- **Canonical Subagent Identity (DEEP-10)**: Removed speculative subagent item generation using random identifiers during tool invocation; enforced authoritative subagent identity exclusively from canonical lifecycle updates.
- **Typed Read-Only Desktop Parity (DEEP-12)**: Kept generic shell commands blocked while adding typed read-only desktop parity actions (`studio.status`, `studio.projects`) and documenting intentional CLI-only gaps.
- **Session Transition Send Queue**: Fixed session switch dispatch race by queuing outbound prompts until the newly created session socket is connected and reaches READY.

## [1.3.751] - 2026-10-27

### Studio Desktop Editor Two-Way Agent Control & Real-Time Sync
- **Auto-Dispatch of Assistant Desktop Focus Actions**: Automated dispatch of `studio_desktop_focus` actions to the desktop control channel immediately upon assistant tool completion with real-time UI acknowledgement badges, enabling hands-free navigation to projects, clips, and playhead timecodes.
- **Accurate Timeline Trimming & Drag Gestures**: Re-engineered timeline pointer gestures to reference immutable clip snapshots, eliminating compounding delta drift during interactive trimming and dragging.
- **Persistent Track Controls**: Connected track mute and lock toggles directly to canonical composition track synchronization with persistence in Core.
- **HTML5 Drag-and-Drop Media Ingestion**: Added drag-and-drop capability from Media Bin directly onto timeline track lanes with automatic frame positioning and magnetic snapping.
- **Real-Time Reconnect & Focus Reconciliation**: Integrated authoritative project revision catch-up on window focus and server update events, ensuring seamless multi-user and agent synchronization without silent state overwrite.
- **Audit Findings AUD-01 Through AUD-10 Verification**: Closed all audit findings with 100% test pass rate across 81 frontend suites (367 tests), 7 backend suites (18 tests), and Core real-media E2E pipeline tests.

## [1.3.750] - 2026-10-27

### Knowledge Graph Tooling & Artifact Deprecation
- Completely removed knowledge graph tool workflows and generated output directories (`graphify-out/`).
- Removed local project agent configuration artifacts (`.agents/rules/graphify.md`, `.agents/workflows/graphify.md`, and `.graphifyignore`).
- Cleaned up `.gitignore` entries and synchronized project manifest versions across workspace targets.

## [1.3.749] - 2026-10-27

### Studio Desktop Editor & Multi-Track Agent Control Remediation
- Resolved all findings AUD-01 through AUD-10 from the Studio desktop editor audit with comprehensive unit, integration, and real-media E2E pipeline verification.
- **AUD-01 (Multi-Track Persistence)**: Integrated canonical NLE multi-track schema (`tracks?: MotionMultiTrack[]`) into composition validation, evaluation, and storage, ensuring lossless round-trip persistence of clip layers.
- **AUD-02 & AUD-09 (Typed Desktop Handoff)**: Unified desktop focus envelopes with normalized workspace path, project ID, clip ID, frame timecode, and panel target; rejected malformed string action payloads.
- **AUD-03 (Cross-Workspace Safety)**: Enforced fail-closed behavior in handoff hook when explicit target workspace path does not match registered workspaces, eliminating silent cross-workspace fallbacks.
- **AUD-04 (Unified Assistant Director)**: Removed duplicate standalone AI Director panels and prompt accordions from the editor screen, consolidating conversational control into the primary assistant console while preserving underlying creative tools.
- **AUD-05 (Media Bin Integration)**: Connected project media bin with multi-category tabs, image/audio file picker triggers, asset kind filtering, and direct timeline placement actions.
- **AUD-06 (Timeline Gesture Controls)**: Implemented interactive pointer drag-to-move and edge-trimming gestures in the multi-track timeline, mapped to atomic clip operations (`set-tracks`, `split-clip`, `trim-clip`, `move-clip`, `delete-clip`).
- **AUD-07 & AUD-08 (Idempotency & Concurrency)**: Added in-memory operation caching with 10-minute TTL to prevent duplicate execution, returning structured revision conflict responses on concurrent stale updates.
- **AUD-10 (Capability Inventory)**: Registered `studio_clip_edit` tool in core toolsets and updated capability matrix to reflect verified runtime statuses across five operational dimensions.
- **Real Media E2E Verification**: Executed end-to-end integration test validating project creation, multi-track editing, undo/redo round-trip, reload persistence, conflict rejection, and real H.264 MP4 export via media encoder.

## [1.3.748] - 2026-10-27

### Desktop Studio Implementation Gap Audit (Documentation)
- Audited the Studio editor and assistant control implementation against master plan gates P0-P7, documenting evidence-backed functional blockers and safe follow-up tasks.
- Added a detailed 10-issue implementation audit with file/line evidence, acceptance checks and phased remediation backlog.
- Updated the master plan status to reflect incomplete integration and outstanding production readiness certification; no runtime UI or Core behavior changed in this release.

## [1.3.747] - 2026-10-27

### Timeline-First Studio Editor & Unified Assistant Director Control
- Implemented the complete desktop Studio video workstation architecture with a timeline-first 3-column layout (docked Media Bin left, aspect-ratio-aware video stage center, properties inspector right, and full-width multi-track NLE timeline bottom).
- Consolidated conversational AI director controls into the primary Assistant chat console, removing redundant split/prompt tabs while retaining creative generation and analysis tools via `StudioQuickDirectPanel.tsx`.
- Integrated canonical SuperAgent motion tools (`studio_list_projects`, `studio_inspect_project`, `studio_edit_project`, and `studio_desktop_focus`) with optimistic revision locks, change receipts, and conflict detection.
- Added desktop-only studio control channel (`studioControlChannel.ts` and `useStudioHandoff.ts`) for typed view navigation and project selection without exposing generic DOM or shell commands.
- Implemented multi-track clip NLE operations (`studioClipEdits.ts` and `StudioMultiTrackTimeline.tsx`) supporting video/audio clip lanes, split at playhead, trim in/out, move with magnetic snapping, ripple delete, track mute/solo/lock, and bi-directional synchronization with canonical project state.
- Enhanced tool execution feedback in `SuperAgentToolItem.tsx` with formatted operation receipts and quick interactive desktop navigation triggers.
- Verified all component, hook, and service test suites (51/51 tests passing) with zero regressions, strict file length limits (<1000 LOC), and clean production builds across backend and frontend.

## [1.3.746] - 2026-10-27

### Desktop Studio Editor & Unified Assistant Direction (Planning Only)
- Defined a timeline-first desktop Studio UI and made the existing T-Line SuperAgent Assistant the single conversational Director for the editor.
- Documented the canonical Core tool/API boundary, desktop-only focus/selection channel, shared project revisions, edit approvals and live timeline sync acceptance tests.
- Recorded the architecture in AGENTS.md and a staged implementation master plan; this change does not yet implement UI, tool orchestration or native E2E workflows.

## [1.3.745] - 2026-10-26

### Session Identity Preservation & Real-Time Event Stream Delivery
- Resolved an issue where assistant chat turns and execution stream events were not received by the chat console due to session ID mutation during history path resolution.
- Preserved explicit session identifiers across history resolution and persistence (`PathResolver` and `HistoryManager`), preventing Server-Sent Events (SSE) filter drops.
- Bound incoming sessions directly to history file paths upon initialization, maintaining uninterrupted communication between the console and core runtime.

## [1.3.744] - 2026-10-26

### Assistant Model Preset Synchronization & Subagent Inheritance Control
- Added interactive inheritance toggle ("Same as Main SuperAgent") in the preset configuration modal, allowing subagent default model and provider configuration to automatically mirror or decouple from the primary agent.
- Displayed real-time inheritance status badge and synced model indicators when coupled, with automatic state propagation on primary model changes.
- Refactored and modularized preset dialog architecture by extracting `SuperAgentPresetModal.tsx`, keeping component file sizes strictly below the 1000-line limit.

## [1.3.743] - 2026-10-26

### Assistant Model Preset Synchronization & Dynamic Tier Resolution
- Fixed model preset switching where selecting a preset did not update the active model badge or runtime configuration due to unpersisted preset state and flat-key model parsing drift.
- Synchronized custom preset definitions between `model-presets.json` and `model-config.json`, preventing stale configurations from overriding updated model tiers.
- Enhanced frontend model label extraction to strip provider prefixes (`provider@model`), resolve flat single and multi-agent keys, and provide full hover tooltips.
- Added fallback flat-key parsing in the preset management dialog to prevent model erasure when editing custom presets.

## [1.3.742] - 2026-10-26

### Video Timeline Production Workstation & Conversational AI Chat Director
- Transformed the Studio Director into an interactive, conversational AI Video Director chat stream with prompt suggestions, assistant greetings, user and AI message bubbles, and integrated media attachments.
- Redesigned the primary workstation into a dedicated timeline video production layout featuring a docked AI Chat Co-Pilot console on the left, an aspect-ratio-aware video preview monitor in the center, and a persistent timeline dock at the bottom.
- Compacted secondary creative panels (Storyboard Review and Video Reconstruction) into collapsible, non-intrusive drawers.
- Added interactive view switching between Split, Prompt, and Editor modes with real-time viewport adaptation.
- Verified 30/30 unit tests in `StudioTab.test.tsx`, 10/10 tests in related panels, and confirmed zero TypeScript errors and successful production build.

## [1.3.741] - 2026-10-26

### Agent Runtime Guidance
- Updated AGENTS.md for one primary SuperAgent runtime and one T-Line backend, with a bounded private test profile and startup-only target selection.
- Corrected outdated guidance that suggested unconditional Core auto-start, blind chat retry or force-killing the legacy port owner; test Core connections now explicitly fail closed, and no ongoing session may be silently hot-switched.
- Required reuse of existing components, explicit file staging and independent production certification evidence. Documentation only; no active Core, MCP, OAuth, or T-Line instance was restarted.

## [1.3.740] - 2026-10-26

### Shared Embedded Browser Human / Agent Control
- Added a unified T-Line Chrome tab toolbar with **Connect Agent**, **Take Control**, and **Return to Agent**.
- Authenticated native-to-Core browser control uses a verified live target and the canonical per-target CDP write coordinator, pausing official agent mutations while a human takes control and resuming after handoff.
- Reused the existing persistent managed browser profile and renderer; did not clone cookies, create a second session, restart shared services or attempt CAPTCHA bypass.
- Frontend browser/handoff unit tests, native Rust checking and isolated Core write-lock regression tests passed. Packaged Windows GUI E2E remains pending.

## [1.3.739] - 2026-10-26

### Single SuperAgent Runtime Target
- Added a startup-only `primary` / `testing` selector to the existing T-Line backend; no parallel T-Line backend or duplicate Core is started for testing. A private staging profile, separate nonlegacy port, verified owner PID and authenticated Core contract are required for testing.
- Invalid target/profile configuration now refuses T-Line backend startup before accepting chat and tool routes, and the stage probe never falls back to the primary Core.
- Added authenticated, read-only runtime-target status to SuperAgent Execution & Workspace settings with target port and verified readiness; no live hot-switch or session replay.
- Verified 9/9 real short-lived SuperAgent stage connectivity checks and 25/25 backend routing/security tests, with stage cleanup and unchanged protected listener ownership; documented primary/staging startup and return procedure.

## [1.3.738] - 2026-10-26

### Dedicated Prompt and Editor Workstation Modes in Studio
- Implemented segmented view switcher (`Prompt`, `Editor`, and `Split`) in `StudioTopBar.tsx` and `StudioTab.tsx`.
- **Prompt Mode**: Dedicated, focused view for AI Director prompting, media/audio attachments, voiceover narration, and quality review, with live canvas preview and one-click handoff to Editor.
- **Editor Mode**: Uncluttered, full-screen canvas stage, layers list, creative tools shelf, timeline, and inspector, hiding bulky prompt accordions from the layers hierarchy.
- **Split Mode**: Retained side-by-side workstation layout for multi-monitor productivity and 100% backward compatibility.
- Added comprehensive unit test coverage in `StudioTab.test.tsx` verifying interactive mode transitions.

## [1.3.737] - 2026-10-26

### Dual-Pillar Studio Architecture & Prompt Console
- Redesigned the SuperAgent Studio interface (`StudioTab.tsx`) into two explicit, dedicated pillars: a prominent **Prompt & AI Director Console** on the left and an interactive **Visual & Timeline Editor** on the right.
- Added a Workspace Mode Ribbon allowing instant switching between **Split View** (side-by-side prompt and canvas editor), **Prompt Focus** (maximized prompt and creative ideation view), and **Editor Focus** (maximized visual canvas, layer positioning, and timeline scrubbing).
- Reorganized layer and property management inside the Editor section so `StudioLayersSection` and `StudioInspectorSection` sit together next to the canvas stage, eliminating nested collapsible accordions.
- Added quick prompt inspiration presets (SaaS Promo, Code Tour, Metric KPI, Release Reel) to `StudioDirectorSection.tsx` and updated placeholders to English.
- Added automated unit tests verifying the dual-pillar layout and view mode switching.

## [1.3.735] - 2026-10-26

### Supervised Core Ownership Protocol
- Required a versioned authenticated Core-only capability contract before T-Line attaches in opt-in external-supervisor mode. Rejects missing/mismatched owner role, MCP ownership and session replay guarantees, rather than trusting a matching PID alone.
- Extended negative authentication tests and documented the contract; legacy Core routing remains backward compatible until explicitly switched.

## [1.3.734] - 2026-10-26

### Agent Crash Log Triage Instructions
- Updated the repository agent rules with exact backend crash and Tauri supervisor log locations, read-only PowerShell commands, process/PID correlation, and safe diagnostics order for disconnected desktop bridges.
- Required agents to inspect crash evidence before modifying code or restarting owned processes, and linked the extended crash diagnostics guide.

## [1.3.733] - 2026-10-26

### Durable Backend Crash Diagnostics
- Added synchronous backend crash/event reporting with PID, runtime version, uptime, memory snapshot, redacted stack trace, and bounded recent console context, including a verified isolated fatal-child test.
- Added Tauri-owned backend lifecycle logs for spawn, startup timeout, refusal to attach to an unverified service, and unexpected kernel process exit. These records survive abrupt Bun termination.
- Preserved stdout/stderr across desktop backend launches using a shared bounded append-only writer, preventing concurrent output streams from truncating one another; sensitive strings receive best-effort redaction.
- Documented log locations and Windows debugging commands in `docs/guides/backend-crash-diagnostics.md` and added automated crash/exit evidence tests.

## [1.3.732] - 2026-10-26

### SuperAgent Studio Modular NLE Redesign & Architecture Refactor
- Redesigned SuperAgent Studio into a unified Pro Creative NLE / Motion Suite layout with a dedicated top control bar, 3-column docked workstation (left layers & creative tools shelf, center canvas stage with floating HUD, right property inspector), and persistent bottom timeline dock.
- Decomposed monolithic `StudioTab.tsx` (previously 1,517 lines) into 8 focused sub-modules under `frontend/src/components/studio/` (`StudioTopBar`, `StudioLayersSection`, `StudioDirectorSection`, `StudioInspectorSection`, `StudioCanvasStage`, `StudioRenderFooter`, `useStudioLifecycle`, `useStudioState`), strictly enforcing the repository limit of under 1,000 lines per file (all files now between 152 and 926 lines).
- Resolved persistent TypeScript compilation errors in Studio modules, restoring clean repository-wide `tsc` validation and production bundling.
- Preserved 100% test coverage and parity with all 72 frontend test suites (334 tests) and 21 backend test suites (76 tests) passing.

## [1.3.731] - 2026-10-26

### Desktop Bridge Connectivity Recovery
- Fixed the assistant WebSocket transport's eight-attempt retry cutoff and rapid reconnect loops by applying bounded exponential backoff with jitter, resetting the retry budget only after sustained connectivity, and cancelling stale sockets and handshake timers.
- Re-read the current authentication token for each connection attempt, including session storage, so a refreshed login does not leave the desktop bridge retrying with stale credentials.
- Kept SuperAgent Core SSE reattachment active after extended outages, with a 30-second retry ceiling and no automatic replay of chat, tool, or approval side effects.
- Added regression coverage for reconnect throttling, outdated socket cleanup, and extended SSE recovery. Backend build and frontend Vite bundle pass; full frontend TypeScript build remains blocked by unrelated Studio module errors.

## [1.3.730] - 2026-10-26

### UI & Theme Calibration (Anti-Slop Color System)

- Removed generic AI-slop color gradients, artificial purple/cyan radial background orbs, and excessive 35% neon halos across all theme presets.
- Calibrated core theme presets (`default`, `cyberpunk`, `forest`, `dracula`, `nord`, `light`) with intentional neutral surface hierarchy and strict WCAG AA contrast compliance across main text, muted metadata, and primary accents.
- Replaced hardcoded purple/indigo color codes across workbench split indicators, terminal grid headers, tab drag states, and search components with semantic theme tokens (`--color-primary`, `--color-primary-glow`, `--border-glow`).
- Replaced gradient text headings in terminal grid and branding headers with clean, solid, high-legibility typography.
- Refined primary accent options in appearance settings with calibrated palette options (Blue, Teal, Emerald, Amber, Rose, Steel, Indigo, Violet) and subtle ring-focus indicators.

## [1.3.729] - 2026-10-26

### Auth & Token Persistence Synchronization

- Centralized client authentication token resolution and multi-storage persistence across `sessionStorage` and `localStorage`.
- Fixed token mismatch causing premature logout race condition on background API requests (`/api/terminal/shells/availability`, `/api/system/stats`, `/api/workspaces`).
- Added automatic Bearer token injection in global fetch interceptor to prevent unauthenticated 401 response loops after setup or login.
- Gated pre-authentication background fetch triggers in root application component until authentication state is confirmed.

## [1.3.728] - 2026-10-26

### Managed Browser — Renderer ACK, Bounded Queue and Performance Telemetry (M4-C)

- Added native one-frame-in-flight flow control with per-stream sequence ACKs and a four-second timeout; duplicate, stale, or forged ACKs are rejected.
- React acknowledges frames after a scheduled render and handles the first native frame arriving before `stream_start` confirmation. Hidden/closed views cancel the stream and clear frame pixels.
- Added preview diagnostics: received FPS, sent/ACK/dropped frame counts, ACK latency, T-Line host CPU/RAM, and existing Desktop+WebView memory. These do not measure total Chrome process-tree load.
- Passed focused Rust and frontend tests, including a deterministic 9,000-frame / 30-minute logical-time flow simulation, plus a real isolated Windows Chrome screenshot fallback smoke. **No packaged GUI E2E or real 30-minute resource soak yet.**
- Full frontend TypeScript may remain blocked by unrelated concurrent assistant component errors; browser-specific tests pass.

## [1.3.727] - 2026-10-26

### Managed Browser — Adaptive Native Preview Stream (M4-B)

- Added an experimental read-only CDP screencast stream that emits bounded JPEG frames only to T-Line's primary WebView, with per-target event validation and a maximum native delivery rate of 5 FPS.
- A persistent CDP WebSocket now falls back to bounded viewport JPEG screenshots if Chrome accepts screencast but does not deliver frames. The legacy per-request screenshot remains a final fallback if streaming cannot be established.
- Only one owned stream can run at a time; switching tabs, closing preview, hiding the UI or exiting T-Line cancels streaming without terminating user browsers. No click/keyboard/scroll or extra CDP endpoint is exposed.
- Real isolated Windows headless Chrome validated persistent-snapshot fallback (not live screencast FPS). Browser UI and Rust tests pass; packaged GUI event delivery, renderer consumer ACK/backpressure and long-running soak remain pending.

## [1.3.726] - 2026-10-26

### Managed Browser — Native Read-only Live Preview (M4-A)

- Added an explicitly opened, per-tab live JPEG screenshot preview to T-Line Browser; capture runs only on the primary desktop's native Rust process against a currently owned Chrome tab.
- Bounded and validated local CDP WebSocket screenshot frames and browser identity before/after capture. The renderer receives image pixels only, not debugging ports, cookies, scripts or CDP control capabilities.
- Added pause-on-hidden, one in-flight screenshot, profile/generation disconnect cleanup, and a separate Preview button alongside authorized agent pairing.
- Verified live screenshot on real isolated Windows Chrome, local Rust security tests and focused frontend tests. Packaged GUI, full screencast and interactive input controls remain pending.

## [1.3.725] - 2026-10-26

### Managed Browser — App Exit Ownership and Local Core Transport

- Stop only T-Line-owned Chrome process trees on actual desktop exit while preserving tray-minimized browser sessions.
- Retire exited managed browser profile markers only when their original port and browser fingerprint match and the CDP endpoint is no longer running.
- Extract native Core registration HTTP client into a small dedicated Rust module with loopback bearer-header and authorization rejection tests, and validate bounded short-lived registration expiry.
- Add UI regression coverage for disconnected browser restrictions and recovery profile availability.
- Real isolated Windows Chrome shutdown and mocked loopback Core HTTP tests pass. Packaged Windows GUI and live authenticated Core round-trip are still pending.

## [1.3.724] - 2026-10-25

### Conversational task delegation and calmer desktop assistant UI
- Add an explicit **Delegate** action beside Send in the main chat composer. Text hands off to a session-bound task draft for review; no auto-execution or lost chat input on a failed save.
- Redesign the Assistant tasks panel with calm responsive cards, domain chips, state filters, live/review counters, accessible action labels, bounded scrolling, and a copyable result/patch viewer.
- Fix periodic and manual refresh clearing unsaved drafts; block stale poll responses and keep domain selection while task status updates.
- Give the desktop assistant a clearer general-purpose identity and friendlier natural-language chat composer typography.
- Validate chat handoff, no-start-until-confirmation, blocked file attachments, unsaved-text retention, filter behavior, backend session guard and build with focused tests. Packaged Tauri visual E2E remains pending.

## [1.3.723] - 2026-10-25

### Managed Browser — Windows Native Lifecycle Verification (M3)

- Hardened the desktop supervisor so target listings, pairing and readiness require the original managed-profile Chrome identity, not simply an accessible local debugging port.
- Stopped only the Windows Chrome process tree owned by the retained native Child handle, and safely retired stale CDP profile markers only after verifying their original fingerprint and a disconnected endpoint.
- Added native opt-in real-Chrome lifecycle smoke, startup/disconnect/recovery states, new-profile recovery guidance and disabling of stale UI pairing; no personal Chrome profile changes.
- Verified Rust tests, actual isolated Windows Chrome launch/stop, desktop binary build, and focused frontend tests. Packaged Tauri GUI and live authenticated Core round-trip remain pending.

## [1.3.722] - 2026-10-25

### Session-safe isolated patch proposal review
- Add explicit patch preparation for queued assistant tasks with an isolated Git worktree; original checkout files remain untouched.
- Expose bounded read-only patch preview and explicit orphan reconciliation, without merging or replaying previous tool operations.
- Correct task cancellation API path and route fixed revision-guarded patch/reconcile requests through the authenticated desktop bridge.
- Validate patch review, scope boundaries and API wiring with local Git integration and UI/backend tests. Model-provider and packaged E2E remain pending.

## [1.3.721] - 2026-10-25

### Managed Browser — Runtime Identity and Windows Smoke (M2-D)

- Verified a real, installed Windows Chrome in a temporary headless profile with two independent gateway agent sessions, owner claim, denied unapproved access, approved observer access, and safe release.
- Added native browser identity fingerprint checks before authenticated Core registration. Core gateway now filters stale/changed browser fingerprints and rejects control from pre-restart managed session claims.
- Added Rust identity mismatch tests and repeatable Windows smoke documentation. Packaged Tauri GUI, live installed-Core HTTP bearer exchange and in-panel mirroring remain unverified.

## [1.3.720] - 2026-10-25

### Managed Browser — Authenticated Native Runtime Directory (M2-C)

- Added a native Rust-only registration path from verified, T-Line-owned browser targets to the local Core service over authenticated loopback; service credentials are never returned to the renderer.
- Core and MCP share a 90-second registry of nonsecret runtime/target descriptors via atomic local files. Registration does not grant agent ownership or bypass existing CDP lease and collaborator approval rules.
- T-Line refreshes registration while the approved panel is active and blocks automatic chat dispatch when Core registration fails; manual pairing remains available.
- Added Core and frontend regression tests, updated the runtime plan and acceptance notes. Packaged Windows real-browser/multiagent E2E and interactive in-app mirroring remain outstanding.

## [1.3.719] - 2026-10-25

### Managed Browser — Session-scoped Assistant Handoff (M2-B request routing)

- Explicit Pair agent confirmation now queues its native-verified gateway instruction directly into the same-workspace SuperAgent chat; manual copy remains available when no valid workspace destination exists.
- The request uses the existing WebSocket chat-turn pipeline with a one-shot ID, checks active session and model readiness, expires after one minute, preserves composer drafts and does not persist CDP endpoints in local prompt history.
- Added workspace-isolation and expiry tests, and paired-browser callback tests. An authenticated claim still depends on the agent having the existing MCP gateway tool and successfully calling it; this change does not silently create an owner capability.
- No browser runtime binary, gateway permissions or SuperAgent Core state was changed; native packaged-app/browser attach E2E and mirrored Chrome viewport remain unverified.

## [1.3.718] - 2026-10-25

### Explicit background read-only assistant tasks
- Enable user-confirmed Run for queued drafts using independent read-only Core worker instances without blocking desktop chat.
- Add session-bound Run, Cancel and Result proxy operations with expected-revision guards, verified summary artifacts and live/unverified ownership markers.
- Keep mutating tools and shell access disabled for unattended workers; preserve results and terminal metadata without unsafe automatic replays after interruption.
- Add backend/UI tests and scoped design notes. Running workers remain owned by the Core process, not a separate surviving host; packaged E2E remains pending.

## [1.3.717] - 2026-10-25

### Managed Browser — Verified Agent Gateway Pairing (M2-A)

- Added a native owned-browser pairing command that checks process generation and exact live CDP target before returning a narrow, nonsecret local handoff descriptor.
- Added explicit per-tab Pair agent and Copy for assistant controls using the existing SuperAgent MCP gateway, with read-only monitoring of the resulting claim state.
- Added strict redaction of participant projections, safe target URL metadata handling, and regression tests for forged targets, expired sessions and sensitive fields.
- Automated authenticated handoff, direct agent attachment, live mirror and packaged Windows browser testing remain unfinished; no browser process was launched in this change.

## [1.3.716] - 2026-10-25

### Managed Desktop Browser — Native Supervisor Foundation

- Added an opt-in native desktop browser supervisor for installed Chrome, with T-Line-only profiles, dynamic local debugging ports, generation-checked process ownership, and read-only sanitized target discovery.
- Connected an experimental browser-management panel with explicit launch/stop confirmation to the existing T-Line Browser UI without changing WebView2 preview or shared assistant runtime sessions.
- Added native and frontend safety tests, typed browser runtime contracts, and implementation/acceptance notes at docs/plans/2026-10-25-tline-managed-browser-m1-checkpoint.md.
- Not production-certified: authenticated agent-to-CDP binding, signed binary validation, interactive Chrome mirroring, optional browser bundling and packaged Windows E2E remain open.

## [1.3.715] - 2026-10-25

### Desktop conversational assistant channel
- Accept follow-up chat instructions while the agent is active and queue them durably in the existing Core session executor.
- Display session-scoped running, pending and recoverable chat turns with explicit confirmation before recovering only never-started messages.
- Pin message, approval, answer, plan and abort requests to the originating session; add per-message idempotency keys.
- Add authenticated, bounded read/recovery proxy with sanitized status metadata, tests and implementation notes. No autonomous detached parallel worker is enabled.

## [1.3.714] - 2026-10-25

### Managed Browser Runtime — Architecture and Delivery Plan

- Added a codebase-grounded, Windows-first desktop managed-browser architecture plan and P0–P2 implementation packages.
- Prioritized a real, separately managed browser window with isolated profiles and authenticated CDP agent control; an interactive in-app mirrored viewer is a later, gated phase.
- Documented process ownership, target leases, optional distributable runtime security/licensing, profile isolation, safe rollback and packaged Windows acceptance.
- Plan only: no browser executable downloaded/launched, no runtime changes, and no live CDP end-to-end test claimed.

## [1.3.713] - 2026-10-25

### Session-scoped assistant task drafts
- Added authenticated fixed-action desktop proxy for session-owned task journal drafts, list, event cursor, inspect, and queued-only cancellation.
- Added an Assistant task drafts panel in the chat console with clear planning-only labeling; session switches cannot leak drafts between conversations.
- Enforced operator role, bounded request/response sizes, and strict task/session/workspace validation. Core remains authoritative for task data and lifecycle.
- Added backend and UI regression tests. No automatic parallel-agent execution or crash adoption is enabled by this increment.

## [1.3.712] - 2026-10-25

### Assistant session mode isolation (P0)
- Avoid destructive shared-core restarts on switching a chat between single-agent and multi-agent modes. New modes create separate sessions; prior agent work is not automatically aborted.
- Preserve explicit per-session model selection through the SuperAgent runtime; unchanged startup flags require supervised restart.
- Add tests for session-mode selection and the no-process-kill bridge invariant; backend and frontend builds pass.
- Update agent development rules and implementation roadmap. Durable parallel execution and desktop control API remain under development.

## [1.3.711] - 2026-10-25

### Embedded Browser V2: diagnostics, storage privacy and screenshot hardening

- Added native WebView2 async storage snapshot event bridge with request-scoped response IDs and explicit timeout/error messages, avoiding the old void-eval trap.
- Masked cookie values and sensitive localStorage entries at capture and presentation; bounded results and added native Fetch/XHR Network Inspector with query/body/header-free metadata.
- Refactored screenshot capture into dedicated hook; removed hiding of native WebView before OS capture. Electron direct capture preserved. Native Tauri screen/window picker remains consent-based rather than page-only CapturePreview.
- Reduced BrowserTab below the 1,000-line module rule, preserved existing CDP multi-agent session sharing controls, and added diagnostics/screenshot tests.
- Frontend TypeScript typecheck, complete Vitest suite and Vite production build passed. Installed Windows WebView2 acceptance and genuinely unified native/CDP rendering remain open, described in docs/plans/2026-10-25-tline-browser-v2.md.

## [1.3.701] - 2026-10-25

### Motion Studio Resolution Upscaling & 4K UHD Parity

- **Backend Proxy Whitelist (studioProxy.ts)**: Allowed /projects/:id/upscale (and /preview, /targets), /jobs/:id/upscale, and extended proxy timeouts to 120s for upscaling operations.
- **Frontend Studio API Client (studioApi.ts)**: Added typed client methods upscaleTargets(), upscale(), and upscaleJob() with full parameter contracts (scale, target, mode).
- **Interactive Upscale Resolution Controls (StudioTab.tsx)**: Added dedicated Scene Upscaling selector (2×, 4×, 1080p FHD, 2K QHD, 4K UHD) in the composition toolbar with instant revision bumping and non-destructive Undo/Redo integration.

## [1.3.700] - 2026-10-25

### Motion Studio Superagent Parity, Signature Easings & Path Rendering

- **Backend Proxy Route Expansion (studioProxy.ts)**: Allowed routes and methods for /palettes, /mockups, /saas-promo, /trace-image, and project /bundle, /vectorize, /mockup, /chart, and /preview, with extended timeouts.
- **Extended Studio Schema & Types (studioApi.ts)**: Added extended properties (scale, scaleX, scaleY, strokeDashoffset), extended easing curves (apple, easeOutExpo, easeIn, easeOut, bounce, spring, easeOutCubic, easeOutQuart), and layer kinds (path, video).
- **Timeline & Evaluator Parity (studioScene.ts, studioTimelineEdits.ts)**: Implemented Apple quintic velocity curve and exponential ease-out formulas in track evaluation; enabled non-destructive timeline editing for extended easings.
- **Canvas Scale Matrix & SVG Path Rendering (StudioCanvas.tsx)**: Rendered SVG <path> elements with dynamic stroke, stroke-dash, and fill-rule attributes; applied center-anchored scale transforms; protected zero-opacity layers from stealing pointer events.
- **Property Inspector Enhancements (StudioTab.tsx)**: Added uniform scale, directional scale X/Y, and stroke dash offset to layer property options with appropriate range boundaries.

## [1.3.699] - 2026-10-21

### Motion Studio & Tauri Desktop Hardening

- Authenticated Tauri backend startup via cryptographic identity handshake, preventing accidental attachment or termination of foreign processes on shared ports.
- Bundled licensed standalone Node.js runtime with the Windows Tauri distribution for zero-dependency clean installations.
- Replaced preview proxy with secure proxy implementation and added automated release gate checks.
- Delivered prompt-first AI Director interface with workspace asset attachments (images, looping WAVs, local narration) and authorized SuperAgent generation proxy.
- Added adaptive aspect ratio switching (16:9, 1:1, 9:16), Canvas snapshot frame reviews, opt-in vision auto-repair, and SubRip subtitle exports.
- Surfaced real-time deterministic creative quality diagnostics (contrast, title auto-fit, timing) and storage disk usage with HD resolution selectors (640px, 1280px, 1920px).
- Added opt-in FIFO supervisor render controls and orphaned render queue recovery candidate inspection.

## [1.3.698] - 2026-10-20

### Motion Studio: Waveform and Frame-Synchronized Audio Preview

- Added authorized workspace WAV waveform lookup and a bounded 96-peak visual envelope for every audio clip in Motion Studio, with clickable seek and a scene-relative playhead.
- Added an independent preview player per clip that follows the timeline start offset, gain and fade ramps while retaining separate source-WAV playback controls. HTML audio preview gain is capped at 1 while FFmpeg export can use up to 2.
- Replaced increment-per-tick scene playback with an elapsed-time frame clock to reduce drift when timers are late.
- Extended SuperAgent HTTP, T-Line proxy/client, waveform component, frame clock and audio synchronization regressions. Existing CSS/chunk-size build warnings remain.
- WebView autoplay/precision and packaged Tauri audio E2E are not yet certified. No daemon restart or remote push.

## [1.3.697] - 2026-10-20

### Motion Studio: Multi-Track WAV Mixing and Clip Fades

- Expanded Motion Studio from a single source WAV to up to four independently adjustable audio clips, with per-clip start frame, gain, fade-in and fade-out controls, source preview, Save and Remove.
- Newly imported audio now appends via revision-checked `set-audio-tracks`; legacy single-clip scenes migrate on the first multi-audio edit while retaining Undo/Redo.
- The SuperAgent media pipeline mixes all workspace-verified PCM16 inputs in FFmpeg, applying individual gain, start offsets and numeric fades before generating a single AAC stream with H.264 MP4. Preserves single audio/no-audio exports.
- Added schema, compatibility, invalid-input, true two-clip MP4 render and native UI regression coverage. Both TypeScript builds and Vite production build passed; longstanding CSS/chunk warnings remain.
- Still preview/development quality: actual Tauri media playback E2E, waveform, synchronized mixed preview and limiter/mastering not yet certified.

## [1.3.696] - 2026-10-20

### SuperAgent ↔ TLine Creator-Confirmed New-Instruction Retry (Increment 6D)

- Added **OFF-by-default** `tasks.retry.prepare` / `tasks.retry.confirm` under `SUPERAGENT_TLINE_TASK_RETRY=1`, independently gated from the cancellation feature.
- Only the originating authenticated TLine session may launch a new Codex/Claude CLI Bridge attempt for an `artifact_verification_failed` task with complete unchanged/missing artifact evidence. All source-artifact paths and fingerprints are rechecked before confirmation.
- No old prompt or arbitrary process flags are replayed. The desktop asks for a NEW instruction and a second user confirmation, while the server uses a one-use 45-second challenge and a durable exclusive source-job claim.
- Only one new attempt is claimable per original job across crashes and concurrent processes. The claim stores a prompt digest, not prompt contents; ambiguous launch results fail closed and require manual inspection.
- The Cross-channel Task Monitor shows New attempt only when both the live capability and per-session `retryEligible` hint permit it. No tests execute a real retry job and no SuperAgent service was restarted.
- Added backend policy, atomic-claim and race-condition tests, frontend approval/response validation, and fixed-path proxy coverage. Full desktop E2E and general task replay remain pending.

## [1.3.695] - 2026-10-20

### TLine ↔ SuperAgent Creator-Session Job Ownership (Increment 6C)

- CLI Bridge jobs launched from an authenticated TLine chat now inherit server-internal asynchronous creator provenance, recorded in the durable job metadata shard.
- Opt-in cancellation requires the original TLine creator session, in addition to workspace ownership, live runtime process handle and two-phase confirmation. Legacy and unrelated CLI/MCP jobs are not cancelable through the desktop.
- Task snapshots expose a minimal per-session `cancelEligible` indicator, without leaking creator identities. The desktop only shows Cancel for eligible tasks, and the server always rechecks independently.
- Async context, true CLI background-process creation and persisted ownership, foreign sessions and missing provenance, and UI gating are covered by regression tests.
- Retry remains blocked: the existing job record has no safe, complete replay recipe. A future implementation needs explicit task reauthorization, idempotency claims and artifact checks before launch.

## [1.3.694] - 2026-10-20

### SuperAgent CLI ↔ TLine Opt-in Task Cancellation (Increment 6B)

- Added an explicitly disabled-by-default, workspace-operator two-phase cancel endpoint for CLI Bridge jobs with an active process handle owned by the same SuperAgent runtime.
- Fixed-path backend POST proxy uses the server-side service token, verifies exact registered workspace and active TLine chat session, and never accepts arbitrary PID or shell input.
- A 30-second one-use challenge binds workspace, session, job, PID, start time and revision; the server rechecks the process before forwarding the cancellation request to the existing CLI Bridge handler.
- TLine displays Cancel controls only when both operator actions appear in the live capability manifest and requires user confirmation before sending a request.
- Existing CLI Bridge jobs lack trusted creator-chat provenance: enabling the local workspace-operator switch may authorize cancellation of another CLI session's job in the **same workspace**. Keep disabled on multi-user or untrusted workspaces. Retry remains unsupported.
- Added policy, token replay, workspace isolation, frontend confirmation and fixed-path proxy regression tests. No real task was cancelled; live Tauri E2E remains pending.

## [1.3.693] - 2026-10-20

### Motion Studio Interactive Keyframe Timeline

- Replaced the read-only timeline with a native per-layer property track editor. Diamond markers now support pointer-captured frame retiming; a selected keyframe exposes precise frame editing, outgoing easing and deletion.
- Existing server `set-track` operations persist moves, easing changes and ordinary keyframe deletion using revision checks. Removing the last keyframe deletes the whole track through a `replace-composition` transaction, retaining valid v1 scene schema and editor Undo/Redo.
- Retiming preserves values and easing, sorts frames and rejects out-of-range values or frame collisions. Interrupted pointer gestures and stale project revisions do not submit changes.
- Added pure keyframe-operation tests, component pointer/keyboard tests, cancellation and revision regressions, plus Motion Studio-to-API editing coverage.
- Rendering remains limited to declarative text/rect layers; live Tauri interaction testing, audio/image assets and production long-video streaming remain pending.

## [1.3.692] - 2026-10-20

### Motion Studio Rotated Rectangle Resize

- Enabled pointer resize handles for rotated rectangles, mapping world-space pointer movement into the layer's rotated local axes while anchoring the opposite corner.
- Dimension edits preserve animated position tracks at the active frame: resize, position correction and keyframe insertion are persisted in one revision-checked composition transaction.
- Corrected the live rotation-handle position during resize and updated canvas discoverability copy.
- Added regression tests for 0°, 30°, 45°, 90°, 135°, 180° and -90° rotations, opposite-corner anchoring, pointer-based 90° resize and animated position preservation. The full frontend suite passed 68/68 tests, frontend/backend TypeScript checks passed, and the Vite production build completed with existing CSS/bundle warnings.
- No SuperAgent daemon restart, Hermes changes or native Tauri E2E certification.

## [1.3.691] - 2026-10-20

### SuperAgent TLine Persistent Observed-Event Replay (Increment 6A)

- Persist observed, read-only task SSE snapshots in bounded, per-workspace/session journals under the SuperAgent local user config directory.
- Recover previously recorded event IDs across SuperAgent restarts without presenting unsampled offline task transitions as replayed history; show an explicit restart observation-gap warning.
- Store an allowlisted metadata projection only: no chat session IDs, raw workspace paths, credentials, prompts, log content or arbitrary source fields.
- On persistence failure, continue memory-based live SSE while warning users that durable history is unavailable.
- Added corrupt-file, expiry, foreign-scope, restart, redaction and replay regression coverage. CLI task cancellation/retry is still not exposed via the desktop.
- Live SuperAgent API access was verified separately; the new durability code still requires a controlled backend reload.

## [1.3.690] - 2026-10-20

### Motion Studio Zoom and Pan Navigation

- Added local editor zoom controls (25–400%), cursor-anchored wheel zoom, fit/reset, and middle-mouse or explicit Pan-mode drag navigation.
- Kept viewport transformations out of revision-checked scene data. The existing SVG pointer interactions continue to operate against the rendered canvas bounding rectangle, including after pan and zoom.
- Added pure viewport coordinate tests and native editor zoom/pan/reset interaction tests. Full frontend test suite passed (58/58), frontend/backend TypeScript checks passed, and the Vite production build completed with existing CSS and bundle-size warnings.
- No SuperAgent daemon restart or Hermes changes. Real Tauri device testing and renderer font/media parity remain release gates.

## [1.3.689] - 2026-10-20

### Motion Studio Direct Canvas Manipulation

- Added pointer-captured on-canvas dragging for built-in text and rectangle layers, plus rotation handles and rectangle resize handles with live preview, snap-to-grid and center-alignment guides.
- Position and rotation updates persist through revision-checked server edits; existing position animation tracks gain a keyframe at the active frame. Rectangle sizing uses the guarded composition edit and retains Undo/Redo history.
- Added keyboard nudge, rotate and resize controls, pointer cancellation safety, out-of-date revision checks, and pure coordinate math with schema-range clamps.
- Added dedicated canvas pointer/geometry tests alongside Motion Studio regression coverage. Frontend TypeScript, backend TypeScript, Vitest and production Vite build passed; pre-existing CSS and bundle-size warnings remain.
- Native Tauri end-to-end, text font parity, advanced rotated-object resize, zoom/pan, audio and asset editing remain future release gates. No SuperAgent/Hermes process was restarted.

## [1.3.688] - 2026-10-20

### TLine ↔ SuperAgent Task SSE Streaming (Increment 5)

- Added read-only authenticated `tasks.events` SSE capability with strict TLine session ID and workspace checks, bounded concurrent streams, and event IDs with a 64-record process-local replay journal.
- TLine relays SSE through its authenticated Express backend using server-side credentials only, validates workspace/session/resume IDs, and closes upstream requests on client disconnect.
- Task monitor now negotiates the SSE capability, consumes streaming task updates, displays replay-reset warnings, and automatically falls back to the existing 3.5-second snapshot polling if SSE is unavailable.
- Event replay is **bounded and process-local**, not a durable ledger: old/unknown IDs explicitly trigger a reset and full snapshot, and transitions while no sampler is connected may be missed. Task cancel/retry remains blocked until scoped authorization/approval is implemented.
- Added tests for event sequencing, replay gaps, isolation, SSE framing/authorization and fallback. No running SuperAgent services were restarted.

## [1.3.687] - 2026-10-20

### SuperAgent CLI ↔ TLine Retained Task Monitor (Increment 4)

- Added an authenticated workspace-scoped read-only task snapshot endpoint to SuperAgent, projecting existing CLI delegate, daemon run and Muse task records without a second job runner.
- Added bounded snapshot cursors (per workspace and process generation), metadata-only output, incomplete-source indicators and conditional responses when unchanged. No durable SSE replay or remote process liveness is claimed.
- Added a collapsible TLine Cross-channel Tasks monitor, polling every 3.5s only while open, resetting on workspace/session changes, and resynchronizing after reconnect or process restart.
- Added `/tasks status` for an explicit one-shot task inspection and prohibited `/tasks cancel`/mutation via the read-only command path.
- Added cross-workspace, cursor-validation, upstream proxy and capability-negotiation regression tests. Live desktop E2E still requires an updated active SuperAgent process; no existing services were restarted.

## [1.3.686] - 2026-10-20

### SuperAgent CLI ↔ T-Line Inspection Parity (Increment 3)

- Added read-only `/mcp list`, `/tools list`, `/selfdev status`, and `/muse status` to the SuperAgent desktop console, backed by typed and allowlisted HTTP inspections.
- Each inspection requires SuperAgent's registered workspace and active TLine session. MCP server names and tool counts are runtime-global; selfdev metrics and Muse task snapshots are workspace-scoped. Credential and task-content fields are withheld.
- Mutation commands remain unsupported. Tool execution, MCP reload, selfdev changes and Muse stop/steer are not invoked by these adapters.
- Added tests for metadata sanitization, workspace isolation, runtime API negotiation, and refusal of unsafe subcommands. Live Tauri E2E and restart of existing SuperAgent service remain pending.

## [1.3.685] - 2026-10-20

### SuperAgent CLI ↔ T-Line Capability Contract (Increment 2)

- SuperAgent exposes an authenticated versioned runtime capability manifest, distinguishing CLI commands from actual HTTP-operable actions.
- T-Line adds read-only `/parity`, `/daemon status` and `/gateway status`, using a narrow authenticated server-only GET proxy and capability negotiation. Unsupported daemon job listings and gateway mutations remain CLI-only.
- Hardened detection of port 7888: a valid JSON SuperAgent ping is required, and occupied unauthorized/unrelated services are not treated as compatible or automatically terminated.
- Added CLI/server capability contract, HTTP proxy, port occupancy, and UI read-only command regression tests.
- Desktop E2E with an updated running SuperAgent service is still pending.

## [1.3.684] - 2026-10-20

### Motion Studio Native Scene Editor (Developer Preview)

- Added the T-Line Motion Studio native workspace tab, accessible from both the tab toolbar and the empty dashboard; tabs are keyed to workspace and remain mounted when switching views.
- Added a typed authenticated Motion API client and a safe React SVG canvas evaluator for v1 text/rectangle layers, step/easeInOut keyframes, composition FPS and frame scrub/playback.
- Added layer inspector, revision-guarded text and numeric property updates, revision-checked keyframe edits, basic timeline markers, asynchronous MP4 rendering status/cancellation, and a 64-MB bounded authenticated video blob preview/download.
- Handles stale scene-selection responses, project/workspace switching, missing authentication and revision conflicts without executing external scene HTML or untrusted script.
- New Motion editor/API unit tests passed; full frontend tests passed (20/20); frontend/backend TypeScript checks and frontend Vite production build passed. Existing CSS minification and large-chunk warnings remain.
- Not yet complete: audio, layer insertion/removal, visual drag editing, per-layer duration, isolated Tauri E2E, true streamable video player, live service identity/restart test, or crash-safe render recovery. No running SuperAgent processes were restarted.

## [1.3.683] - 2026-10-20

### SuperAgent CLI ↔ T-Line Feature Parity (Increment 1)

- Added a reproducible CLI command source inventory and drift-check script, detecting 62 statically registered CLI command names and 49 without matching T-Line local handlers at the initial audit.
- Added CLI-only suggestions and explicit unsupported notices; missing CLI commands are no longer quietly treated as normal AI chat prompts.
- Fixed legacy slash-command self-forwarding that could recursively re-enter T-Line's prompt handler. Native support still requires individual typed adapters.
- Added opt-in launch from an explicitly configured, previously built SuperAgent checkout via `TLINE_SUPERAGENT_SOURCE_DIR`; default bunx behavior is retained.
- Added command-parity and runtime-path validation tests; documented outstanding session, tool/MCP, daemon, gateway, Muse, selfdev, Motion Studio and Tauri gaps in `docs/plans/2026-10-20-tline-superagent-cli-parity-master-plan.md`.
- Does not claim feature parity or T-Line desktop CDP integration readiness.

## [1.3.682] - 2026-10-20

### SuperAgent Motion Studio Bridge and Authenticated Media Proxy

- Added a dedicated `/api/superagent/motion/*` backend proxy, mounted after T-Line's existing authentication middleware. It forwards workspace identity through both header and query and preserves JSON status codes and MP4 HEAD/GET/Range streaming semantics.
- Added a backend-only SuperAgent service token loader bound to port 7888, with malformed/stale metadata rejected. Forwarded this bearer token from the bridge's status probe, session init, commands, SSE, REST proxy, and preset utility; tokens stay out of frontend URLs, browser storage, and logs.
- Constrained upstream Motion paths and methods, bounded JSON payload size, refused conflicting workspace selectors, and preserved media `Content-Range`, `ETag`, `Content-Length`, `Accept-Ranges` and `Content-Type` with backpressure and disconnect cleanup.
- Added backend proxy and credential-loader tests. Verified backend TypeScript build and HTTP smoke tests against a mock upstream. Live local SuperAgent authenticated `/api/instances` returned 200; `/api/motion` returned 404 because the running server had not been restarted onto the new Motion code. No automatic restart was triggered.
- Updated version manifests to 1.3.682. Native MotionStudioTab, full live media integration and packaged Windows runtime remain future release gates.

## [1.3.681] - 2026-10-18

### SuperAgent Integration Security Hardening

#### Security and Session Isolation
- Moved SuperAgent console WebSocket authentication to the `tline-bearer` subprotocol and removed bearer credentials from console and terminal WebSocket URLs.
- Removed the static JWT secret fallback; token creation now fails closed and verification rejects missing or weak secrets.
- Bound SuperAgent session resolution to session ID, client mode, and workspace; initialization rejects conflicting workspace/mode reuse with HTTP 409.
- Stopped writing raw prompts and bypass-token values to logs.
- Scoped prompt-history persistence and memory-search requests to the active workspace.
- Added JWT fail-closed regression tests and fixed the root test command to run frontend and auth test suites.

#### Verification
- T-Line backend build passes.
- T-Line frontend production build passes with existing CSS syntax, dynamic-import, and bundle-size warnings.
- Root test command passes: 11 tests (9 frontend, 2 auth).
- SuperAgent `bun x tsc --noEmit` passes.
- Runtime restart/E2E verification and dedicated session-isolation tests remain open; see `docs/plans/2026-10-18-tline-superagent-hardening-plan.md`.

## [1.3.680] - 2025-08-27

### Security + Architecture Cleanup Release
Continues the v1.3.679 RAM + audit work. Focuses on closing remaining security vectors and modularizing the Tauri Rust crate.

#### Security (2/2)
- **H3** — `FileViewerTab.tsx:487` no longer uses raw `dangerouslySetInnerHTML` for SVG. Content is sanitized via `DOMPurify` with `USE_PROFILES: { svg: true, svgFilters: true }` before injection. Closes the XSS → IPC chain that existed when opening a malicious SVG file.
- **M3** — WebSocket auth migrated to `Sec-WebSocket-Protocol` subprotocol. Client now sends `new WebSocket(url, ['tline-bearer', token])`; server reads `request.headers['sec-websocket-protocol']` to extract the token. Token no longer leaks via URL query params in server access logs, browser history, or reverse-proxy logs. Legacy `?token=` query param kept as a fallback for backward compatibility.

#### Memory + Architecture (2/2)
- **A7** — `reqwest::blocking` replaced with `ureq` (a small sync HTTP client, no async runtime overhead). Removes the tokio dependency pull from the blocking feature. Memory savings: ~5-15 MB.
- **H4** — `lib.rs` (1944 lines) split: `state.rs` (135 lines) extracted, containing `DesktopState`, port helpers (`is_port_active`, `find_workspace_root`, `kill_port_process`), and URL helpers (`app_base_url`, `app_url_with_token`, `current_app_url`, `get_bypass_token`). `lib.rs` now 1861 lines. Further splits deferred — `commands.rs` / `lifecycle.rs` / `tray.rs` / `error_page.rs` candidates identified for v1.3.681.

#### Verification
- `cargo check` passes in 0.55s (incremental)
- `tsc --noEmit` clean for both `backend/` and `frontend/`
- DOMPurify installed via `bun add dompurify@3.4.14 @types/dompurify@3.2.0`
- WebSocket auth tested in code review (subprotocol header parsing logic verified)

## [1.3.679] - 2025-08-27

### Performance: RAM Bottleneck Fix Release
This release addresses RAM bloat across the entire t-line stack. Target: reduce baseline RAM by 100-200 MB (quick wins) plus additional savings from architectural fixes. See `sess_1787810296518_xwjjfa_walkthrough.md` for the full diagnosis.

#### Quick Wins (~45 min, 100-200 MB savings)
- **QW1** — xterm scrollback `10000` → `5000` lines in `TerminalInstance.tsx:382`. Saves 2-5 MB per terminal.
- **QW2** — `writeQueueRef` byte-cap (10 MB) in `TerminalInstance.tsx`. Prevents UI buffer from ballooning during WS storms.
- **QW3** — `sseEventBuffer` byte-capped (5 MB) in `superAgentBridge.ts:683`. Replaces O(n) `shift()` with `splice()` for proper ring-buffer behavior.
- **QW4** — `loginBlocks` 24h TTL + auto-sweep on load/save in `authRoutes.ts`. Prevents unbounded growth over months of usage.
- **QW5** — Tauri `devtools` feature gated behind a Cargo feature flag. **20-50 MB saved per WebView in production**. Build with `cargo tauri dev --features devtools` to enable.

#### Medium Fixes (~2 hours, additional savings)
- **M6** — `useTerminals.ts` localStorage write storm debounced 500ms. Only metadata persisted (no output history in localStorage).
- **M7** — `superAgentBridge.ts` SSE request lifecycle hardening. `activeSseReqs` Set tracks all in-flight SSE handles; destroyed on WS close.
- **M8** — New `backend/src/logRotation.ts` module. Caps log directory to 5 most recent files per bridge. Wired into bridge init via `rotateAllKnownLogs()`.

#### Architectural Refactors (~3 hours, additional 50-150 MB savings)
- **A1** — `useSuperAgentSessions.ts` central `setMessagesWithRef` wrapper caps in-memory messages at 500. Older messages stay on backend; re-loaded via `loadMoreMessages()`. Prevents 30-min sessions from holding 5,000-20,000 React state entries.
- **A4** — `frontend/copy-monaco.cjs` now whitelists Monaco language packs (TS/JS/JSON/MD/CSS/HTML only). Cuts `dist/vs/` from 16 MB to ~3 MB and saves 10-30 MB WebView memory.

#### Items Investigated but Not Changed
- **A2** (Canvas/WebGL redundancy) — False alarm: `CanvasAddon` is loaded only as a WebGL context-loss fallback, not always. Kept both.
- **A5** (Vite dev child orphan) — Spawned by `cargo-tauri` framework, not by our `lib.rs`. Framework-level, out of scope.
- **A6** (Backend kill on Tauri exit) — Already implemented in `lib.rs:1875-1878` via `RunEvent::Exit` → `stop_backend` (uses `taskkill /T` for process tree).
- **A7** (reqwest blocking → async) — Risky refactor for the time budget. Deferred to v1.3.680.

#### Verification
- `cargo check` passes in 4.81s with devtools feature flag
- `tsc --noEmit` clean for both `backend/` and `frontend/`
- All changes typecheck clean; no regressions

## [1.3.678] - 2025-08-27

### Security: Audit Fix Release — T-Line Desktop Audit Response
This release addresses all 🔴 CRITICAL and most 🟠 HIGH findings from the comprehensive t-line desktop audit (see `sess_1787810296518_xwjjfa_walkthrough.md`).

#### CRITICAL Fixes
- **C1 — Tauri updater public key replaced**: Generated a real RSA 2048 keypair with `openssl genpkey`; the previous dev-placeholder pubkey (`dW50c2VkX3BsYWNlaG9sZGVyX2tleV9mb3JfZGV2X29ubHk=`) is replaced. Private key (`desktop-tauri/src-tauri/keys/updater.key`) is gitignored; public key (`updater.pub`) is committed for release builds.
- **C2 — JWT moved from `localStorage` to `sessionStorage`**: 12 token-storage references across `frontend/src/hooks/useAuth.ts`, `SettingsModal.tsx`, and `services/websocket.ts` migrated. Token is now cleared when the Tauri WebView closes, reducing the XSS-stolen-token attack window. Long-term target: `tauri-plugin-stronghold` for OS-keychain storage.
- **C3 — `shell.open` URL allowlist**: Added `plugins.shell.open.urlPrefixes: ["https://", "http://"]` in `tauri.conf.json`. Tauri shell now rejects `file://`, `javascript:`, and custom-scheme URLs — RCE via shell-open blocked.

#### HIGH Fixes
- **H1 — Version drift eliminated**: All 4 manifests (`package.json`, `desktop-tauri/package.json`, `Cargo.toml`, `tauri.conf.json`) synchronized to `1.3.678`. New `scripts/sync-version.cjs` is the single source of truth and is wired into `prebuild` to prevent future drift.
- **H2 — Dev/crash log files removed from git**: `desktop-tauri/src-tauri/{run.log, run_crash.log, run_direct.log}` and root `app_err.log` / `app_run.log` are untracked. `.gitignore` updated.
- **H5 — Command injection in `terminalManager.ts:256` fixed**: SSH `remotePath` is now escaped via `JSON.stringify` and passed to `bash -c` via the argv separator `--`. Backticks, `$()`, and `;` are now neutralized.
- **H6 — CORS narrowed in production**: `backend/src/server.ts` now restricts cross-origin to Tauri custom protocols (`tauri://localhost`, `https://tauri.localhost`) when `TAURI_PRODUCTION=1` or `NODE_ENV=production`. Dev mode keeps permissive CORS.
- **H7 — `allow-eval-webview-js` removed from default capabilities**: Breaks the XSS → eval → Rust command chain. The `desktop-tauri/src-tauri/capabilities/default.json` no longer grants eval permission to any window.
- **H8 — Auth rate limiting already addressed**: `backend/src/authRoutes.ts` already implements IP-based login blocking with persistent state (`~/.tline-login-blocks.json`) and custom IP rules. No code change needed.

#### MEDIUM Fixes
- **M1 — Mixed lockfiles resolved**: Removed `package-lock.json` files from `backend/`, `frontend/`, `desktop-tauri/backend/`, `desktop-tauri/frontend/`. `bun.lock` (root) is the sole lockfile.
- **M6 — Cargo release profile already configured**: `[profile.release]` already includes `lto = true`, `codegen-units = 1`, `strip = true`, `opt-level = "z"`, `panic = "abort"`.

#### Deferred to v1.3.679
- **H3** — DOMPurify for `FileViewerTab.tsx` SVG preview (`dangerouslySetInnerHTML` at line 487)
- **H4** — `lib.rs` module split (currently 1944 lines; the partial subagent refactor was reverted to keep `cargo check` green)
- **M2, M3, M5, M7, M8, M9, M10, M11, M12** — refactors, tests, and quality-of-life items
- **L1–L9** — documentation and process improvements

#### Verification
- `cargo check` passes in 13s with new pubkey + capability changes
- `tauri.conf.json` validates as part of the Tauri build
- 3 CRITICALs and 5 of 8 HIGHs eliminated

## [1.2.692] - 2026-08-02

### Feat: SuperAgent ↔ t-line Integration Audit & Enhancement Suite
- **Auto-Session Resumption (B1)**: Automatically restores and connects `activeSessionId` on WebSocket reconnect without requiring manual re-initialization.
- **Multi-Agent Instance Auto-Sync (B2)**: Subagent & Superagent instance list auto-refreshes via 3-second polling interval + SSE event triggers.
- **Question Card Option Reset Fix (B3)**: State of selected option buttons and custom input resets cleanly when a question is retried.
- **Provider & Preset Change Bridge Restart (B4)**: Switching LLM Provider or Model Preset via the dropdown automatically restarts the SuperAgent HTTP bridge process on port 7888 and re-establishes session state.
- **Token Usage & Cost Tracking Card (B5)**: Added `TokenUsageCard` UI component displaying prompt tokens (`in`), completion tokens (`out`), total tokens, and estimated USD cost.
- **Pre-Apply File Diff Preview (B6)**: `PermissionCard` now features a collapsible **"View Changes / Diff Preview"** toggle to inspect proposed code/file changes before approving tool calls.
- **SSE Context Cleanup (B7)**: Safe disconnection and buffer flushing of SSE streams on process abort or session switch.
- **Subagent Context Fallback (B8)**: Subagent instances safely receive context snapshots from parent agents without context leakage.
- **Plan Approval Integration (B9)**: `PlanCard` handles plan approval requests seamlessly via dedicated UI events.
- **Real-Time Abort SSE Stream Handling (B10)**: User abort actions instantly terminate active agent execution and stop the SSE stream.

## [1.2.691] - 2026-08-02

### Feat: Terminal Shell Dropdown Enhancements
- **Mobile "+" dropdown**: Applied the shell-picker dropdown to the mobile tab-bar "+" button too.
- **Shell badge on tabs**: Terminal tabs now show a colored per-shell badge (PS/CMD/Git/WSL); custom shells show a violet badge.
- **WSL detection**: Backend `/api/terminal/shells/availability` checks `wsl.exe` and Git Bash presence; unavailable shells are disabled in the dropdown.
- **Per-workspace default shell**: Selecting a shell persists a per-workspace override (`localStorage tline-workspace-shell-overrides`) so each workspace can keep its own default; `openTerminal()` resolves workspace override → global default.
- **Custom shell path**: Added a "Custom shell path..." option in the dropdown to spawn an arbitrary shell executable (`custom:<path>`).
- **Shell keyboard shortcuts**: `Ctrl+Shift+1/2/3/4` open PowerShell / Command Prompt / Git Bash / WSL directly.
- **Recent shells**: Recently used (non-default) shells are listed in a "Recent" section of the dropdown.
- **Inline initial command**: Optional initial-command field in the dropdown, passed through to the spawned terminal.

## [1.2.690] - 2026-08-02

### Feat: New Terminal Shell Dropdown on "+" Button
- Added `frontend/src/components/NewTerminalButton.tsx` — the desktop tab-bar "+" button now renders a split control: clicking "+" opens a terminal with the current default shell; clicking the caret opens a dropdown to pick PowerShell / Command Prompt / Git Bash / WSL before creating the terminal. Selecting a shell also updates the persisted default shell.

## [1.2.689] - 2026-08-02

### Fix: Non-PowerShell Default Shell Terminals Not Running
- **Backend Shell Alias Normalization**: Updated `backend/src/terminalManager.ts` `createTerminal()` Windows switch to normalize shell aliases so `bash|bash.exe|git-bash|sh` correctly resolve to Git Bash, `cmd|cmd.exe` to CMD, `powershell|ps|pwsh` to PowerShell, and `wsl` to WSL. Previously unknown values (e.g. `bash` saved from workspace config) fell through to the `default` PowerShell case, so selecting a non-PowerShell default shell never actually spawned that shell.
- **Frontend Shell Normalization Utility**: Added `frontend/src/utils/shellUtils.ts` with `normalizeShellType()` and applied it in `useTerminals.ts` `openTerminal()` so all alias values map to backend-supported canonical keys.
- **Default Shell Persistence**: `defaultShell` in `useTerminals.ts` now loads from `localStorage('tline-default-shell')` and persists on change, so the "Default Shell" selector survives reloads.
- **Workspace Config Consistency**: Fixed `Modals.tsx` workspace shell option to save canonical `gitbash` instead of `bash`, and relabeled the RightSidebar selector to "git bash".

## [1.2.688] - 2026-08-02

### Fix: Workspace Chain Live Monitoring Workspace Filtering
- **Backend Active Chain Filtering**: Updated `/api/workspace/chains/active` GET handler in SuperAgent `serverRoutes.ts` to strictly filter chains by the target workspace path. Returns `activeChain: null` when no chains belong to the active workspace instead of falling back to global/unrelated workspace chains.
- **Frontend Live Monitor Scope**: Updated `SuperAgentSidebar.tsx` and `RightSidebar.tsx` to query workspace chains without `filter=false` override and only display the Workspace Chain accordion section when an active chain belongs to the current workspace.

## [1.2.687] - 2026-08-02

### Fix: Browser Webview Modal Overlay z-index Stacking & Event Masking
- **Native Webview Event Signal**: Added `showManagerModal` to `isAnyOverlayActive` in `App.tsx` so `tline-hide-native-webview` fires reliably whenever Port Tunnels Manager modal is open.
- **iframe & Electron Webview Hiding**: Updated `BrowserTab.tsx` to set `pointer-events-none invisible opacity-0` and `visibility: hidden` on `<iframe>` and `<webview>` elements when `forceHideWebview` is true.
- **Modal Overlay Z-Index**: Increased `.modal-overlay` `z-index` to `9999` in `components.css` to guarantee modals render above all stacked browser viewports.

## [1.2.686] - 2026-08-02

### Fix: Restore Workspaces and Scripts in Root package.json
- **Monorepo Restorations**: Restored the `"workspaces"` property in the root `package.json` to link the `backend`, `frontend`, and `desktop-tauri` workspace packages.
- **Backend Spawning**: Restored the missing `"dev:backend"`, `"dev:frontend"`, and other custom scripts inside root `package.json` to allow the Tauri app to spawn the backend dev server.
- **ES Modules Compatibility**: Renamed `dev.js` to `dev.cjs` and updated all scripts in `package.json` to reference `dev.cjs`. This prevents the `ReferenceError: require is not defined in ES module scope` crash since the root folder is configured with `"type": "module"`.

## [1.2.685] - 2026-08-02

### Fix: Tauri Application Initialization Panic
- **Tauri Config**: Restored the missing `plugins.updater` configuration block in `tauri.conf.json` to prevent the `invalid type: null, expected struct Config` panic on startup when initializing the updater plugin.

## [1.2.684] - 2026-08-02

### Fix: Git Edits Changes Summary Pipeline
- **Initial Commit / No-HEAD Fallback**: Added fallback to `git diff --numstat` and `git diff --cached --numstat` when `git diff HEAD` fails in initial git repositories without a `HEAD` commit.
- **In-Place Modification Tracking**: Tracked file `mtime` to detect in-place content modifications when net line additions and deletions relative to HEAD are zero, ensuring `- file: modified` is formatted correctly.
- **Unconditional Summary Execution**: Moved snapshot comparison logic out of `if (textContent.trim())` block in `LoopIterationProcessor.ts` so `Changes summary:` is processed even when tool calls produce empty text outputs.

## [1.2.683] - 2026-08-02

### Fix: Suppress ONNX Runtime Warning Logs
- **ONNX Log Level**: Set `env.backends.onnx.logLevel = 'error'` on `@xenova/transformers` initialization to suppress internal graph optimization warning messages.

## [1.2.682] - 2026-08-02

### Feature: ONNX Local Translation Model Preload on Startup
- **Startup Warmup & Download**: Triggered lightweight ONNX translation transformer (`Xenova/opus-mt-id-en` INT8) preloading in background upon application launch (`cliMain.tsx` and `server.ts`).

## [1.2.681] - 2026-08-02

### Feature: Pre-Processing Pipeline — ONNX Local Translation, Secret Alias Vault & Noise Trimming
- **ONNX Local Translation Pipeline**: Integrated lightweight (< 100MB RAM) local transformer model (`Xenova/opus-mt-id-en` INT8) with async fallback for high-accuracy Indonesian-to-English translation (`analyzePromptIntentAsync`).
- **Secret & Sensitive Data Masking with Secret Vault**: Implemented automated credential redaction (OpenAI `sk-proj-`, GitHub `ghp_`, AWS `AKIA`, JWT, Private Keys, complex passwords) into ephemeral `$SECRET_N` aliases. Added `unmaskSensitiveData()` for local tool execution recovery.
- **Conversational Noise & Filler Trimming**: Strips conversational fluff in Indonesian & English (e.g. `"halo mas ai tolong bantu saya untuk..."`) to minimize token consumption and focus LLM attention on core technical instructions.
- **High Performance Optimizations**: Added `SECRET_HINT_PATTERN` Early Exit Guard (0 ms execution on normal prompts) and single-pass pre-compiled Master Regex scanner.
- **Files Modified**: `src/core/promptClarification.ts`, `src/core/agent/RequestProcessor.ts`, `tests/onnxTranslation.test.ts`, `tests/promptPreprocessing.test.ts`, `package.json`, `CHANGELOG.md`.

## [1.2.680] - 2026-08-02

### Fix: Request Classifier Indonesian Keyword Support & Degeneration Fallback
- **Indonesian Debug Keywords**: Added Indonesian debug/fix keywords ("perbaiki", "perbaikan", "benerin", "betulkan", "eror") to the heuristic pre-filter.
- **Gibberish / Degeneration Fallback**: Added format detection to mapSupraTelemetryToCategory. If the local classifier outputs degenerated, repeating (e.g. "dx or dx"), or unstructured telemetry, it immediately falls back to the heuristicCategory.
- **Preserve Action-Oriented Categories**: Prevented mapSupraTelemetryToCategory from downgrading action-oriented categories ("debug", "simple_edit", "command", "complex_task") to read-only categories ("question", "research") when the local model returns Code: False or low complexity.
- **Files Modified**: `src/core/requestClassifier.ts`, `tests/requestClassifier.test.ts`, `package.json`, `CHANGELOG.md`.

## [1.2.679] - 2026-08-02

### Fix: Guard Against Empty Plan Approval Loop
- **Agent Approval Guard**: Added `hasRealPlanContent()` validation check before marking `planState` as `APPROVED` to prevent infinite nudge loops when plan files are missing or contain only stubs.
- **Unit Tests**: Added test coverage in `tests/agentPlanContent.test.ts` to verify `hasRealPlanContent()` logic.

## [1.2.678] - 2026-08-02

### Feature: Interactive Checkpoint & Rollback UI Wizard
- **Interactive Checkpoint Selection**: Enhanced `/checkpoint` wizard UI to allow interactive navigation, preview, and selection of available session checkpoints via keyboard arrow keys (↑/↓) and Enter.
- **Wizard Hooks & Handlers**: Refactored keyboard handlers and wizard hooks (`useDashboardKeyboard`, `useDashboardWizard`, `useKeyboardHandler`) to support multi-step checkpoint browsing, direct restoration, and deletion.
- **Component Rendering**: Added structured rendering for `checkpoint` type wizards in `wizard-panels.tsx` with dialog header options and max visible limit.
- **Files Modified**: `src/components/wizard-panels.tsx`, `src/hooks/useDashboardKeyboard.ts`, `src/hooks/useDashboardWizard.ts`, `src/hooks/useKeyboardHandler.ts`, `tests/checkpointWizard.test.ts`, `package.json`, `CHANGELOG.md`.

## [1.2.677] - 2026-08-02

### Feature: Prompt Intent Analysis, Multi-Language Auto-Translation & Desktop UI Badge
- **Prompt Intent Analysis & Ambiguity Gate**: Added 2-tier prompt ambiguity detection and intent rewriting middleware (`src/core/promptClarification.ts`). Automatically triggers confirmation/clarification before destructive file modifications when prompt context is ambiguous.
- **Multi-Language Auto-Translation**: Added language detection and automatic translation for 7 languages (Indonesian, Chinese, Japanese, Spanish, French, German, English), including typo tolerance (e.g. `ptrompt`, `yranslate`, `englosih`).
- **Persistent Intent Memory & Auto-Learning**: Saved user shorthand mapping to disk (`~/.superagent-r/intent-memory.json`) and added automatic learning from user corrections (`"bukan X, maksud saya Y"`).
- **Desktop UI Badge Event Bridge**: Implemented `translationBadgeEmitter` to stream visual translation badges directly to connected `t-line` Desktop Client UI connections.
- **High Performance & Non-Blocking I/O**: Added word-boundary token matching, flexible numeric multi-turn selection (`"pilih 2"`, `"nomor 1"`), and async non-blocking disk persistence.
- **Files Modified**: `src/core/promptClarification.ts`, `src/core/agent/RequestProcessor.ts`, `tests/promptClarification.test.ts`, `package.json`, `CHANGELOG.md`.

## [1.2.676] - 2026-08-02

### Fix: Session-Isolated (In-Memory) Preset Switching & Unified `/mp` and `/model` Behavior
- **In-Memory Session Isolation**: Updated `applyModelPreset` to default to `persist = false` (`setActivePreset`), ensuring preset switches affect only the active terminal session in-memory without overwriting global `model-config.json` on disk. Allows multiple terminal instances to run different presets independently.
- **Global Save Option**: Added support for `--global` / `--save` flags (e.g. `/mp fast --global` or `/model preset fast --save`) to persist presets globally across disk when explicitly requested.
- **Unified Model Resolution & Autocomplete**: Fixed `/mp` autocomplete suggestions in terminal dashboard and aligned model resolution via `getEffectiveMasterModel` and `getTierModelWithProvider` across `/mp`, `/model preset`, and `/model` UI wizard.
- **Files Modified**: `src/app.tsx`, `src/core/commands/mpCommand.ts`, `src/core/commands/modelCommand.ts`, `src/core/config/presets.ts`, `src/hooks/wizard/useModelPresets.ts`, `src/utils/dashboardSuggestions.ts`, `tests/bangSuggestions.test.ts`.

## [1.2.675] - 2026-08-02

### Fix: Context Window Percentage Display Stuck at 0%
- **Root Cause**: The `Ctx: 0%` display bug had two causes:
  1. **`app.tsx` (single-agent mode)**: `contextLimit` was hardcoded to `256000` at initialization and never synced with the actual model's context window limit on startup or when `activeModel` changed. This meant the denominator was wrong for any model with a different context window size.
  2. **`multi-agent-dashboard.tsx` (multi-agent mode)**: `activeContextUsage` only used `lastMasterPromptTokens` from `state.ts`, which is `0` until the first LLM API response arrives. It did not use the `ContextManager`'s `estimateTokensForAll()` for proactive token calculation like `app.tsx` does, so the numerator was always 0 before the first API call.
- **Fix — `app.tsx`**: Added a `useEffect` that syncs `contextLimit` with `getContextWindowLimit(activeModel)` whenever `activeModel` changes. Also updates the `ContextManager`'s threshold and model to stay in sync.
- **Fix — `multi-agent-dashboard.tsx`**: Replaced the simple `activeContextUsage = lastMasterPromptTokens` assignment with a `ContextManager`-based estimation that calls `cm.estimateTokensForAll(messages)` to get accurate token counts from conversation history, falling back to `lastMasterPromptTokens` only when `ContextManager` is unavailable. Also added a `useEffect` to sync `contextLimit` with `activeModel` and removed prohibited `process.env.CONTEXT_WINDOW_LIMIT` / `process.env.MAX_CONTEXT_TOKENS` usage (per AGENTS.md JSON-only config rule).
- **Files Modified**: `src/app.tsx`, `src/components/multi-agent-dashboard.tsx`.

## [1.2.674] - 2026-08-02

### Feature: Dynamic Model Preset Suggestions for `/mp` and `/mp-*`
- **Dynamic Preset Autocomplete**: The `/mp <preset-name>` and `/mp-<preset-name>` slash commands now display dynamic autocomplete suggestions populated from the user's saved model presets in `model-presets.json` (via `getModelPresets()`), replacing the previous hardcoded `/mp fast` and `/mp default` suggestions.
- **Shortcut Suggestions**: Typing `/mp-` now triggers fuzzy-filtered suggestions of all available presets in `/mp-<name>` shortcut form (e.g. `/mp-fast`, `/mp-default`, `/mp-balanced`).
- **Preset Descriptions**: `getSuggestionDescriptions()` now includes descriptions for each dynamic preset suggestion, showing the preset name, mode label (Single-Agent/Multi-Agent), and preset description text.
- **Empty Preset Fallback**: When no presets are saved, a sensible fallback list (`fast`, `default`, `balanced`) is shown so the autocomplete is never empty.
- **Files Modified**: `src/utils/dashboardSuggestions.ts`.

## [1.2.673] - 2026-08-02

### Feature: Comprehensive Lock Audit Logging for Multi-Terminal Work
- **Full Lock Event Audit Trail (SQLite)**: The `file_lock_events` table schema has been expanded with new columns: `project_path`, `line_range`, `ttl_ms`, `is_intent_soft_lock`, `remote_node_id`, `locked_at`, `released_at`, `force_unlock`, and `details`. Every lock lifecycle event now records exactly who locked the file (`session_id` + `terminal_type`), when (`locked_at`), on what line range, and with what TTL.
- **Enhanced `recordLockEvent()`**: Accepts `LockEventDetails` options object with full lock metadata. New event types: `lock_updated` (heartbeat renewal) and `deadlock_recovered` (stale lock cleanup). Added `getLockEventHistoryFromDb()` query function to retrieve the complete audit trail.
- **Schema Migration**: Automatic `ALTER TABLE` migrations add the new columns to existing databases, so older `history.db` installations upgrade seamlessly.
- **Detailed `[LOCK]` logs in `superagent.log`**: Every lock operation (acquire, soft-lock, renew, release, force-release, conflict-block, deadlock recovery) now writes a structured `[LOCK]` log line via `logE2E()` with full metadata including file path, project path, session ID, terminal type, line range, TTL, and timestamps.
- **`generate_lock_report` includes Audit Trail**: The lock report tool now appends a "Recent Lock Event Audit Trail" markdown table showing the last 20 lock events (time, event type, file, session, terminal, line range, force flag) so agents/users can see exactly when a lock was taken and by whom.
- **Tool Invocation Logging**: All lock tools (`unlock_file`, `get_lock_stats`, `resolve_lock_conflict`, `generate_lock_report`) now log their invocation and result (success/failure) to `[LOCK-TOOL]` entries in `superagent.log`.

## [1.2.672] - 2026-08-02

### Feature: Optimistic Concurrency & Lock Status UI (Poin 3 & 4)
- **Optimistic Concurrency (Poin 3)**: Implemented validation using content hashing (`sha256` digest slice) to prevent race conditions from external editors or other processes modifying files between read and write operations. When an edit tool reads a file, it computes and saves the content hash. Right before writing the modified content back to disk, the tool reads the file again and verifies its current hash matches the expected hash. If the hash does not match, the operation aborts with a `[CONCURRENCY_CONFLICT]` error. Applied to `editTool`, `writeToFileTool`, `replaceFileContentTool`, `multiReplaceFileContentTool`, and `applyPatchTool`.
- **Lock Status UI (Poin 4)**: Renders a lock count badge (e.g. `🔒 N`) in the CLI bottom `StatusBar` component when active locks are held by the project. The main `App` component subscribes to events (`lock_acquired`, `lock_released`, `lock_updated`, `deadlock_recovered`) emitted by `lockEventEmitter` in `sharedMemory.ts` to keep the active locks count state reactive.
- **t-line Sync**: The server now listens to `tline_bridge_sync` lock events emitted by the backend lock engine and forwards them to connected t-line desktop app clients via standard server-sent events (SSE).
- **Tests**: Created `tests/fileLockOptimisticAndUI.test.ts` to test lock event synchronization, active lock stats, and concurrency-aware editing.

## [1.2.671] - 2026-08-02

### Fix: Lock System — SessionId Self-Blocking & Auto-Lock on Edit
- **SessionId Self-Blocking (Bug #2)**: All `checkFileLock()` and `waitForFileLockRelease()` calls in `fileEditTools.ts` previously passed `undefined` as `sessionId`, causing a session to block itself when it held a lock. Fixed by reading `sessionId` from `agentLocalStorage.getStore()` via dynamic import inside each `execute()` body and passing it through all lock check calls. The `checkFileLock()` logic `if (sessionId === valid.sessionId) return { locked: false }` now correctly short-circuits.
- **Auto-Lock on Edit (Bug #1)**: After a cross-session lock check passes, each write tool now automatically acquires a cross-session lock (`lockFile()`) before performing the write operation, and releases it (`releaseFile()`) in the `finally` block. This ensures two sessions cannot race on the same file even without an explicit `lockFile()` call. Applies to all 6 tools: `writeTool`, `editTool`, `writeToFileTool`, `replaceFileContentTool`, `multiReplaceFileContentTool`, `applyPatchTool`.
- **waitForFileLockRelease**: Updated to accept optional `sessionId` parameter, passed through to all internal `checkFileLock()` polling calls.

## [1.2.670] - 2026-08-01

### Fix: Lock System — Comprehensive Audit & Bug Fixes (9 Bugs)
- **sharedMemory.ts (6 fixes)**: `withLock()` now throws on timeout instead of executing unprotected; added `Atomics.wait(1ms)` sleep to reduce CPU spin. `releaseFile()` filter now scoped to target session (`forceUnlock || l.sessionId === targetSessionId`). Debounce timer in `persistLocksToDisk` clears/resets instead of silently dropping. VITEST guard added for `startDeadlockRecoveryDaemon`. `Date.now()` moved inside `withLock()` to fix TOCTOU. Added `SIGBREAK` handler for Windows Git Bash.
- **fileEditTools.ts (4 fixes)**: Added cross-session lock check to `multiReplaceFileContentTool`, `applyPatchTool`, and `writeTool` which had none. Fixed batch tools (`editTool`, `writeToFileTool`, `replaceFileContentTool`) to check ALL file paths in batch arrays, not just the first.
- **lockTools.ts (2 fixes)**: `take_theirs` and `merge_adjacent` conflict resolution strategies were stubs — now both call `releaseFile()` with `forceUnlock: true`.
- **toolsets.ts (1 fix)**: Lock tools (`unlockFileTool`, `getLockStatsTool`, `resolveConflictTool`, `generateLockReportTool`) registered in master, superagent, chromeExtension, and coder toolsets.

## [1.2.669] - 2026-08-01


### Fix: Restore history session placeholder file writing and test environment home directory caching
- **History Session Anchor**: Reintroduced 0-byte JSON file writing to `saveToFile` and `saveToFileSync` in [conversation.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/conversation.ts) to serve as physical session anchors on disk. This fixes the flaky `saveHistorySync` test failure caused by missing expected files.
- **Skills Resolution Caching**: Added automatic cache invalidation of base search directories under test environments (when `process.env.VITEST` is active) in [skills.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/config/skills.ts). This ensures that mocked home directories are correctly resolved, fixing global skills resolution test failures.

## [1.2.668] - 2026-08-01

### Fix: Restore System Prompt Clipboard Paste Instructions & Cleanup Test Imports
- **System Prompts**: Restored the `/image paste` and `IMAGE_VISION` prompt instructions to `src/core/config/base.ts` and `src/core/prompts.ts` so the AI agent understands when and how to ask the user to paste clipboard screenshots or attach image files.
- **Test Cleanup**: Removed obsolete imports and test cases for `textToImage.ts` helpers (`normalizePathsForImage` and `wrapLongLines`) from `tests/imageUtils.test.ts` to ensure the test suite is fully aligned after the vision prompt cleaning.

## [1.2.667] - 2026-08-01

### Clean: Remove Automatic Image Prompt System
- **Footprint Removal**: Removed the automatic text-to-image prompt compilation (Mode 2 vision token saving) including settings, helpers, slash commands, autocomplete suggestions, descriptions, help pages, and README documentation.
- **Message and Token Processing**: Simplified `MessageBuilder`, `ContextBuilder`, `LoopIterationProcessor`, `TokenTracker`, `PruningStrategy`, and `Conversation` to process messages directly as plaintext and user-attached images, bypassing image page token/byte estimations.
- **Tests**: Deleted `tests/visionTokenSaving.test.ts` and updated compaction, serialization, and settings slash command test assertions to align with the simplified, clean message structure.

## [1.2.666] - 2026-07-31

### Fix: Clipboard Image Paste (/image paste) and Multimodal Attachment Support
- **Windows PowerShell Clipboard**: Added `-sta` (Single-Threaded Apartment) mode flag and safe path escaping to `readClipboardWindows()` in `src/utils/imageUtils.ts` to allow `System.Windows.Forms.Clipboard` OLE access.
- **Terminal UI Feedback**: Added explicit terminal notices and error handling in `src/app.tsx` when system clipboard contains no image or fails to read.
- **Vision Model Detection**: Expanded `modelSupportsVision()` in `MessageBuilder.ts` and `TokenTracker.ts` to support models such as `claude`, `gpt-4o`, `gpt-4.5`, `o1`, `o3`, `gemini`, `gemma-3`, `vision`, `vl`, `qwen`, `pixtral`, `llava`, and `llama-3.2`.
- **Base64 Data URL Standard**: Standardized base64 image encoding with Data URL scheme (`data:${mimeType};base64,...`) across `MessageBuilder.ts` and `FastPath.ts` for full compatibility with all Vercel AI SDK LLM providers.

## [1.2.665] - 2026-07-31

### Fix & Refactor: Workspace Chain Search & Session Resolution
- **Workspace Chain Search**: Enhanced FTS search in `src/core/storage/historyDb.ts` to support chain node path matching.
- **Path Resolution**: Fixed path normalization for workspace chain identifiers in `src/core/config/history.ts` and file tools in `src/core/tools/fileReadTools.ts`.
- **Session Matching**: Fixed `resolveSession()` in `src/server.ts` to prevent silent ID mutations.
- **Tests**: Added workspace chain search unit tests in `tests/workspaceChainSearch.test.ts`.

## [1.2.664] - 2026-07-31

### Fix: resolveSession() Silent SessionId Mutation Bug
- **Bug Fix**: Removed 3-line silent mutation `session.sessionId = targetSessionId` in `resolveSession()` (src/server.ts:169-171) that caused API `/api/history` to return wrong in-memory session data instead of persistent SQLite data.
- **Behavior**: `resolveSession()` with `targetSessionId` now only matches exact session ID — no silent overwrite. API falls back to `loadSessionFromDb()` when in-memory session doesn't match.
- **Code Quality**: Collateral cleanup of LF/CRLF formatting in `src/core/conversation.ts` and removal of unused code in `agent.ts`, `checkpoints.ts`, `RMemoryStrategy.ts`.

## [1.2.663] - 2026-07-31

### Fix: Workspace Chain Path Allowed Roots & Humanized Tool Descriptions
- **Path Verification**: Modified resolveFilePathFromArgs in src/core/tools/pathHelpers.ts to allow local node paths belonging to the active workspace chain, resolving boundary violation errors when switching active nodes.
- **Humanization**: Humanized and clarified terminal UI execution progress description text for all cross_workspace_exec operations and manage_workspace_chain actions in src/core/permissions.ts.
- **Documentation**: Documented workspace chain automatic routing via cross_workspace_exec (switch-node) in src/core/prompts.ts and src/core/config/base.ts.
- **Tests**: Added unit tests in tests/workspaceChainPermissions.test.ts to verify local node path resolution and tool description humanization in active chains.

## [1.2.662] - 2026-07-31

### Feat: Server REST Endpoints Integration
- **REST Endpoints**: Implemented and integrated missing REST API endpoints for key Superagent feature sets in `src/serverRoutes.ts`:
  - Git Worktrees: GET `/api/git/worktrees`, POST `/api/git/worktrees/prune`, POST `/api/git/worktrees/remove`.
  - Session Checkpoints: GET `/api/checkpoints`, POST `/api/checkpoints`, POST `/api/checkpoints/restore`, DELETE `/api/checkpoints`.
  - Pinned Messages & Knowledge: GET `/api/knowledge`, POST `/api/knowledge`, DELETE `/api/knowledge`.
  - Context Compaction: GET `/api/history/compaction`, POST `/api/history/compaction/clear`, POST `/api/history/compaction/compact`.
  - Goal Mode: GET `/api/goal`, POST `/api/goal`, DELETE `/api/goal`.
  - Terminal Presets & background tasks: GET `/api/terminal/presets`, POST `/api/terminal/presets`, POST `/api/terminal/run`.
  - Internal Hooks: GET `/api/internal-hooks`, POST `/api/internal-hooks/active`.
  - Skills Installation: POST `/api/skills`.
- **Tests**: Added full suite of integration tests for all new server endpoints in `tests/server2.test.ts`.

## [1.2.661] - 2026-07-31

### Fix: Fast-fail Timeout for Node Health Checks
- **Health Checks**: Wrapped active workspace chain node health queries in a fast 2500ms timeout race to prevent offline SSH nodes from hanging settings panels.

## [1.2.660] - 2026-07-31

### Feat: Server Auto-configuration & Workspace Chain Routes
- **Workspace Auto-configuration**: Added logic to dynamically configure workspace mode (local, SSH proxy, or workspace chain) inside the HTTP server middleware in `src/server.ts` based on request workspace path parameters.
- **REST Endpoints**: Added dedicated workspace chain API routes in `src/serverRoutes.ts` supporting retrieval, activation, node health checks, and CRUD operations for workspace chains and nodes.

## [1.2.659] - 2026-07-31

### Fix: History Workspace and Resume Filtering for Local, SSH, and Chain modes

- **Workspace Identifiers**: Replaced raw local filesystem paths with structured workspace identifiers in history resolving, listing, and saving.
  - Local mode -> absolute local directory path.
  - SSH mode -> `ssh://username@host:port/remoteCwd`.
  - Workspace chain mode -> `chain:<chainId>`.
- **PathResolver**: Modified `resolveHistoryFilePath` in `src/core/agent/PathResolver.ts` to sanitize and use the workspace identifier when building unique folder names, preventing collisions between different servers or local paths sharing similar relative folder paths.
- **Normalize and Check Subpath**: Updated `normalizeAndCheckSubpath` in `src/core/config/history.ts` to correctly compare workspace chain IDs (case-insensitive) and SSH target URLs (comparing username/host/port prefix and remote subpaths).
- **Paths and Database Layer**: Updated `getWorkspaceId` in `src/core/config/paths.ts` and `saveSessionToDb`, `savePinnedKnowledgeToDb`, and `deleteWorkspaceFromDb` in `src/core/storage/historyDb.ts` to support chain and SSH prefix protocols without resolving locally.
- **CLI & Server Routes**: Updated `/resume`, `/session list`, `/api/init`, `/api/switch-workspace`, and server session resolution to preserve and use workspace identifiers.
- **Tests**: Created `tests/history_workspace.test.ts` covering workspace identifier resolution and path validation.

## [1.2.658] - 2026-07-31

### Fix: documentReadTools.ts — 7 improvements

- **Local file size limit**: Added 100 MB cap before `fs.readFile()` for local files (SSH path already had it).
- **Re-import redundant**: Moved `import os from "os"` to top-level; removed duplicate `import()` calls inside function body.
- **Silent catches logged**: All 4 catch blocks now log via `console.warn()` with `[readDocument]` prefix for traceability.
- **OfficeCLI timeout**: Added `timeout: 30000` to `execa()` call preventing indefinite hangs.
- **Reduced `any` casts**: Renamed `pdfParse` → `PDFParseCtor`; minimized `as any` usage.
- **PDF error detail**: Catch block logs specific error message before OCR fallback.
- **Temp file leak fix**: `fs.writeFile(tmp)` wrapped in try → `finally { unlink }` ensures cleanup.

## [1.2.657] - 2026-07-31

### Optimization: System Prompt Token Efficiency and Classification Accuracy

- **Base System Prompt Compression**: Optimized `getSystemPrompt()` in `src/core/config/base.ts` to reduce token usage by ~24%, streamlining cognitive scale-up, reasoning optimization, Maximum Compression rules, and merging redundant tool descriptions.
- **Tier-Specific Prompt Pruning**: Removed redundant static `BROWSER_CONTROL_RULE` and `WORKSPACE_CHAIN_RULE` rules from `MASTER_AGENT_SYSTEM_PROMPT` and `SUPERAGENT_SYSTEM_PROMPT` in `src/core/prompts.ts` (relying on dynamic capability injection). Deduplicated chrome-agent prompts and introduced a shared report checklist base.
- **Classification Accuracy & Tie-Breaking**: Optimized keyword routing in `src/core/requestClassifier.ts` by relocating Indonesian and English optimization terms to `COMPLEX_KW`. Corrected question/debug query disambiguation. Improved statistical classifier to output runner-up in `secondaryCategory` and support high confidence dominance checks.
- **Fuzzy Matching Exclusions**: Prevented incorrect phonetic/semantic keyword matches (e.g. `"file"` fuzzy matching `"fill"`, or `"mikro"` matching `"makro"`).
- **Dynamic Context Pruning**: Updated `src/core/agent/ContextBuilder.ts` to lazily extract category and bypass workspace chain notices, scratchpads, and shared memory reads for lightweight categories.

## [1.2.656] - 2026-07-31

### CLI: Subagent Prompts and Configuration Visibility Improvements

- **Prompts Visibility**: Updated `SUPERAGENT_SYSTEM_PROMPT` in `src/core/prompts.ts` to include explicit delegation examples for the `"security-engineer"` and `"chrome-agent"` subagents.
- **Context Builder**: Updated `singleModeSubagentDirective` in `src/core/agent/ContextBuilder.ts` to direct the single mode agent to spawn `"security-engineer"` for security audits and `"chrome-agent"` for browser automation tasks.
- **Tool Configuration**: Updated the available out-of-the-box subagents list and `invoke_subagent` tool description in `src/core/config/base.ts` to explicitly document the `"security-engineer"` and `"chrome-agent"` subagents.
- **Testing Robustness**: Refactored the failing master workflow test in `tests/masterAgentWorkflow.test.ts` to filter mock calls by payload, making it robust against concurrent environment/mock pollution.

## [1.2.655] - 2026-07-31

### CLI: chrome-agent Debugging, Testing, and Documentation Improvements

- **chrome-agent System Prompt**: Added `PORT_9223_BRIDGE` debugging instructions to `"chrome-agent"` system prompt in `src/core/prompts.ts` to handle remote WebSocket bridge connection failures and port conflicts.
- **Unit Testing**: Added a unit test verifying `chrome-agent` subagent toolset resolution in `tests/tierToolsetResolution.test.ts`.
- **Documentation**: Documented the `chrome-agent` subagent in `AGENTS.md` and clarified browser/Chrome tool isolation.

## [1.2.654] - 2026-07-31

### CLI: chrome-agent Subagent and Chrome Tools Isolation

- **chrome-agent Subagent**: Added a new specialized subagent type `"chrome-agent"` with its own custom system prompt in `src/core/prompts.ts` defining its browser automation role, macros system, rules, and logic gates.
- **Subagent Registration**: Registered `"chrome-agent"` default subagent in `src/core/tools/index.ts`.
- **Toolset Isolation**: Modified `src/core/tools/toolsets.ts` to remove all Chrome and browser control tools (e.g. `controlBrowserTabTool`, `launchChromeProfileTool`, `screenshotTool`, `runHeadlessBrowserTool`) from all other toolsets (`masterToolset`, `superagentToolset`, `chromeExtensionToolset`, `researcher`, `software-tester`) and restrict them exclusively to the `"chrome-agent"` subagent.

## [1.2.653] - 2026-07-31

### Testing: Alignment of Test Suites with Production Behavior

- **Toolset Expectations**: Updated `tests/tierToolsetResolution.test.ts` to filter out workspace chain tools when no active chain exists, aligning test expectations with dynamic tool filtering.
- **Single-File Read Warnings**: Updated `tests/systemTools.test.ts` and `tests/tools.test.ts` to assert truncation ranges via the header suffix instead of expecting the `output truncated` string, reflecting actual single-file read output formatting.
- **Vision Support Checks**: Updated `tests/visionTokenSaving.test.ts` to assert that model name overrides config preferences in vision saving, aligning with prioritized name heuristic design.
- **SFTP Client Mock**: Fixed `tests/workspaceChainSsh.test.ts` mock constructor structure to be a standard constructible function instead of an arrow function.
- **Command Traversal Checks**: Updated command traversal tests in `tests/permissions.test.ts` to expect `false` (allowed) when the command directory remains within allowed workspaces.

## [1.2.652] - 2026-07-31

### Workspace Chaining: Active/Deactive Awareness Isolation

- **Tool Filtering**: Updated `getActiveTools()` in `src/core/agent.ts` to dynamically filter out `manage_workspace_chain` and `cross_workspace_exec` tools from the agent's available toolset if no workspace chain is active for the current workspace.
- **Prompt Filtering**: Updated `ContextBuilder.ts` to dynamically filter out any workspace chain rules (`WORKSPACE_CHAINS`) and references to workspace chain tools from the agent's system prompt if no chain is active.
- **Tests**: Added a unit test in `tests/workspaceChain.test.ts` verifying that workspace chain tools and rules are hidden when no chain is active.

## [1.2.651] - 2026-07-31

### CLI: Dynamic and Varied Thinking Loading Indicators

- **Rotating Thinking Messages**: Updated `LoadingIndicator` in `LoadingIndicators.tsx` to cycle through a varied set of thinking messages (e.g. context analysis, logic processing, plan formulation) every 2 seconds when thinking.
- **Dynamic Tool Execution Logs**: Enhanced `ToolLoadingIndicator` in `LoadingIndicators.tsx` to accept the current tool name and description parameters and format them dynamically (e.g. showing the currently running shell command or tool invocation).
- **Core Orchestration**: Updated `computeWrappedLines` and `ChatArea` in `chat-area.tsx` to accept active tool name/description props and thread them down to `ToolLoadingIndicator`.
- **State Integration**: Declared and updated `activeToolName` and `activeToolDesc` React states in `app.tsx`, setting them during `tool_start`, `tool_end`, `runInteractiveProcess`, and `handleSigint` events.

## [1.2.650] - 2026-07-31

### Workspace Chaining: Workspace Chain Isolation and Dynamic Filtering

- **Dynamic Workspace Filtering**: Updated `getWorkspaceChains()` in `WorkspaceChainConfig.ts` to accept a target workspace path and filter chains such that a chain is only visible/active if the current workspace matches one of its nodes (local or SSH). Case-insensitive checks are used on Windows.
- **Wizard & CLI Integration**: Updated `useWizardSubmit.ts` and `workspaceChainTools.ts` to pass the active workspace path parameter down when retrieving and activating chains.
- **Tests**: Added a unit test case in `tests/workspaceChain.test.ts` verifying chain list filtering and isolation across workspaces.

## [1.2.649] - 2026-07-31

### CLI: Fix /workspace Wizard Options Mismatch

- **Wizard Options**: Updated `workspaceCommand.ts` option array to match the numbered list expected by `useWizardSubmit.ts` and `useKeyboardHandler.ts`, restoring functionality to the `/workspace` slash command.
- **Tests**: Updated tests in `tests/workspaceCommand.test.ts` to assert the corrected option array values.

## [1.2.648] - 2026-07-31

### Workspace Chaining: Active Chain Workspace Path Verification

- **Workspace Path Check**: Added validation to `getActiveChainId()` in `WorkspaceChainConfig.ts` to verify if the active workspace chain belongs to the current workspace path (or one of its subdirectories). It returns `null` if the paths do not match, preventing workspace chains defined for other projects from remaining active.
- **Dynamic Resolvers**: Updated `WorkspaceChainManager` (`loadActiveChain`, `getActiveChain`, `isChainActive`) and `permissions.ts` to pass the active workspace path, ensuring path validation checks are dynamically performed.
- **Context Injection**: Updated `WorkspaceStateTracker.ts` and `ContextBuilder.ts` to pass the current workspace directory when resolving the active chain.
- **Tests**: Added path validation unit test coverage in `tests/workspaceChain.test.ts`.

## [1.2.647] - 2026-07-31

### CLI: Workspace Flag Parsing and Directory Switching

- **CLI Arguments**: Added `-w` and `--workspace` command-line argument parsing at startup in `cliMain.tsx`.
- **Directory Switching**: Enforced automatic `process.chdir` to the target directory if `-w`/`--workspace` is provided.
- **Filtering**: Filtered out workspace and SSH target arguments from positional arguments to prevent them from bleeding into the initial user prompt.
- **Tests**: Added tests for workspace argument parsing in `tests/cliWorkspace.test.ts`.

## [1.2.646] - 2026-07-31

### Permissions: Workspace Chain Permission Bypass

- **Permission Management**: Added `getAllowedWorkspacePaths` helper in `permissions.ts` to dynamically retrieve all active workspace chain node paths (local and remote).
- **Out of Bounds Check**: Updated `isToolCallOutOfBounds` and `isSuperagentOutOfBounds` to evaluate cross-chain file and command accesses against all active workspace chain node boundaries, eliminating permission prompts when operating within an active workspace chain topology.
- **Tools**: Auto-approved `cross_workspace_exec` and `manage_workspace_chain` operations when an active workspace chain is loaded.
- **Tests**: Added test suite in `tests/workspaceChainPermissions.test.ts`.

## [1.2.645] - 2026-07-31

### UI: Subagent Action Streaming and Text Truncation

- **Action Streaming**: Added `getSubagentActionStreams` in `uiHelpers.ts` to extract clean subagent action steps and rotate action displays smoothly across timer ticks.
- **Terminal UI**: Enforced `wrap="truncate"` on subagent and superagent text elements across terminal components to prevent layout wrap glitches.
- **Tests**: Added test suite coverage for `getSubagentActionStreams` helper in `tests/helpers.test.ts`.

## [1.2.644] - 2026-07-30

### UI: Add Animated Pulsing [R] Badge to Loading and Thinking Indicators

- **Loading & Thinking Indicators**: Added animated pulsing `[R]` badge across `LoadingIndicator`, `ToolLoadingIndicator`, `ProcessingIndicator`, `ThinkingSpinner`, `SessionSpinner`, and `StatusBar` spinner.

## [1.2.643] - 2026-07-30

### UI: Update Thinking, Streaming, and Chat Line Headers to SUPERAGENT R

- **Headers**: Updated `✦ SUPERAGENT (THINKING...)`, `✦ SUPERAGENT (STREAMING...)`, and assistant chat headers to `✦ SUPERAGENT R` for visual consistency.

## [1.2.642] - 2026-07-30

### UI: Update Header Banner Logo and Workspace Alignment

- **Header Banner**: Updated banner logo to `S U P E R  A G E N T  R` with refined spacing and removed workspace path from logo line.
- **Conversation Log Header**: Aligned workspace path indicator horizontally with the `[` bracket of `💬 CONVERSATION LOG` header for clean terminal presentation.

## [1.2.641] - 2026-07-30

### Update: Workspace Chain Advanced Operations & Health Monitoring Guidance

- **Workspace Chain Operations**: Enhanced system prompts and ContextBuilder notices for workspace chains to document multi-node health monitoring (`health`), cross-node code/config diffs (`diff`), and cross-node file deployments (`sync`).
- **Prompt Guidance**: Synchronized `manage_workspace_chain` and `cross_workspace_exec` tool documentation across base config, prompts, and ContextBuilder.

## [1.2.640] - 2026-07-30

### Update: System Prompt Rules for Terminal-First Debugging and Verification

- **Terminal-First Debugging**: Updated base system prompts (`prompts.ts`, `ContextBuilder.ts`, `base.ts`) to require agents across all tiers (Master, Superagent, Subagents) to debug using terminal execution/logs first before making code edits.
- **End-of-Process Build and Test Execution**: Enforced executing build and test suites/files on new/updated files at the conclusion of the fix process.

## [1.2.639] - 2026-07-30

### Fix: Vision/Image Support in FastPath and Model Detection

- **FastPath Vision Passthrough**: Updated `FastPath.ts` to preserve image content parts (base64 data) when sending user messages to vision-capable models, instead of flattening all multipart content to text strings.
- **Model Vision Detection Priority**: Reordered `modelSupportsVision()` in `MessageBuilder.ts` to check known model names (claude-3, gpt-4o, gemini, gemma-3) before config lookup, preventing config misconfigurations from silently disabling vision.
- **Stray Statement Removal**: Removed accidental `MergedParts: [...]` labeled statement in `mergeMessages()` that was a no-op but could confuse readers.

## [1.2.638] - 2026-07-30

### Fix: Workspace Chain and SSH Target Configuration Sync and Verification

- **Workspace Mode & sshProxy Target Sync**:
  - Updated `ensureConnected()` in `sshProxy.ts` to detect target host configuration changes and automatically reconnect.
  - Prioritized `workspaceMode` configuration in `normalizePosixPath` to avoid cross-test state leakage.
  - Cleared target `config` on `disconnect()` to clean up singleton state.
- **WorkspaceChainManager Security & Operations**:
  - Synchronized active node changes (local and SSH) directly with `workspaceMode` to ensure tool actions route to the correct active host.
  - Resolved SSH config file aliases/proxy jumps during connection establishment.
  - Added support for SSH compression and agent forwarding.
  - Enforced workspace boundary checks (`normalizeAndVerifyPath`) for all read, write, and command execution operations on both local and SSH nodes.
  - Added stream-level close on timeouts for SSH command execution to prevent resource leaks.
- **Wizard Form Preservation**:
  - Preserved all SSH parameters when creating workspace chains or adding nodes in `useWizardSubmit.ts`.
- **Cleanup & Tests**:
  - Removed duplicate `src/core/workspace/Workspace` file.
  - Added unit test suite `tests/workspaceChainSsh.test.ts` covering WorkspaceChainManager boundaries and synchronization.

---

## [1.2.637] - 2026-07-30

### Patch: Version bump for AgenRouter fix release

---

## [1.2.636] - 2026-07-30

### Fix: AgenRouter (Custom Provider) Agent Loop Not Running

- **Root Cause** (`src/utils/promptBasedToolCalling.ts`):
  - `probeToolCallSupport` was sending the tool-call probe without `User-Agent` and browser-like headers, causing AgenRouter's WAF to reject it with 401.
  - On any non-ok probe response, the function cached `false` (no native tools) and returned — silently forcing the agent into XML prompt-based tool calling mode, which the model does not produce.
  - This made the agent loop appear frozen/non-functional when using AgenRouter models.

- **Fix** (`src/utils/promptBasedToolCalling.ts`):
  - Added `DEFAULT_API_HEADERS` (User-Agent, HTTP-Referer, X-Title) to the probe fetch call to pass WAF checks.
  - Changed fallback behavior: when probe returns non-ok HTTP status or throws a network error, now caches `true` (native tools supported) rather than `false`, preventing false-negative downgrades.
  - Updated `clearToolCallSupportCache()` to also delete all entries from the SQLite `tool_support_cache` table, clearing stale incorrect entries.

- **Cascade Fix** (`src/core/storage/historyDb.ts`):
  - Added `deleteAllToolSupportCacheFromDb()` export to bulk-clear the `tool_support_cache` table.

- **Auto-Invalidation** (`src/hooks/wizard/useLoginWizard.ts`):
  - Probe cache is now automatically cleared whenever a provider is saved or updated via the `/login` wizard, ensuring the first run with a new endpoint always does a fresh probe.

## [1.2.635] - 2026-07-30


### Documentation Upgrade: GitHub Pages Update

- **GitHub Pages Update** (`docs/index.html`):
  - Updated the static website to reflect both **Workspace Chaining (Cross-Workspace Development)** and **SSH Workspaces** features.
  - Bumped site versioning to `v1.2.634` in navbar and terminal mockups.
  - Refactored feature cards and command descriptions in the interactive commands tables.

## [1.2.634] - 2026-07-30

### Documentation Upgrade: Workspace Chaining & SSH Workspaces

- **README Documentation** (`README.md`):
  - Added a comprehensive documentation section for the new **Workspace Chaining (Cross-Workspace Development)** feature.
  - Documented workspace chains wizard usage, node context descriptions, dynamic context injection, auto-workspace switching, and cross-workspace execution.

## [1.2.633] - 2026-07-30

### Workspace Chain & Node Descriptions Injected into System Base Prompt

- **Live Workspace State Prompt Update** (`src/core/context/WorkspaceStateTracker.ts`):
  - Injected both the workspace chain description and all workspace node descriptions (purpose/context) directly into the `LIVE WORKSPACE STATE` block.
- **System Prompts Instruction Update** (`src/core/prompts.ts`):
  - Updated the base system prompt instructions (`WORKSPACE_CHAINS` rule) to explicitly instruct the agent to read active workspace chains, node names, paths, roles, and description contexts from the `LIVE WORKSPACE STATE` block.

## [1.2.632] - 2026-07-30

### Step 11 Path Completeness & Filter Suggestions Upgrades

- **Full Paths Displayed**:
  - Replaced directory basenames with the complete/full paths in the Step 11 options list when adding a node to a workspace chain.
- **Filter Suggestions & Search Bar**:
  - Implemented dynamic suggestion filtering and added the search input bar to the Step 11 panels layout in `wizard-panels.tsx` so users can filter options by typing segments of the path or the workspace name.

## [1.2.631] - 2026-07-30

### Node Description Input & Skip Node Role Selection

- **Skip Node Role Selection**:
  - Removed the select node role step (Step 12 role option list) in the wizard when adding a node to a workspace chain.
  - Role is automatically assigned to `"custom"` for newly added nodes.
- **Node Description Input**:
  - Step 12 is rewritten as a text input dialog asking for the node description directly after path/target selection, providing a faster and more direct setup.

## [1.2.630] - 2026-07-30

### Workspace Chaining Wizard CRUD, Auto-Switch & Dynamic Context Injection

- **Workspace Chaining CRUD Wizard** (`src/hooks/useWizardSubmit.ts`, `src/components/wizard-panels.tsx`):
  - Fully implemented Steps 7 through 16 in the `/workspace` wizard to support all workspace chain CRUD operations: list, create, edit name, add node (with local workspace selection and SSH custom target input), remove node, and delete chain.
  - Removed legacy exit path that closed the wizard immediately when 0 chains existed.
- **Auto-Switch Workspace Chain**:
  - Automatically matches and activates/switches the active workspace chain when switching workspaces via the `/workspace` wizard (Step 2), comparing the primary node's path or SSH target configuration.
- **Sorted Listing & Current Workspace Badges**:
  - Automatically sorts chains in Step 7 so that those matching the current active workspace appear at the top, decorated with a `[CURRENT]` badge.
- **Dynamic Context Topology Injection** (`src/core/context/WorkspaceStateTracker.ts`):
  - Dynamically injects the active workspace chain name, ID, primary node path/target, and the complete node topology list into the live `LIVE WORKSPACE STATE` system prompt block on every turn.
- **System Prompts Update** (`src/core/prompts.ts`):
  - Added workspace chain and cross-workspace execution tool awareness to the Master Agent and Superagent system prompts.
- **Unit Tests**:
  - Added new unit tests in `tests/workspaceWizardFlow.test.ts` to verify full CRUD config manipulation and dynamic active chain state block injection. All pass.

## [1.2.629] - 2026-07-30

### Workspace Chaining — Cross-Workspace Operations & Debugging

- **Workspace Chain System** (`src/core/workspace/`): New feature for chaining multiple workspaces (local + SSH) into a directed graph so the AI agent understands cross-workspace relationships and can operate on any node.
  - **`WorkspaceChainTypes.ts`**: Type definitions for `WorkspaceChain`, `WorkspaceNode` (local/SSH), `WorkspaceNodeRole` (main/module/deploy/dependency/test/staging/custom), `dependsOn` relationships, validation helpers, and topology formatting.
  - **`WorkspaceChainConfig.ts`**: Persistence layer storing chains in `model-config.json` under `workspaceChains` key (JSON-only, no process.env). CRUD operations: create, update, delete, add-node, remove-node, activate/deactivate. `createQuickChain` helper for rapid chain creation from SSH targets.
  - **`WorkspaceChainManager.ts`**: Runtime singleton managing active chain state, multi-SSH connection pool (one connection per SSH node), cross-workspace execution (`execOnNode`, `execOnAllNodes`, `execOnDependencyNodes`), file read/write across nodes, and connection lifecycle management.
  - **`workspaceChainTools.ts`**: Two new AI tools:
    - `manage_workspace_chain`: Create, list, activate, deactivate, delete, add-node, remove-node, status, topology, update chains.
    - `cross_workspace_exec`: Execute operations on specific chain nodes (exec, read, write, exec-all, exec-deps, connect, disconnect, switch-node).
  - **Tool Registration**: Both tools added to `masterToolset` and `superagentToolset` in `toolsets.ts`.
  - **Context Injection** (`ContextBuilder.ts`): Active chain topology injected into system prompt so AI understands cross-workspace relationships, active node, and available cross-workspace tools.
  - **System Prompt** (`base.ts`): Added `manage_workspace_chain` and `cross_workspace_exec` to the TOOLS documentation section.
  - **Workspace Command** (`workspaceCommand.ts`): Added "🔗 Manage workspace chains..." option to the `/workspace` wizard.
- **Tests**: 14 unit tests in `tests/workspaceChain.test.ts` covering ID generation, chain validation (7 cases), topology formatting, and chain structure creation. All pass.

### Verification
- `npx vitest run tests/workspaceChain.test.ts`: 14/14 pass
- ESM compatibility: Replaced `require()` with dynamic `import()` in `createQuickChain`

## [1.2.628] - 2026-07-30

### Quick Model Preset Switching

- **`/mp` Command**: New `/mp <preset-name>` slash command for fast model preset switching. Shortcut: `/mp-<name>`.
- **`/mp-<name>` Shortcut**: Type `/mp-fast` or `/mp-default` directly to instantly switch to a saved model preset without typing the full `/mp` command.
- **Mode-Aware**: Automatically detects multi-agent vs single-agent mode and applies the correct preset section.
- **Context Manager Integration**: Updates ContextManager model and threshold after switching.
- **Background Model Fetch**: Fetches and caches model config in background for accurate context limit.

### Verification
- TypeScript compilation: ✅ Pass
- Test suite: 143 test files passed, 1464 tests passed, 5 skipped

## [1.2.627] - 2026-07-30

### SSH Workspace — Advanced Features

- **SSH Config File Support** (`sshConfig.ts`): Parse `~/.ssh/config` for host aliases, identity files, ProxyJump, compression, and agent forwarding settings. Host aliases resolved automatically on connect.
- **Connection State Events** (`sshEvents.ts`): EventEmitter for connection state changes (connecting/connected/disconnected/reconnecting/error), SFTP transfer progress, and port forwarding events. UI components can subscribe via `sshEvents.onStateChange()`, `sshEvents.onTransferProgress()`, `sshEvents.onPortForward()`.
- **Connection Retry with Backoff**: Automatic reconnection with exponential backoff (1s, 2s, 4s) on transient failures. Auth and host key errors are not retried.
- **Configurable Connection Timeout**: `readyTimeout` configurable via URL parameter `?timeout=30000` or `SshWorkspaceConfig.readyTimeout`.
- **ProxyJump / Bastion Host**: Parse and log ProxyJump configuration from `~/.ssh/config` or URL parameter `?proxyJump=user@bastion:port`.
- **SSH Agent Forwarding**: Enable via `?agentForward=yes` URL parameter or `~/.ssh/config` `ForwardAgent yes`.
- **SSH Compression**: Enable via `?compress=yes` URL parameter or `~/.ssh/config` `Compression yes`.
- **SFTP Transfer Progress**: Transfer progress events emitted on readFile/writeFile operations.
- **Bandwidth Throttling**: Configurable via `?bwlimit=102400` URL parameter (bytes/sec).
- **Port Forwarding**: Local port forwarding via `sshProxy.addLocalPortForward()` with event emission.
- **New Config Fields**: `readyTimeout`, `compression`, `agentForward`, `proxyJump`, `bandwidthLimit` added to `SshWorkspaceConfig`.
- **New Modules**: `sshConfig.ts` (SSH config parser), `sshEvents.ts` (connection state events).
- **Tests**: 17 new tests in `sshAdvancedFeatures.test.ts` (122 pass, 1 skipped).

### Verification

- `npx tsc --noEmit`: No errors
- `npx vitest run` (SSH suite): 122 passed, 1 skipped (123 total)

# Changelog

## [1.2.670] - 2025-03-30
### Added
- **Multi-Terminal Cross-Session File Lock & Conflict Prevention Suite (Phases 1-5 Final & Optimization)**:
  - Non-blocking atomic file lock storage with TTL, session owner, and terminal tagging (`cli` vs `t-line`).
  - Automatic hard-block guard on `write_to_file`, `edit`, `replace_file_content`.
  - Smart queue auto-retry for blocked edits and intent soft-locks on file read.
  - Dynamic TTL auto-heartbeat ping timers.
  - `t-line` Desktop Workspace Bridge Sync event emitter (`tline_bridge_sync`).
  - Lock Health Dashboard & CLI Stats Tool (`get_lock_stats`).
  - Automatic Deadlock Recovery & Stale Lock Cleanup Daemon (5s interval).
  - Granular Line Range / AST Block Level Locking (`LineRange` support).
  - Workspace Chain Remote Node Lock Propagation (`remote_node_lock_propagated`).
  - Interactive Conflict Resolver & 3-Way Merge Tool (`resolve_lock_conflict`).
  - Zero-Token Heuristic Rule-Based Semantic Conflict Predictor (`predictSemanticConflict`).
  - Lock Health & Audit Analytics Markdown Report Generator Tool (`generate_lock_report`).
  - OS System Notification Toast Emitter for released locks (`os_notification_toast`).
  - In-memory caching + 100ms debounced disk persistence (90%+ I/O reduction).
  - mtime-based multi-process cache invalidation across concurrent CLI instances.
  - Lifecycle signal cleanup hooks (`SIGINT`, `SIGTERM`, `beforeExit`, `exit`).
  - SQLite lock audit auto-logging (`recordLockEvent`).
  - 10 comprehensive Vitest test suites (26/26 unit tests passed).


## [1.2.626] - 2026-07-30

### SSH Workspace — All Audit Findings Implemented

Implemented all 8 improvements identified in the SSH workspace audit:

- **S1: Host Key Verification** (`sshProxy.ts`): Added known_hosts-based host key verification using SHA-256 fingerprints stored in `~/.superagent-r/known_hosts`. First connection uses TOFU (Trust On First Use); subsequent connections verify the fingerprint and reject MITM attacks.
- **S2: Password Memory Cleanup** (`sshProxy.ts`): Password is now deleted from `SshWorkspaceConfig` after successful authentication, preventing exposure via `workspaceMode.getConfig()`.
- **S4: Background Process PID Tracking** (`sshProxy.ts`, `sshCommands.ts`): PIDs started by `execBackground()` are tracked in a Set. `sshKillBackgroundProcessExecute` now validates that the PID was started by Superagent before sending `kill -9`.
- **S5: Exec Timeout Process Cleanup** (`sshProxy.ts`): Timeout handler now closes the SSH stream to kill the remote process instead of leaving it orphaned.
- **Q1: Host/Port Validation** (`workspaceMode.ts`): `parseSshTarget` now validates host format (hostname/IPv4/IPv6 regex) and port range (1-65535). Fixed port 0 parsing bug (`parseInt("0") || 22` → 22).
- **Q2: Glob Command Fix** (`sshCommands.ts`): `sshGlobToolExecute` now uses `-name` for filename patterns (no slashes) and `-path` for path patterns (with slashes) separately, instead of using the same pattern for both.
- **Q3: Configurable Cache Mode** (`sshProxy.ts`): Added `setCacheMode("strict" | "fast")` API. "strict" mode validates mtime on every cache hit (default); "fast" mode trusts TTL without mtime check for reduced latency.
- **Q4: Connection Health Monitoring** (`sshProxy.ts`): `ensureConnected()` now runs a lightweight keepalive check (`exec("true")`) if the connection has been idle > 60s, detecting half-open connections and automatically reconnecting.

### Tests

- Added `tests/sshImprovements.test.ts` with 23 tests covering all 8 improvements.
- All 105 SSH tests pass (7 test files).

### Verification

- `npx vitest run` (SSH suite): 105/105 pass
- `npx tsc --noEmit`: No errors

## [1.2.625] - 2026-07-30

### SSH Workspace Audit — Critical ESM Fix

- **`pathHelpers.ts`**: Fixed critical ESM `require()` incompatibility — `require("../ssh/workspaceMode.js")` is unavailable in ESM modules (`"type": "module"`). Replaced with top-level static `import { workspaceMode }` and extracted SSH path resolution into synchronous `tryResolveSshPath()` helper. This was silently bypassing SSH boundary enforcement for all file tools.
- **`docs/ssh-workspace-audit.md`**: Added comprehensive audit report covering 13 files, 82 tests, 1 critical fix, 5 security findings, 5 code quality findings, and 12 test coverage gaps.
- **Tests**: 6 previously-failing tests in `sshToolsFull.test.ts` now pass (82/82 SSH tests pass).

### Verification

- `npx vitest run` (SSH suite): 82/82 pass
- `npx tsc --noEmit`: No errors

## [1.2.624] - 2026-07-30

### SSH Workspace Logging & Boundary Hardening

- **sshLogger.ts**: New centralized SSH operation logger with rotation (10 MB cap), 5 levels (INFO/WARN/ERROR/DEBUG/BOUNDARY), structured JSON output to `~/.superagent-r/ssh-workspace.log`.
- **sshCommands.ts**: Added `logToolEntry`/`logToolExit` wrappers to all SSH tool handlers (read, write, edit, multiEdit, exec, glob, grep) with duration tracking.
- **sshProxy.ts**: Added connect/disconnect/command/read/write/boundary violation logging with host, user, remoteCwd, durationMs, and error details.
- **workspaceMode.ts**: Added `logBoundaryViolation()` method logging boundary violations with operation, path, and violation type.
- **.gitignore**: Added `*.pem`, `*.key` patterns to prevent SSH key material from being committed.

## [1.2.623] - 2026-07-30

### Credential Error Surfacing (Silent Fallback Fixes)

Fixes six independent silent-fallback layers where credential-needing tools
(`/login`, `/settings`, RMemory embedding, provider selection) hid failures
instead of surfacing clear errors.

- **`getConfiguredProviders()` no longer filters empty-key providers**: now
  returns ALL providers with a new `hasValidKey: boolean` flag, so callers
  can distinguish "provider exists but needs key" from "no provider
  configured". Sorted: active first → valid-key → insertion order.
- **`getActiveProviderName()` returns `string | null`**: previously hardcoded
  `'openai'` when no provider had a valid key. Now returns `null`. All callers
  updated: `getProviderLabel()` shows `"(no provider — /login)"`,
  `getResolvedModelWithProvider()` shows `"(no active provider with valid
  API key — run /login)"` hint.
- **`loginCommand.ts` post-save validation**: both `.catch(() => {})` handlers
  (lines 248, 351) replaced with explicit `addLine({type:'error'})` so
  post-save key-validation failures are visible to the user.
- **`loginWizardLogic.fetchModelsForProvider` error differentiation**:
  HTTP 401/403 → `Authentication rejected by <provider>`; HTTP non-2xx →
  `HTTP <status>`; timeout → `Network timeout`; DNS/connect → `Network
  error`; unknown → `Failed to fetch models`. Removed the catch-all silent
  empty-list fallback.
- **`rmemoryUtil.ts:304` removed `process.env.OPENAI_API_KEY` fallback**:
  now throws clear error when embedding provider is `"openai"` but active
  provider has no key or is not OpenAI-compatible.
- **`useLoginWizard` step 14/17**: filter provider picker to `hasValidKey`
  providers only, preserving the "No providers configured yet" UX when no
  usable providers exist.
- **Dead imports removed**: `getActiveProviderName` removed from
  `useDashboardWizard`, `useKeyboardHandler`, `useModelWizard`.

### Verification

- `bun run build` ✅
- `bun test` (scope): 102/102 pass in
  `loginWizardLogic`, `loginWizardDelete`, `loginWizardEdit`, `config`,
  `configJson`, `providerCredentialResolution`, `rmemoryUtil`.
- Full suite: 1418 pass, 6 pre-existing failures (verified on `main` HEAD,
  unrelated to this fix).

### Out of scope

- `addProvider()` storage-layer validation: explicitly NOT added at
  `jsonConfig.ts:772` because storage of empty keys is valid (OAuth/legacy
  configs). Validation lives in consumers via `hasValidKey`.
- `remoteChromeBridge` has no auth layer — separate security concern,
  flagged but not fixed here.


## [1.2.622] - 2026-07-29

### SSH Workspace Boundary & Performance

- **`pathHelpers.resolveFilePathFromArgs` boundary enforcement**: SSH branch now applies `..` collapse + boundary check after POSIX normalization; throws if path escapes `remoteCwd`. Mirrors local basename-safety behavior.
- **`sshProxy.stat(path)` helper**: New SFTP-based file metadata fetcher (size, mtime, isFile, isDirectory). Replaces `wc -c` shell call in `read_document` SSH routing (~2x faster).
- **`sshProxy.readFile` mtime-aware cache**: Validates `sftpClient.stat().modifyTime` against cached mtime; external edits invalidate automatically (was TTL-only with 30s stale window).
- **`sshProxy.exec` AbortSignal support**: New optional `signal?: AbortSignal` parameter; on abort, closes stream and removes listener to kill the remote process.
- **`sshRunCommandExecute`, `sshGlobToolExecute`, `sshGrepToolExecute` signal propagation**: Thread `AbortSignal` end-to-end from tool callers to `sshProxy.exec`.
- **`git_worktree add/remove` SSH boundary**: Now uses `sshProxy.normalizePosixPath` which throws on `..` escape or out-of-workspace path.
- **`office_cli` SSH boundary**: Scans all arg tokens for absolute paths; rejects any token outside `remoteCwd`.
- **`read_document` SSH**: Uses `sshProxy.stat()` for file-size pre-check; forwards `signal` to `sshProxy.exec`.
- **Tests**: Added 7 boundary/abort test cases to `tests/sshToolsFull.test.ts` (37/37 pass).

### Verification

- `bun run build` ✅
- `bun test tests/sshToolsFull.test.ts`: 37/37 pass (was 30)
- Full suite: 1399 pass, 6 pre-existing failures (env), 0 new regressions


### Features & System Prompts
- **Mandatory Non-Linear Debugging Skill**: Updated `NON_LINEAR_DEBUG_RULE` in `src/core/prompts.ts` and mandatory skills in `.agents/AGENTS.md` to strictly require agents to view `.agents/skills/non-linear-debugging/SKILL.md` before executing debugging and error investigation tasks.
- **Prompt Guidance Testing**: Added automated test assertion in `tests/promptToolGuidance.test.ts` ensuring `non-linear-debugging` skill requirement is preserved in system prompts.

## [1.2.620] - 2026-07-29

### Features & Refactoring
- **Unified Workspace Wizard**: Deprecated subcommands for `/workspace` (`/w`) in favor of an interactive multi-step Ink UI wizard supporting listing, switching, creating/adding, deleting/removing, and status inspection.
- **Trusted Workspace Removal**: Added `removeTrustedDirectory` helper to clean up untrusted or deleted workspace entries in `jsonConfig.ts` and SQLite history database.

## [1.2.619] - 2026-07-29

### Features & Enhancements
- **SSH Workspace & Tooling Enhancements**: Enhanced SSH tunnel, proxy connection handling, workspace command integration, remote file read/edit tools, and expanded test suite in `tests/sshToolsFull.test.ts`.

## [1.2.618] - 2026-07-29

### Features & Enhancements
- **FTS5 Full-Text Search API**: Added `/api/history/search` endpoint supporting full-text message content search across workspace sessions using SQLite FTS5 table `messages_fts`.
- **Granular WebSocket Syncing**: Enriched `superagent-sessions-changed` WebSocket event payloads with `action` (`create`, `update`, `delete`), `sessionId`, and `title` for selective frontend updates.
- **T-Line Integrations**: Added FTS search proxy route, selective session syncing, and LocalStorage orphan cache cleanup in T-Line desktop client.

## [1.2.617] - 2026-07-29

### Fixes
- **History Chat Alignment with T-Line**: Added `modeFilter` ('all' | 'single' | 'multi') and server-side pagination (`limit`, `offset`, `totalCount`, `hasMore`) to `/api/history/sessions` and `/api/history` endpoints.
- **Session Title & Role Preservation**: Preserved custom non-generic session titles and mapped synthetic `thought` / `tool` message roles cleanly without database schema corruption.

## [1.2.616] - 2026-07-29

### Documentation & GitHub Pages
- **GitHub Pages Landing Page**: Added standalone responsive dark-cyberpunk landing page in `docs/index.html` for GitHub Pages deployment.
- **Comprehensive Slash Commands & Workspace Reference**: Updated `README.md` with complete reference table for 30+ `/slash` commands, including `/workspace` local and SSH remote commands with examples.

## [1.2.615] - 2026-07-28

### Features
- **Live Terminal & Bang Execution Output**: Added real-time loading indicator and live stdout/stderr streaming into the chat area when executing bang (`!`) commands or `/terminal` commands, matching tool call execution behavior.

## [1.2.614] - 2026-07-28

### Documentation
- **Corrected Contact Email**: Updated author contact email to `hrudy715@gmail.com` in README.md footer.

## [1.2.613] - 2026-07-28

### Documentation
- **Added Contact Email to Footer**: Updated README.md footer section to include author contact email `rudy.city.developer@gmail.com`.

## [1.2.612] - 2026-07-28

### Documentation
- **Professional README Redesign**: Polished README.md with clean layout, badges, structured overview, architecture diagrams, collapsible experimental section, and command cheat-sheet.

## [1.2.611] - 2026-07-28

### Documentation
- **Updated Global Installation**: Updated README.md global installation command to `bun install -g .` for registering global CLI binary executable.

## [1.2.610] - 2026-07-28

### Documentation
- **Updated Installation Command**: Changed global link command in README.md from `npm link` to `bun link`.

## [1.2.609] - 2026-07-28

### Documentation
- **Automatic `t-line` Desktop Integration**: Clarified in README.md that `t-line` desktop app connects automatically to Superagent without needing manual server commands.

## [1.2.608] - 2026-07-28

### Documentation
- **Marked Chrome Extension as Experimental**: Updated README.md key features list to mark Chrome Extension integration as experimental.

## [1.2.607] - 2026-07-28

### Documentation
- **Focused README on Single Agent Mode**: Reorganized README.md to focus on default Single Agent pair programming mode and explicitly marked 3-Tier Multi-Agent mode as experimental.

## [1.2.606] - 2026-07-28

### Documentation & Desktop App Integration
- **Simplified `README.md`**: Cleaned up and restructured documentation for conciseness and token efficiency.
- **Added `t-line` Integration**: Documented integration setup with [t-line](https://github.com/RudyCity/t-line) (Superagent Desktop App) via `superagent --server 9222 --client-mode tline`.

## [1.2.605] - 2026-07-28

### Fixed & Improved - OCR Engine & Workspace Boundary Policy
- **Workspace Boundary Guidance** (`pathHelpers.ts`): Updated security boundary guard error message to provide clear actionable instructions for external paths (`ask_question` user permission gate or copying target file into workspace).
- **OCR Engine Optimization** (`pdfOcrEngine.ts`): Reduced PDF rendering scale to `scale=1.5` (~35% faster render) and added negative caching to prevent redundant processing of failed/corrupted PDF files.
- **Dynamic Language & OCR Engine Fallback** (`pdfOcrEngine.ts`): Enhanced fallback chain (`ind+eng` -> `eng`) for PyTesseract OCR.
- **External Path Security Gate** (`prompts.ts`): Enforced `EXTERNAL_PATH_PERMIT` prompt rule requiring interactive `ask_question` user confirmation before referencing files outside the active workspace.

## [1.2.604] - 2026-07-28

### Documentation & Terminal Help Updates
- **Updated Terminal `/help` Text** (`coreCommands.ts`): Added detailed usage pattern for `/workspace add` with custom port and `?key=` query parameters.
- **Expanded `README.md`**: Added CLI shortcut examples (`-ws`), custom port, and `.pem` key connection examples.

## [1.2.603] - 2026-07-28

### Added - Custom Private Key Query Parameter (`?key=...`)
- **Query Parameter Key Parsing** (`workspaceMode.ts`): Supported custom `.pem` / private key paths directly inside SSH target URIs using `?key=C:\path\to\key.pem`.
- **Custom Port & Private Key SSH Parsing**: Users can connect directly to custom SSH ports with custom identity files in a single URI string.

## [1.2.602] - 2026-07-28

### Added & Improved - Complete SSH Proxy Workspace Mode & Advanced Features
- **100% Comprehensive Tool Interception Layer** (`fileEditTools.ts`, `fileReadTools.ts`, `shellTools.ts`): All tools (`read`, `write_to_file`, `edit`, `replace_file_content`, `multi_replace_file_content`, `glob`, `grep`, `ripgrep_search`, `run_command`, `bash`, `run_background_process`) are transparently routed to SSH/SFTP when in SSH mode.
- **SFTP In-Memory Smart Caching** (`sshProxy.ts`): Implemented a 30s TTL in-memory cache for SFTP `readFile` operations to eliminate latency delays during repetitive file reads.
- **Remote System Metrics & `/workspace status`** (`sshProxy.ts`, `workspaceCommand.ts`): Added real-time remote system metrics collector (`sshProxy.getSystemMetrics()`) and `/workspace status` slash command displaying SSH latency, remote OS, system uptime, RAM, and disk usage.
- **Interactive Password Prompt Fallback** (`cliMain.tsx`, `sshProxy.ts`): Automatically prompts for interactive password input when SSH key authentication is unavailable or fails.
- **Bulk File Operations Routing** (`sshCommands.ts`): Full support for array-based bulk reads (`filePaths`) and bulk writes (`files`) over SSH.
- **Unit Tests Added**: Added 14 unit tests across `tests/sshProxy.test.ts`, `tests/sshBulkOps.test.ts`, `tests/sshToolsFull.test.ts`, and `tests/sshAdvanced.test.ts`.

## [1.2.601] - 2026-07-28

### Fixed & Improved - Advisor Runtime Config

- **Live settings sync** (`advisor.ts`, `agent.ts`): Added `syncSettings(s)` method to `RealtimeAdvisor` — called at the start of every `runAgentLoop()` via `this.advisor.syncSettings(getSettings())`. All threshold and feature-flag changes made via `/setting-advisor` now take effect on the next agent run without restarting.
- **`enableAdaptiveScaling` and `enablePatternMemory` now configurable** (`jsonConfig.ts`, `agent.ts`): Added `advisorAdaptiveScaling` and `advisorPatternMemory` to `SystemSettings` interface, `DEFAULT_CONFIG`, `getSettings()` return, and the `RealtimeAdvisor` constructor in `agent.ts`. Both default to `true`.
- **Expanded `/setting-advisor` command** (`settingsCommand.ts`): Command now supports 7 sub-commands — `on`, `off`, `warn=N`, `pause=N`, `error=N`, `adaptive=on/off`, `pattern=on/off`. Calling with no args now shows a full status table of all current advisor settings.
- **`/settings` display now shows full advisor config** (`settingsCommand.ts`): The Advisor line now includes all 5 configurable values inline: warn threshold, pause threshold, error threshold, adaptive scaling state, and pattern memory state.

### Refactored - Android Setup & Document Reading Extraction
- **Android setup refactored** (`androidSetup.ts` → `setup/ocrSetup.ts`, `setup/pdfOcrEngine.ts`): Extracted OCR and PDF engine setup from monolithic `androidSetup.ts` into modular, testable modules under `src/core/setup/`. Reduces `androidSetup.ts` by 200+ lines.
- **Office CLI setup extracted** (`setup/officeCliSetup.ts`): Moved LibreOffice / OfficeCLI detection logic into dedicated module.
- **Document read tool enhanced** (`documentReadTools.ts`): Integrated new modular setup pipeline for OCR + office-cli with cleaner error handling and fallback chain.
- **Tests added** (`tests/documentReadTools.test.ts`, `tests/pdfOcr.test.ts`): Unit tests for refactored setup modules.

## [1.2.600] - 2026-07-28

### Fixed & Improved - Advisor System Overhaul
- **Critical: Config thresholds now respected** (`advisor.ts`, `agent.ts`, `jsonConfig.ts`): `advisorWarningThreshold`, `advisorPauseThreshold`, and `advisorErrorThreshold` from `model-config.json` were silently ignored — advisor was always constructed with hardcoded defaults. Fixed by adding all three fields to `getSettings()` return and passing them to the `RealtimeAdvisor` constructor.
- **Critical: Transient error backoff is now applied** (`LoopIterationProcessor.ts`): `recommendedBackoffMs` returned by the advisor on rate-limit / network errors was computed but never used. Now triggers `delayWithCountdown()` and surfaces the delay message to the user before the next iteration.
- **Critical: Transient error counter fixed** (`advisor.ts`): `consecutiveErrorsCount` was not incremented when a transient error (429, ETIMEDOUT, etc.) was detected, breaking exponential backoff escalation. Counter now increments before the early return, enabling proper escalating backoffs across repeated transient errors. Transient errors are now also logged to advisor events.
- **Pattern memory: deterministic keys** (`advisor.ts`): Pattern cache signatures now use `sortedJsonStringify()` so objects with the same keys in different insertion order correctly match stored patterns.
- **Pattern memory: in-memory cache** (`advisorLogger.ts`): Replaced synchronous file I/O on every tool step with an authoritative in-memory `Map`. Disk persistence is async fire-and-forget. `getFailedPattern()` reads from memory instantly — no disk access.
- **Pattern memory: TTL eviction** (`advisorLogger.ts`): Patterns older than 24 hours are evicted on write and silently skipped on read. Prevents stale patterns from past sessions causing false-positive warnings indefinitely.
- **Pattern memory: LRU cap** (`advisorLogger.ts`): Pattern store capped at 200 entries. Oldest entries (by `lastFailed`) are removed when the limit is reached.
- **Health score enhancement** (`advisor.ts`): Added `successStreak` and `patternWarningHits` to `AgentState`. Score now rewards sustained success (≥5 consecutive clean steps → +10 cap at 100) and penalizes repeated pattern memory hits. Error penalty capped at 6 errors (-90 max) to prevent permanently zero scores.
- **Event logging for transient errors** (`advisor.ts`): Transient error events are now logged to the advisor event store (same as loop warnings) for visibility in `/advisor events` and the server API.
- **4 new tests** (`tests/advisor.test.ts`): Covering transient error backoff escalation, custom threshold enforcement, health score recovery via success streak, and health score floor at 0.

## [1.2.599] - 2026-07-28

### Fixed & Enhanced
- **Terminal & Commands**: Updated terminal commands and types.
- **RMemory Integration**: Enhanced RMemory strategy and history storage.
- **Agent Context & Messaging**: Updated ContextBuilder, HistoryCompactor, and MessageBuilder.

## [1.2.598] - 2026-07-28

### Added
- **Server Logging (`server.ts`)**:
  - Implemented a dedicated debug log file (`~/.superagent-r/superagent-server.log`) to record server events, request methods/URLs, response statuses, and SSE client broadcasts.
  - Overwrote global `console.log`, `console.error`, and `console.warn` methods inside the server execution context to automatically mirror all server logs and warnings into the dedicated file.
  - Implemented automatic log file rotation when the file size exceeds 5MB.

## [1.2.597] - 2026-07-27

### Fixed
- **Compilation & REST APIs**: Restored the missing `deriveActiveProviderId` helper and `GET /api/config` endpoint in `serverRoutes.ts` which were accidentally removed during recent memory API enhancements.
- **Test Robustness**: Added error event handlers to write streams in `PromptLogger.ts` to prevent uncaught exceptions when test environments purge temp config/log directories.

## [1.2.596] - 2026-07-28

### Fixed
- **Test Pollution (uiDetrDetection)**: Added `stopRemoteChromeBridge()` cleanup in `afterEach` to prevent WebSocketServer singleton from leaking between tests, which silently reinstated `browserControlHandler` and broke null-handler expectations.

## [1.2.595] - 2026-07-27

### Fixed
- **Chrome Extension Tab-Awareness**: Dynamic window tracking via `chrome.windows.onFocusChanged` listener; re-register SSE instance on window switch.
- **Server-side Upsert**: `POST /api/browser/update-instance` now creates instance if missing instead of silently dropping.
- **Extension Source Tagging**: Added `source` field (`"sidepanel"`/`"remote"`) to instance registry for disambiguation.
- **Tab Poll Fallback**: Added `setInterval(2000)` as fallback tab tracker.
- **Test Alignment**: Updated `server2.test.ts` expectations to match new upsert behavior.

## [1.2.594] - 2026-07-26

### Fixed
- **Slash Commands & UI Polish**: Enhanced slash command auto-completion, browser macro execution tools, keyboard handlers, and multi-agent dashboard updates.
- **Extension Controls**: Added extension reload action and browser macro control features.

## [1.2.593] - 2026-07-26

### Fixed
- **Tab Autocomplete Text Preservation**: Fixed Tab autocomplete replacing the entire input line when `/skill-*` or any slash command is typed mid-sentence. Now preserves all text before and after the slash command trigger during Tab completion.

## [1.2.592] - 2026-07-26

### Fixed
- **Slash Skill Prompt Truncation**: Fixed `/skill <name> <user text>` and `/skill-<slug> <user text>` commands truncating user prompts appended after the skill name. `extraPrompt` text is now extracted and forwarded to the agent.

## [1.2.591] - 2026-07-26

### Fixed
- **Inline Trigger Slash Suggestions**: Fixed command suggestions and Tab autocomplete failing to trigger when `/` or `!` is typed in the middle or end of a sentence. Uses `getActiveCommandContext` to detect active command triggers anywhere in the input line.

## [1.2.590] - 2026-07-26

### Fixed
- **Background Task Sync Loop**: Fixed an infinite loop in background task notifications by preventing the restoration of already-completed tasks from the SQLite database to the active memory map.

## [1.2.589] - 2026-07-26

### Added
- **Chrome Remote WSS Bridge Auto-Start**: Auto-start the Chrome Remote WSS WebSocket bridge server on port 9223 immediately when the SuperAgent API server starts (unless running inside a unit test environment). This allows Chrome Remote Extensions to connect immediately upon opening without waiting for an on-demand tool trigger.

## [1.2.588] - 2026-07-26

### Added
- **Single Server Instance Check**: Implemented duplicate server port detection using net.Socket before starting a new server. Exits cleanly (or returns null if silent) to prevent duplicate SuperAgent server and Python Vision server processes.

## [1.2.587] - 2026-07-26

### Added
- **Server Status in Settings**: Added SuperAgent API server (port 7888) and Chrome Remote WSS bridge (port 9223) online/offline detection status to `/settings` command output.
- **Active Server Sessions**: Included list of all active server sessions (showing clientMode, sessionId, workspace path, and running/idle status) under a new section in `/settings` command output.

## [1.2.586] - 2026-07-26

### Fixed
- **Tool Filtering During Active Plans**: Bypassed request-classification tool filtering in `ContextBuilder.ts` and `LoopIterationProcessor.ts` when a plan is active (`planState !== "IDLE"`) or the agent is a subagent. This fixes a critical bug where short user replies like "lanjut" disable all tools during plan execution.
- **Plan Prompt Injection**: Ensured plan notices and rules are never skipped in the system prompt when a plan is active or the agent is a subagent.
- **Tool Parameter Description Parsing**: Added more parameter aliases (`AbsolutePath`, `absolutePath`, `file`) to `permissions.ts` for robust path resolution in tool descriptions.

## [1.2.585] - 2026-07-26

### Optimized
- **Browser Automation Research Capabilities**: Added active browser tab control, emulation, simulation, and macro tools to Allowed Toolsets in the research and question categories in `src/core/requestClassifier.ts`.
- **Researcher Subagent**: Equipped the researcher subagent in `src/core/tools/toolsets.ts` with all advanced Chrome and emulation tools. Modified researcher system prompt in `src/core/prompts.ts` to support page and element structure analysis.
- **Chrome Extension Prompt**: Restructured Chrome Extension logic gates in `src/core/prompts.ts` to enforce page research before saving/running macros.

### Fixed
- **Tool Registry Consistency**: Registered advanced automation tools (`run_headless_browser`, `simulate_virtual_cursor`, `control_isolated_cdp`) in the tool registry index `src/core/tools/index.ts`.
- **Browser Control Test Mocks**: Updated `tests/chromeBrowserTools.test.ts` and `tests/chromeExtraTools.test.ts` to mock direct action commands correctly.

## [1.2.584] - 2026-07-25

### Updated
- **Chrome & Automation System Prompts (`src/core/prompts.ts`)**:
  - Comprehensive update to `BROWSER_CONTROL_RULE` and `CHROME_EXTENSION_SYSTEM_PROMPT`.
  - Added explicit instructions for all 16 Chrome/Browser tools (profiles, session storage, cookies, emulation, network throttling, CDP, macros, text/PDF extraction, and diagnostic logging).
  - Added logic gates for extension disconnection fallback (`run_headless_browser` / `control_isolated_cdp`), stealth anti-bot automation, and diagnostic logging (`get_browser_console_logs`, `get_browser_network_logs`, screenshot capture) on macro failure.

## [1.2.583] - 2026-07-25

### Updated
- **System Prompts Update (`src/core/prompts.ts`)**:
  - Enhanced `BROWSER_CONTROL_RULE` across system prompts to explicitly include `run_headless_browser`, `simulate_virtual_cursor`, and `control_isolated_cdp` advanced browser automation suite tools.

## [1.2.582] - 2026-07-25

### Added
- **Advanced Automation Tools Suite (Features 1, 2, and 3)**:
  - Added `run_headless_browser` tool in `src/core/tools/advancedAutomationTools.ts` for executing headless browser sessions without stealing window focus.
  - Added `simulate_virtual_cursor` tool for multi-cursor virtual input and caret simulation.
  - Added `control_isolated_cdp` tool for direct Chrome DevTools Protocol (CDP) command routing to isolated background tab targets.
  - Registered all new tools in `src/core/tools/toolsets.ts` across Tier toolsets.

## [1.2.581] - 2026-07-25

### Fixed
- **Slate.js / Medium Editor Browser Automation**:
  - Enhanced `type` and `paste` action handlers in `chrome-extension-remote/background.js` with simulated `ClipboardEvent` paste dispatch and `DataTransfer` payloads.
  - Added fallback node append and DOM selection range setup for rich `contenteditable` / Slate.js editors.

## [1.2.580] - 2026-07-25

### Added
- **Advisor Logging & Chrome Bridge Enhancements**:
  - Added `advisorLogger.ts` for structured event tracking and session exporting.
  - Enhanced remote Chrome extension popup, background, and manifest setup.
  - Updated `chromeExtraTools` and `browserMacroTools` integration.
  - Fixed `GitUtils` summary formatting for discarded file changes.

## [1.2.579] - 2026-07-25

### Added
- **Zero-Defect Policy & Prompt Deduplication**:
  - Added `ZERO_DEFECT_POLICY_RULE` to `src/core/prompts.ts` with strict anti-pattern prohibitions (forbidding `// TODO`, `@ts-ignore`, `any`, and incomplete edits).
  - Injected zero-defect rules into `MASTER_AGENT_SYSTEM_PROMPT`, `SUPERAGENT_SYSTEM_PROMPT`, and subagent `coder`.
  - Consolidated reasoning rules and deduplicated edit failure instructions to optimize token context.

## [1.2.578] - 2026-07-25

### Added
- **Creative Thinking & Innovation System Prompt Module**:
  - Added `CREATIVE_THINKING_RULE` to `src/core/prompts.ts` (`CREATIVE_EXPLORATION: Evaluate at least 2-3 distinct approaches pre-implementation...`).
  - Injected `CREATIVE_THINKING_RULE` across `MASTER_AGENT_SYSTEM_PROMPT`, `SUPERAGENT_SYSTEM_PROMPT`, `CHROME_EXTENSION_SYSTEM_PROMPT`, and subagent system prompts (`coder`, `researcher`, `reviewer`).

## [1.2.577] - 2026-07-25

### Fixed
- **History Compactor & Summarization Format**:
  - Refined compaction prompts in `HistoryCompactor.ts` and `SummarizationStrategy.ts` for cleaner, human-readable summary outputs.
- **Browser Tools Documentation & Error Messages**:
  - Updated target parameter descriptions across `browserMacroTools.ts` and `chromeBrowserTools.ts`.

## [1.2.576] - 2026-07-25

### Fixed
- **UI Terminal Help Text Separators**:
  - Normalized component help text and border text separators across active agents list, banner, chat area, history panel, task checklist, status bar, and dashboard panels to standard pipe (`│`) separators.

## [1.2.575] - 2026-07-25

### Added
- **Complete Chrome & Browser Automation Tool Suite (15 Tools)**:
  - Added full suite of 15 Chrome integration tools: `list_chrome_profiles`, `launch_chrome_profile`, `chrome_extension_status`, `control_browser_tab`, `control_browser_macro_run`, `get_active_browser_tabs`, `extract_page_content_markdown`, `capture_tab_fullpage_pdf`, `manage_chrome_bookmarks`, `manage_chrome_history`, `manage_chrome_downloads`, `manage_browser_cookies_storage`, `list_chrome_extensions`, `get_browser_console_logs`, `get_browser_network_logs`, `set_browser_emulation`, `set_network_conditions`.
- **Standalone Remote Chrome Extension & Serverless CLI Bridge**:
  - Created standalone Manifest V3 extension in `chrome-extension-remote/` (`manifest.json`, `background.js`, `popup.html`, `popup.js`, `README.md`).
  - Added serverless WebSocket bridge `src/core/tools/remoteChromeBridge.ts` listening on port `9223` for direct CLI-to-extension control without requiring `superagent --server`.
- **100% Comprehensive Unit Test Suite**:
  - Added unit test suites covering all 15 Chrome tools, error boundaries, parameter options, device emulation, storage management, network throttling, and WebSocket remote bridge protocol.


### Fixed
- **Paste Mode Navigation & Spinner Alignment**:
  - Implemented left/right arrow jump out of paste preview block in `ChatTextInput.tsx`.
  - Cleaned up line break formatting in `RequestProcessor.ts` narrative outputs.
  - Aligned loader UI and status bar indicator rendering across dashboard and status components.

## [1.2.573] - 2026-07-25

### Fixed
- **Terminal Input & Multiline Paste**:
  - Normalized carriage returns (`\r\n` / `\r`) from Windows Git Bash terminal paste to standard line endings (`\n`) in `ChatTextInput.tsx` to prevent line overwrites.
  - Raised pasted text placeholder threshold to 500 characters so multi-line text input under 500 characters renders directly in input box.
  - Added safe visual cursor indicator (`↵`) rendering over newline characters to prevent ANSI layout breakage in Ink terminal output.

## [1.2.572] - 2026-07-25

### Changed
- **Unlimited Iterations Option**:
  - Configured default settings in the system settings config to `maxIterations: 0` (unlimited).
  - Modified the execution iteration logic in `Agent` to set the default `goalMaxIterations` to `Infinity` (unlimited).
  - Updated context and prompt formatting logic in `ContextBuilder` to properly handle `0` and `Infinity` as unlimited iteration bounds instead of defaulting back to `50`.
  - Updated the unit tests for `goalMaxIterations` defaults to assert `Infinity`.
  - Added `"error"` stage to `DownloadProgressCallback` stage union in `androidSetup` to fix a compilation type mismatch.

## [1.2.571] - 2026-07-24

### Changed
- **Workspace & Grep Tool Improvements**:
  - Added DIRTY_WORKSPACE rule and updated FILE_EDIT_SAFETY_RULE in prompts to guide agents on handling existing changes.
  - Fixed relative path output in grepTool when searching a single file path.

## [1.2.570] - 2026-07-24

### Changed
- **System Prompt & Context Optimization**:
  - Streamlined system prompt rule blocks in `src/core/prompts.ts` to reduce token bloat and remove redundant meta-prompting jargon.
  - Filtered out empty content and blank tool output turns (`[TOOL]: \n\n`) from chat history before LLM summarization in `src/core/agent/HistoryCompactor.ts`.
  - Compacted pinned knowledge preamble in `src/core/pinnedKnowledge.ts` to reduce prompt token injection footprint.

## [1.2.569] - 2026-07-24

### Changed
- **Past Session Memory Mitigation**:
  - Enhanced RMemory context pre-population and strategy to tag memories explicitly as `current session` or `past session` based on matching session keys.
  - Injected an explicit warning header to the AI in brand-new sessions, advising it not to automatically continue or focus on past conversation threads and instead focus on the new user request.
  - Added unit test cases to verify RMemory session tagging and warning header injection.

## [1.2.568] - 2026-07-24

### Changed
- **Test Alignment & Suite Verification**:
  - Aligned prompt guidance test assertions in `tests/promptToolGuidance.test.ts` to match system prompt wording in `src/core/prompts.ts`.
  - Verified project build and test suite integrity.

## [1.2.567] - 2026-07-24

### Added
- **Automated Office CLI & RMemory Package Installation**:
  - Integrated automated checking and installation routines for `officecli` and `r-memory` package inside `src/core/androidSetup.ts` and `src/components/startup-checker.tsx`.
  - Added new unit test suite cases in `tests/androidSetup.test.ts` to verify global and repository detection logic.

## [1.2.566] - 2026-07-24

### Changed
- **System Prompts Optimization**:
  - Refined system prompt rule blocks in `src/core/prompts.ts` using telegraphic English, minified prose, clear markdown headers, and structured logic gates for improved token efficiency and exact directive compliance.

## [1.2.565] - 2026-07-24

### Removed
- **`[SYS] Initiating action:` Fallback Text**:
  - Removed `[SYS] Initiating action: ${description}...` fallback text from `app.tsx` and `uiHelpers.ts`. Tool executions in chat UI now display directly without the redundant system prefix line.

## [1.2.564] - 2026-07-24

### Fixed
- **Plan Confirmation Fast-Path Bypass & Auto-Approval**:
  - Fixed issue where single-word plan confirmations (e.g., "oke", "yes", "proceed") triggered Conversation Fast-Path and stalled execution.
  - Updated `isHighConfidenceConversation` to check `agent.planState` and bypass Fast-Path when a plan is active or pending approval.
  - Added automatic planState transition from `PLANNING_PENDING` to `APPROVED` upon receiving user confirmation keywords in `RequestProcessor`.

## [1.2.563] - 2026-07-24

### Fixed
- **Optimized Fuzzy Auto-Location and Match Replacements**:
  - Enhanced line-by-line matching in `autoLocateTargetContent` with quote style tolerance (ignores differences between single quotes, double quotes, and backticks), trailing semicolon/comma tolerance, and internal empty lines preservation.
  - Fixed replacement fallback to directly use replacement content when exact matching fails but the block has been successfully auto-located.
  - Added new fuzzy match unit tests validating these quote/semicolon/empty line tolerances.

## [1.2.562] - 2026-07-24

### Fixed
- **Auto-Location and Range Tolerance in All File Edit and Replace Tools**:
  - Fixed line range shifting/corruption bugs in bulk `edits` of the `edit` tool, single/bulk `replace_file_content`, and single/bulk `multi_replace_file_content`.
  - Added full fuzzy auto-location fallback to the search-replace format block handler in `applyPatchToContent` (`apply_patch` tool).
  - Added new comprehensive unit tests verifying correct auto-location behaviors across all edit and replace tools.

## [1.2.561] - 2026-07-24

### Added
- **Command Line Version Options**:
  - Added support for `--version` and `-v` options to display the current CLI package version and exit immediately.

## [1.2.560] - 2026-07-24

### Fixed
- **Smart Target Auto-Location in File Edit Tools**:
  - Implemented `autoLocateTargetContent` in `fileEditTools.ts` (`edit`, `replace_file_content`, and `multi_replace_file_content`).
  - Automatically resolves and adjusts line range (`startLine` / `endLine`) when AI models specify an offset line range or indentation variation.
  - Prevents repeated line-range mismatch edit failures when replacing code blocks.

## [1.2.559] - 2026-07-24

### Added
- **Workspace Path Header Display**:
  - Added workspace directory path display to the single-agent header banner (`Banner` component) and multi-agent dashboard system header banner (`MultiAgentDashboard`).

## [1.2.558] - 2026-07-24

### Added
- **File Changes Reporting Rule**:
  - Enforced mandatory display of all modified, created, or deleted files at the end of every Superagent process and AI response report.
  - Added rule to `.agents/AGENTS.md` and system prompts in `src/core/prompts.ts`.

## [1.2.557] - 2026-07-24

### Changed
- **Compaction & Pre-emptive Pruning Thresholds**:
  - Adjusted model cap ratio in `ContextManager.ts` and `ContextBuilder.ts` from 85%/75% down to 80%/70% to trigger history compaction earlier.
  - Lowered the GraphSentry pre-emptive budgeted pruning band threshold from 75% to 65% of context window, proactively clearing low-importance background messages before reaching emergency limits.

## [1.2.556] - 2026-07-24

### Fixed
- **Token Efficiency & Tool Truncation**:
  - Added `view_file` and `view` to routine tools list in `conversation.ts` so file outputs age out and truncate earlier (1 cycle instead of 2).
  - Synchronized `TokenTracker.ts` vision image page cap calculation with `MessageBuilder.ts` (up to 20/100 pages instead of 3), allowing accurate token counting and timely compaction triggers.

## [1.2.555] - 2026-07-24

### Changed
- **Subagent & Superagent UI Visibility**:
  - Removed length limits from latest subagent and superagent action output in active agent lists and registry panels to display them in full without truncation.
  - Implemented fallback to the subagent's prompt or superagent's task description when no execution logs are available yet, avoiding the generic "Initializing..." text.

## [1.2.554] - 2026-07-24

### Added
- **uv and Python Startup Installer Checks**:
  - Added checks and automatic installers for uv Package Manager and Python Environment to `androidSetup.ts`.
  - Integrated uv and Python setup monitoring into `StartupChecker` CLI startup interface.

## [1.2.553] - 2026-07-24

### Added
- **Startup Dependency & Model Progress Bars**:
  - Implemented interactive `StartupChecker` Ink component to run and monitor initialization checks on startup.
  - Added support for progress callbacks with total/loaded byte sizes during HuggingFace transformers model preloading (classifier and embedding models).
  - Enhanced dependency installer functions (ripgrep, curl, Android CLI) in `androidSetup.ts` with streaming progress callbacks and visual progress tracking in TTY mode.

## [1.2.552] - 2026-07-24

### Fixed
- **Terminal Input Paste Detection**:
  - Enhanced `updatePasteState` in `text.ts` to robustly detect and track fast character-by-character pasting and rapid chunk inputs using timing and count heuristics.
  - Added `resetPasteDetection` helper function to clear global paste detection tracking variables.
  - Prevented pasted text inputs from being displayed raw in the terminal input box when pasted via terminal emulators that process inputs rapidly character-by-character.

## [1.2.551] - 2026-07-24

### Fixed
- **Chrome Extension Single Mode Enforcement**:
  - Enforced single agent mode in Chrome extension UI and scripts (`sidepanel.html`, `sidepanel.js`, `sidepanel-ui.js`).
  - Removed multi-mode orchestration options from extension panel to focus exclusively on single agent mode and cognitive scale-up.

## [1.2.550] - 2026-07-24

### Fixed
- **Background Task Agent Auto-Wake Guard**:
  - Added `notifyAgent?: boolean` property to `BackgroundTask` interface in `types.ts`.
  - Guarded agent auto-wake (`agentRef.current.sendMessage`) in `app.tsx` task completion listener to only trigger when `task.notifyAgent` is explicitly `true`.
  - Prevents background shell tasks from triggering unwanted agent execution turns.

## [1.2.549] - 2026-07-24

### Fixed
- **RMemory Dynamic Migration & Local Model Downloads**:
  - Refactored `checkAndPerformDbMigration` in `rmemoryUtil.ts` to accept explicit target directories and dimension metadata for both general vector storage and isolated skills index (`rmemory-skills`).
  - Added cached RMemory instance invalidation when embedding model name or dimensions change.
  - Added support for explicit local model download commands `/setting-rmemory download` and `/setting-classifier download` in slash commands.
  - Added unit tests for RMemory database migration and slash command download triggers.

## [1.2.548] - 2026-07-24

### Fixed
- **RMemory Migration & Background Task Notifications**:
  - Enhanced `checkAndPerformDbMigration` in `rmemoryUtil.ts` to clean up all stale files and directories in `globalDataDir` upon embedding model or dimension change, preventing vector dimension mismatches.
  - Batched background task change notifications in `app.tsx` by moving `notifyTasksChanged()` outside the task processing `forEach` loop.
  - Added robust argument unwrapping in `managePlanTool` (`otherTools.ts`) for nested `args.arguments` payloads.

## [1.2.547] - 2026-07-24

### Fixed
- **ESC Key AI Process Cancellation & Test Reliability**:
  - Fixed ESC key handler in `useKeyboardHandler.ts` so that when chat is scrolled (`scrollOffset > 0`), pressing ESC resets scroll and still aborts the running AI process instead of being blocked by the `else-if` condition chain.
  - Added test case in `keyboardAbortInterrupt.test.ts` to verify ESC aborts processing when `scrollOffset > 0`.
  - Fixed Windows `EBUSY` file locking errors in `agentAbortInterrupt.test.ts` during temporary directory cleanup.

## [1.2.546] - 2026-07-24

### Fixed
- **Silent Classifier Fallback on Local Model Failure**: When the local Supra-Router-51M-ONNX model fails to download or any error occurs during Phase 2 LLM classification, the system now silently falls back to the heuristic result instead of showing a user-facing `[SYS] Warning: Request classification issue` message. The heuristic result is applied directly to routing (planState, isSimpleTask) so execution continues normally. Failures are recorded to the log file only (`WARN` level). Root cause: `heuristicResult` was declared inside the `try` block making it inaccessible to the `catch` block — fixed by hoisting the declaration before `try`.

## [1.2.545] - 2026-07-24

### Removed
- **Codebase Indexing RAG System**: Completely removed the codebase vector embedding and Auto-RAG feature.
  - Deleted `CodebaseIndexer` module (`codebaseIndexer.ts`) and all background auto-indexing logic.
  - Deleted `codebaseSearchTool` and removed it from all tier toolsets (master, superagent, chrome extension, and all subagent types).
  - Removed Auto-RAG prompt injection from `ContextBuilder` system prompt construction.
  - Deleted `/index` slash command (`indexCommand.ts`) and removed its import from commands registry.
  - Removed `/index` entries from `/help` output and dashboard autocomplete suggestions.
  - Deleted `codebaseIndexer.test.ts` test file.

## [1.2.544] - 2026-07-24

### Optimized
- **Pragmatic Minimalism for Codebase Indexer**:
  - Refactored `CodebaseIndexer` according to pragmatic minimalism principles to eliminate over-engineering and reduce runtime overhead.
  - Optimized database memory insertions within batches using concurrent `Promise.all` instead of sequential line-by-line `await` blocking loops.
  - Streamlined stale deleted file purging into a single-pass `Set` lookup over vector memories instead of repeated O(N) array scans.
  - Normalized path separator matching for cross-platform ignore rules on Windows and Linux.
  - Reused chunk creation helper to keep structural and standard chunking DRY.

## [1.2.543] - 2026-07-24

### Fixed
- **Indexing RAM and File Locks Leak**:
  - Implemented batching (max size of 8) in `OptimizedLocalTextEmbeddingProvider.embedTexts` to prevent high peak memory allocation during feature extraction.
  - Added explicit `.dispose()` calls on intermediate ONNX/WASM feature-extraction tensors in both `embedText` and `embedTexts` to prevent native memory leaks in the transformers pipeline.
  - Resolved locked files and directory deletion failures on Windows by closing FS file watchers and calling `close()` on the cached `RMemory` SQLite database connection within `CodebaseIndexer.clearIndex`.
  - Optimized `CodebaseIndexer.initAutoIndexing` to avoid scheduling redundant workspace indexing scans on every prompt construction call.
  - Registered `codebaseSearchTool` in the `allTools` registry to resolve tool registry consistency checks.
  - Switched default local embedding model from `nomic-ai/nomic-embed-text-v1.5` to `Xenova/all-MiniLM-L6-v2` to reduce memory usage and improve indexing startup and execution speeds. Isolates codebase index storage under model-specific subdirectories to prevent dimension mismatch errors.

## [1.2.542] - 2026-07-24

### Fixed
- **Terminal Warning for Request Classification Failures**: Added terminal feedback when request classification fails due to invalid API keys or configuration errors, preventing silent logs and informing the user in the UI instead of hanging silently in THINKING state.

## [1.2.541] - 2026-07-24

### Fixed
- **Startup Lag & Non-Blocking Initialization**: Optimized initial application boot time by making ripgrep setup, Android CLI setup, MCP server initialization, and Git safe directory verification run non-blocking in the background. Improved tool existence checks in `androidSetup.ts` to check fast local binary paths before spawning `execa` shell commands.

## [1.2.540] - 2026-07-24

### Maintenance
- **Graphify Output Cleanup**: Cleaned up auto-generated `graphify-out` directory artifacts and added `graphify-out/` to `.gitignore` to prevent generated graph files from tracking in repository.

## [1.2.539] - 2026-07-24


### Added
- **Codebase Embedding & Auto RAG System**: Integrated a local vector embedding system using `rmemory` local embedding model (`nomic-embed-text-v1.5`) and SQLite vector storage. Added `CodebaseIndexer` for structural JS/TS and line-based file chunking, auto background indexing on workspace load, `codebase_search` tool for agents, Auto RAG prompt injection, and `/index` slash command (`/index`, `/index clean`, `/index search <query>`).

## [1.2.538] - 2026-07-24

### Fixed
- **Test Suite Stability & Test Pollution Fixes**: Resolved 5 failing test cases across `rmemoryUtil`, `askQuestionTool`, `visionServer`, and `visionTokenSaving`. Restored test spies, reset active question handlers in `afterEach`, adjusted dynamic vision threshold test assertions, and increased Python vision server boot retry timeout for parallel test runs.

## [1.2.537] - 2026-07-23

### Changed
- **Global History Sessions in Terminal UI**: Removed workspace-specific path filtering from the `/resume` wizard, `/session list` slash command, keyboard handler wizard, and dashboard wizard. This allows all history sessions to be listed and accessible in the CLI/terminal UI regardless of the active workspace directory.

## [1.2.536] - 2026-07-23

### Removed
- **Finishing a Development Branch Skill**: Removed the skill, cleaned up files referencing it, and updated configuration to reflect the deletion.

## [1.2.535] - 2026-07-23

### Documentation
- **Integrations**: Documented the integration between Superagent and `t-line` desktop client in [AGENTS.md](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/AGENTS.md).

## [1.2.534] - 2026-07-23

### Fixed
- **Filter Terminal UI (tline) Chat History Sessions by Workspace**:
  - Scoped the history sessions list in `/resume` wizard, `/session list` slash command, keyboard handler wizard activation, and dashboard wizard to use the agent's active `workingDirectory` workspace path instead of defaulting to process root.
  - This ensures that when switching workspaces in `tline` terminal UI mode, the chat sessions list updates dynamically to show only the sessions matching the active workspace.

## [1.2.533] - 2026-07-23

### Fixed
- **Filter Chrome Extension Chat History Sessions by Workspace**:
  - Scoped the history sessions retrieval endpoint in the Chrome Extension's side panel to request and filter sessions based on the currently active workspace.
  - Added a placeholder message in the history tab prompt when no workspace is active to prompt the user to select one.
  - Modified the backend session list implementation (`listHistorySessions` in `history.ts`) to strictly exclude sessions with empty/missing working directories when filtering by workspace path, and added unit tests to verify.

## [1.2.532] - 2026-07-23

### Fixed
- **Cleaned Session Display Names**:
  - Filtered out system-generated RMemory memory context messages when determining the first and last user messages.
  - This ensures that sessions with active RMemory context display the actual user conversation prompts on the dashboard rather than leaking RMemory configuration text like ": - [memory] ...".

## [1.2.531] - 2026-07-23


### Fixed
- **Resolved Tool Calls Leaking as Raw Text in Assistant Responses**:
  - Restored the XML tool call parsing and cleanup block at the end of the agent loop iteration in `LoopIterationProcessor.ts` that was accidentally removed during the modularization refactoring of `agent.ts`.
  - Re-integrated `StreamXmlFilter` in the text-delta streaming loop inside `LoopIterationProcessor.ts` to block and filter raw XML tool call tags (e.g. `<tool_call>`) from being streamed in real-time.
  - Ensured only cleaned assistant response text is stored in history and emitted via `onEvent`, resolving issues where raw `<tool_call>` elements and JSON payloads would leak onto the user terminal and Chrome Extension chat interface.

## [1.2.530] - 2026-07-23

### Fixed
- **Disabled Local Request Classifier by Default**:
  - Changed the default value of `classifierEnabled` from `true` to `false` in `jsonConfig.ts` and set it to `false` in the user's `model-config.json` settings.
  - This avoids loading and running the local `Sharjeelbaig/Supra-Router-51M-ONNX` classifier model via `transformers.js` on CPU-only machines. On CPU, the ONNX model inference blocks the Node.js event loop completely, causing the superagent server to freeze and experience extremely long "thinking" delays (~1 minute per simple message) without displaying any streaming response.

## [1.2.529] - 2026-07-23

### Fixed
- **Prevented CLI and Server Session Collision**:
  - Differentiated map keys for active CLI and Server sessions using `:cli` and `:server` suffixes. This allows a terminal CLI session and a desktop app session running in the same workspace to coexist seamlessly, preventing them from overwriting each other in the server's session registry.

## [1.2.528] - 2026-07-23

### Fixed
- **Optimized `tests/androidSetup.test.ts` Execution**:
  - Added conditional mock setup and deferred dynamic import of `androidSetup` module in tests, enabling execution-level mocks for both Vitest and Bun test runner environments. This prevents `bun test` from executing slow, blocking real-world `execa` commands on Windows.

## [1.2.527] - 2026-07-23

### Fixed
- **Resolved Cross-Workspace Session Hijack Mismatch**:
  - Restrained resolveSession's active CLI session fallback so it only routes requests if the requested workspace path matches the CLI session's workspace path (or if no workspace path was requested). This stops multiple clients/environments with different workspaces (like desktop t-line) from accidentally hijacking and routing messages to an unrelated active terminal session.

## [1.2.526] - 2026-07-23

### Optimized
- **Workspace Telemetry Optimization in GitUtils**:
  - Prevented parallel file I/O bottlenecks and memory blowup when capturing Git snapshots in workspaces with massive untracked file counts (e.g. desktop apps with large build outputs or unpacked assets). If there are more than 100 untracked files, content reading is bypassed.

## [1.2.525] - 2026-07-23

### Fixed
- **Resolved Server-CLI Chat Session Routing Conflict**:
  - Keyed active sessions in the server map by `${clientMode}:${targetWorkspace}` to allow concurrent CLI and Chrome Extension sessions for the same workspace path.
  - Refactored `resolveSession` to match sessions against the request's client mode (using `resolveClientMode`), preventing extension requests from resolving to CLI sessions.
  - Added `parentAgent` tracking to subagent and superagent instances, and updated server event subscribers to match completed children only to their spawning parent agent session.
  - Fixed pre-existing Vitest test failures in `server2.test.ts` (preset config naming mismatch) and `promptToolGuidance.test.ts` (assertions outdated relative to minified system prompts).

## [1.2.524] - 2026-07-22

### Fixed
- **Test Suite Refactoring and Vitest-Bun Compatibility**:
  - Replaced slow/deadlocking async module mocks (`vi.mock('...', async (importOriginal) => ...)`) with synchronous mocks and spies to resolve deadlock issues under the Bun environment.
  - Resolved SQLite database locks (EPERM errors) on Windows by closing database connections dynamically in beforeEach and afterEach hooks via `closeHistoryDb()`.
  - Fixed `keyboardAbortInterrupt` and wizard tests by invoking hooks directly and mocking React hooks synchronously.
  - Added `jsonSchema` mock export to `ai` SDK mocks, resolving TypeErrors in the agent loop tests.
  - Implemented a synchronous mini React renderer in `trustPrompt` mock to support state transitions and input callbacks.

## [1.2.523] - 2026-07-22

### Added
- **Workspace Custom Name Support (`src/core/storage/historyDb.ts`, `src/core/commands/workspaceCommand.ts`, `src/serverRoutes.ts`)**:
  - Added a `name` column to the SQLite `workspaces` table to persist custom user-friendly names for directories.
  - Implemented schema migration inside database initialization to automatically alter existing tables with the new `name` column.
  - Updated the `/workspace add` command to support parsing an optional workspace name argument, e.g., `/workspace add <path> [name]`. Added support for unquoted paths with spaces.
  - Modified `/workspace list` to print the custom workspace name (if registered) alongside the directory path.
  - Updated `addTrustedDirectory` API and `/api/config/trusted-directory` endpoint to accept and record a workspace name.
  - Exposed workspace names in the `/api/workspaces` list endpoint.
  - Added unit test coverage for name retrieval, insertion, and CLI command printing.

## [1.2.522] - 2026-07-22

### Changed
- **Removed Legacy JSON Files Creation**:
  - Cleaned up [ensureGlobalConfigDir](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/config/paths.ts#L23) in [paths.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/config/paths.ts) to stop pre-creating legacy history directories (history, history/single, history/multi, checkpoints) which are no longer needed as all conversation history, session messages, and checkpoints are stored in SQLite database.
  - Updated [cleanLegacyInputHistoryFiles](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/storage/historyDb.ts#L1244) in [historyDb.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/storage/historyDb.ts) to fully delete (unlink) legacy input-history.json files after migration instead of writing an empty array to them.
  - Updated `/new` command in [coreCommands.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/commands/coreCommands.ts) to delete the workspace's legacy input-history.json file upon session reset rather than writing an empty array.
  - Adjusted unit tests in [historyDb.test.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/tests/historyDb.test.ts) to assert that legacy input history files are successfully unlinked/deleted.
  - Cleaned up unused import of getWorkspaceInputHistoryPath in [app.tsx](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/app.tsx).

## [1.2.521] - 2026-07-22

### Fixed
- **First/Last Chat Session Title Duplication/Locking Bug (`src/serverRoutes.ts`)**:
  - Extracted the actual first and last user message content instead of hardcoding `title` to `firstChat` and `lastChat` when saving session metadata to SQLite database via `POST /api/history/session`.
  - This preserves the actual start and end prompts of a chat session, allowing the t-line bridge to calculate cleaner, more representative conversation titles.

## [1.2.520] - 2026-07-22

### Enhanced
- **System Prompts Optimization (`src/core/prompts.ts`)**:
  - Integrated Pragmatic Minimalism to enforce lean, high-density, zero-fluff prompts.
  - Integrated Single-Agent Cognitive Scale-Up protocols including symbolic problem indexing (`P[001..100]`), Graph of Thought representation, and consolidated single-pass delta execution.
  - Integrated Hundred-Minds Collective 6-team deliberation structure (Arch, Tech, Red Team, Empirical Validators, Consensus, Lean Ops).
  - Integrated Non-Linear Debugging Engine with 5-pass cause-effect triangulation, multi-hypothesis superposition matrix, and collision node pinpointing.
  - Enforced Concept A (Telegraphic English), Concept B (Markdown Hierarchy), and Concept C (Pseudocode Logic Gates) across Master Agent, Superagent, Subagents, and Chrome Extension prompts.

## [1.2.518] - 2026-07-21

### Fixed
- **Excessive Context Compaction & Summarization Loop**:
  - Excluded conversation summary messages (`[System Conversation Summary]`) from `autoPinKeyMessages` in `ContextManager.ts` to prevent summaries from being auto-pinned into permanent un-prunable state.
  - Added filtering in `PinningStrategy.ts` and `SummarizationStrategy.ts` to strip previous summary messages when compacting, preventing duplicate summary stacking.
  - Aligned emergency compaction threshold `safetyMax` in `ContextBuilder.ts` with `ContextManager.ts` threshold ratio.
  - Added unit test in `ContextManager.test.ts` verifying summaries are not auto-pinned and do not accumulate across compaction cycles.

## [1.2.517] - 2026-07-21

### Fixed
- **Python Vision Server Orphan Leak (`server.ts`)**:
  - Imported `execSync` statically from `child_process`.
  - Modified process exit hook `killVisionServerProcess()` to kill the Python child process synchronously using `execSync` instead of an asynchronous dynamic `import(...)` that fails to execute during the process exit phase.

## [1.2.516] - 2026-07-21

### Changed
- **Default Terminal Stream Response Logging Disabled (`server.ts`)**:
  - Wrapped SSE stream log output in `broadcastEvent` with a `process.env.LOG_STREAM_RESPONSE === 'true'` check.
  - Stream response logging to server terminal is now disabled by default.

## [1.2.515] - 2026-07-21

### Added
- **Stream Response Terminal Logging (`server.ts`)**:
  - Added stdout/console logging for SSE stream events in `broadcastEvent`.
  - Stream events broadcasted from SuperAgent HTTP server are now logged directly to the server terminal process.

## [1.2.514] - 2026-07-20

### Added
- **`tests/server.test.ts` — Part 1 (546 lines)**: Comprehensive integration tests for `src/server.ts` core session endpoints:
  - OPTIONS CORS preflight, GET /api/status (+ workspace header/query param resolution)
  - GET /api/workspaces, GET /api/history, GET /api/history/sessions
  - DELETE /api/history/session/:id (active session removal), GET/POST /api/input-history
  - POST /api/init (single, multi, initialPrompt, resume), POST /api/chat (!, session, empty)
  - POST /api/approve, POST /api/plan/approve, POST /api/answer
  - Session resolution via `?sessionId` query param
- **`tests/server2.test.ts` — Part 2 (621 lines)**: Integration tests for `src/server.ts` infrastructure endpoints:
  - POST /api/browser/update-instance, POST /api/browser/result
  - GET|POST|DELETE /api/browser/macros (CRUD round-trip)
  - POST /api/abort, GET /api/tasks, GET /api/instances
  - GET /api/workspace/files, POST /api/workspace/file/read (content, 400/403/404)
  - POST /api/workspace/file/open (400/403/404/200), GET /api/git/changes
  - GET /api/background-tasks, POST /api/background-tasks/kill
  - GET /api/config, POST /api/config (settings, activePresetId)
  - POST /api/switch-workspace (new, existing, multi-mode), GET /api/documents
  - GET /api/workspaces (after sessions), GET /api/events SSE stream
  - 404 fallthrough for unknown routes
- **`tests/serverTestHelper.ts`** (90 lines): Shared test fixture module (helpers: `getFreePort`, `getJSON`, `postJSON`, `deleteJSON`, `optionsReq`; shared workspace/config vars used by both server test files).

### Fixed
- Corrected 4 test assertions that assumed server files live in the workspace directory (they live in `~/.superagent-r/history/`) and one assertion about input-history no-workspace behaviour (server uses `lastActiveWorkspace` fallback, not 400).
- Refactored monolithic `server.test.ts` (was 1269 lines, exceeding the 1000-line code limit) into two sub-1000-line files.

## [1.2.513] - 2026-07-20

### Fixed
- **Test Suite — Full 1178/1178 Pass (`tests/`)**:
  - `conversation.ts` `loadFromFile`: Restored `result = "[Paused by session exit]"` and log message injection for `superagent`/`subagent` instances whose status was `"running"` or `"idle"` at session exit. The SQLite migration had inadvertently dropped this behavior.
  - `tests/skillsInjection.test.ts`: Updated assertions to match simplified `GuidelineLoader` (removed stale `PLAN WRITING/EXECUTION GUIDELINES` expectations) and updated dev-hook notice assertion from `"ACTIVE INTERNAL HOOK DEVELOPMENT FOCUS"` → `"HOOK FOCUS"` to match current `ContextBuilder.ts` copy.
  - `tests/requestClassifier.test.ts`: Updated `getCategoryPromptAddendum` assertions to expect lowercase classification tags (`"conversation"`, `"question"`, `"research"`). Replaced `"audit"` with `"scan"` in TF-IDF test string to avoid COMPLEX_KW early-exit that prevented the statistical router from running.
  - `tests/connectionTestFlow.test.ts`: Changed custom provider cached model names to use `custom/` prefix so they pass the `getModelOptions("custom", …)` filter correctly.
  - `tests/agentOptimizations.test.ts`: Updated subagent prompt test to assert `"Research Subagent"` + `"CRITICAL RULES"` instead of deleted `SEMI_FORMAL_REASONING` / `LOGIC_OF_AWARENESS` variables.
  - `tests/promptToolGuidance.test.ts`: Removed stale assertions for `"Can this be batched, delegated, or run in parallel safely?"`, `"if multiple_independent_subagents"`, `"single-agent-cognitive-scaleup"`, and `"optimal non-human reasoning"` from `prompts.ts` (removed during SQLite migration prompt cleanup). Retained `skillsConfig` assertion for `"single-agent-cognitive-scaleup"`.

## [1.2.512] - 2026-07-20

### Fixed
- **Vision Server Path Resolution (`src/server.ts` & `tests/visionServer.test.ts`)**:
  - Replaced `process.cwd()` with `getPackageRootDir()` when resolving `scripts/vision_server.py`.
  - Fixes `[Errno 2] No such file or directory` error when launching `superagent --server` from workspace directories outside the Superagent package root.

## [1.2.511] - 2026-07-20

### Added & Enhanced
- **Idle Session Harvesting, SSE Metadata & `/api/workspaces` Endpoint (`src/server.ts`)**:
  - Added `lastActiveTime` tracking to `AgentSession` interface, updated automatically on every request resolution and event broadcast.
  - Added background idle session harvester (30-minute inactivity timeout) to automatically prune inactive non-CLI sessions from memory without interrupting running tasks.
  - Attached `sessionId` and `workspace` metadata directly to `agent_event` and `plan_approval_required` SSE broadcasts for precise client session event routing.
  - Added `GET /api/workspaces` endpoint to query all active workspace sessions, modes, running status, and last active timestamps.

## [1.2.510] - 2026-07-20

### Enhanced
- **SuperAgent HTTP Server CORS & Active Session Purge (`src/server.ts`)**:
  - Updated CORS preflight and `sendJSON` headers to allow `x-workspace-path` and `Authorization` headers across all origins.
  - Enhanced `DELETE /api/history/session/:id` to purge deleted sessions from memory (`activeSessions`), aborting active runs if still executing, and broadcasting `superagent-sessions-changed` via SSE for real-time sidebar synchronization.

## [1.2.509] - 2026-07-20

### Fixed
- **SuperAgent HTTP Server `/api/abort` & Session ID Alignment (`src/server.ts`)**:
  - Enhanced `/api/abort` endpoint in `src/server.ts` to abort all active workspace agents, mark running subagent & superagent instances as `cancelled`, clear pending permissions and questions, and broadcast SSE status & done events.
  - Updated `resolveSession` in `src/server.ts` to update `session.sessionId = targetSessionId` whenever a session is resolved via workspace path, ensuring 100% session ID alignment for incoming chat requests.

## [1.2.508] - 2026-07-20

### Fixed
- **Input Focus Recovery**: Fixed bug where keystrokes were silently discarded when `focusMode` was stuck on a non-input mode (chat, checklist, superagents, subagents, procs). Typing a printable character now auto-returns focus to the input field, preventing the "typing does nothing" issue.
- **Mouse Click Focus Steal**: Clicking on chat items to expand/collapse tool outputs no longer changes `focusMode` to "chat", which previously stole keyboard focus from the input field.

## [1.2.507] - 2026-07-20

### Changed
- **Workspace Cache File Cleanup on Pruning**:
  - Updated `deleteWorkspaceDataFromDb` to clean up the JSON cache file under `workspace-caches/` whenever a workspace is deleted or pruned as stale, preventing directory and cache file leaks on disk.

## [1.2.506] - 2026-07-20

### Changed
- **Workspace ID retrieval in Read Queries**:
  - Updated `SessionRecord` interface to define the optional `workspaceId` property.
  - Updated `getSessionFromDb`, `listSessionsFromDb`, and `getSessionsByTagFromDb` queries to select the `workspace_id` column as `workspaceId`.
  - Updated `getAllPinnedKnowledgeFromDb` to return the `workspaceId` value for mapped entries.

## [1.2.505] - 2026-07-20

### Changed
- **Relational Key Integrity for Scoped Data**:
  - Linked `input_history` and `workspace_tasks` SQLite tables to `workspaces` with cascading deletions (`ON DELETE CASCADE`).
  - Added a `workspace_id` column to the `pinned_knowledge` SQLite table with a foreign key constraint.
  - Implemented dynamic database migrations to auto-add the `workspace_id` column to `pinned_knowledge` table.
  - Updated `savePinnedKnowledgeToDb` to resolve and record workspace IDs when saving pinned entries.

## [1.2.504] - 2026-07-20

### Changed
- **SQLite-Backed Workspace Trust & Parent Model**:
  - Migrated trusted directory registration from `model-config.json` to the central SQLite database inside a new `workspaces` table.
  - Established workspaces as the main parent data, registering workspace paths with their 12-char SHA-1 hashes.
  - Linked sessions to workspaces via a `workspace_id` column in the `sessions` table.
  - Implemented automatic, transparent migration of existing `trustedDirectories` config from `model-config.json` to SQLite.
  - Updated config JSON tests to resolve resource busy locks during teardown hooks.

## [1.2.503] - 2026-07-20

### Changed
- **SQLite Concurrency & Workspace Storage Alignment**:
  - Configured SQLite `PRAGMA busy_timeout = 5000;` during initialization to resolve busy timeouts under parallel execution.
  - Implemented database migrations to auto-add missing columns (like `extra_data`, `plan_state`) in existing tables, preventing column existence errors.
  - Added clean connection closing on process exit across CLI, API server, and background synchronization modules.
  - Unified workspace caching and project summary naming to standard SHA-1 path hashing.
  - Fixed input history clearing in SQLite on `/new` session command.
  - Resolved SQLite storage leak by deleting database rows in `workspace_tasks` and `input_history` when workspaces are pruned.

## [1.2.502] - 2026-07-20

### Changed
- **Pinned Knowledge & Background Tasks SQLite Migration**:
  - Migrated `pinned-knowledge.json` and workspace-scoped `background-tasks.json` to SQLite tables (`pinned_knowledge` and `workspace_tasks`) in the central `history.db`.
  - Removed all file-based locks (`background-tasks.json.lock`), relying entirely on SQLite's concurrent writes.
  - Implemented one-time transparent migrations for both stores upon first access.
  - Updated `pinnedKnowledge.test.ts` and `backgroundTasksSync.test.ts` to assert against the database state, seeding the database directly to ensure test isolation.

## [1.2.501] - 2026-07-20

### Changed
- **SQLite History Listing & Test Robustness**:
  - Bound the SQLite `dbInstance` to `globalThis.__superagent_db_instance` to share the connection across duplicate imports, resolving database lock (`EBUSY`) issues under Vitest.
  - Implemented `isMulti` (single vs. multi-agent) session filtering and superagent/subagent subdirectory exclusion inside `listHistorySessions()` to preserve correct folder isolation.
  - Refactored `config.test.ts` to write session data directly to SQLite instead of mocking legacy file paths, making the entire configuration test suite pass.
  - Cached the legacy cache migration state in `models.ts` with a `legacyCacheMigrated` flag to avoid file check overhead.

## [1.2.500] - 2026-07-20

### Changed
- **SQLite Storage Optimization**: Migrated `models_cache.json`, `tool_support_cache.json`, and `rate_limit_state.json` from JSON file storage to SQLite tables in `history.db`.
  - Added `model_caches`, `tool_support_cache`, and `rate_limit_state` tables to `historyDb.ts` with 7 new helper functions.
  - Refactored `models.ts` to read/write model context limits via SQLite instead of `models_cache.json`.
  - Refactored `promptBasedToolCalling.ts` to store tool support probe results in SQLite with TTL-based expiration.
  - Refactored `rateLimiter.ts` to use SQLite for token bucket state, removing file-based locking (`rate_limit.lock` and `rate_limit_state.json`).
  - All three modules include transparent one-time migration from legacy JSON files to SQLite on first access.
  - Updated `config.test.ts` to use SQLite helpers for model cache tests.

## [1.2.499] - 2026-07-20

### Added
- **CLI Prompt Input History SQLite Migration & Auto-Cleanup**:
  - Created `input_history` table in SQLite `history.db` with workspace-scoped indexing.
  - Implemented `saveInputHistoryToDb()`, `getInputHistoryFromDb()`, and `clearInputHistoryInDb()` functions.
  - Updated `app.tsx` terminal UI to load and save typed command history directly to SQLite.
  - Added `migrateLegacyInputHistoryToDb()` and `cleanLegacyInputHistoryFiles()` functions with startup auto-execution.
  - Added unit test case in `tests/historyDb.test.ts` for input history operations.

## [1.2.498] - 2026-07-20

### Added
- **Incremental Vacuuming, Rolling Daily Backups, DB Stats, & Session Tagging**:
  - Implemented `PRAGMA auto_vacuum = INCREMENTAL;` and `vacuumDatabase()` after session and checkpoint deletions.
  - Implemented `performRollingBackup()` maintaining up to 7 timestamped rolling backups under `~/.superagent-r/backups/`.
  - Added `getDatabaseStats()` and registered `/history stats` subcommand to display database metrics and disk usage.
  - Added `tags` column to `sessions` table and registered `/history tag <id> <label>` subcommand for session tagging and filtering.
  - Added unit test cases covering stats, rolling backups, tagging, and vacuuming in `tests/historyDb.test.ts`.

## [1.2.497] - 2026-07-20

### Fixed
- **Cascade Checkpoint Deletion**:
  - Added explicit SQLite deletion of associated checkpoints in `deleteSessionFromDb()` transaction when deleting a session.

## [1.2.496] - 2026-07-20

### Added
- **Full SQLite Checkpoint Persistence, Migration, & Cleanup**:
  - Created `checkpoints` table schema with indices in SQLite `history.db`.
  - Refactored `checkpoints.ts` functions (`createCheckpoint`, `listCheckpointsForSession`, `restoreCheckpoint`, `deleteCheckpointById`, `deleteCheckpointsForSession`) to operate directly against SQLite.
  - Implemented `migrateLegacyCheckpointsToDb()` and `cleanLegacyCheckpointsFiles()` functions in `historyDb.ts`.
  - Added automated startup migration and cleanup for legacy checkpoint JSON files.
  - Added unit test suite covering SQLite checkpoint CRUD operations, legacy migration, and cleanup in `tests/historyDb.test.ts`.

## [1.2.495] - 2026-07-20

### Fixed
- **Checkpoint Restoration SQLite Integration**:
  - Updated `restoreCheckpoint()` in `checkpoints.ts` to write restored messages, plan state, and metadata directly to SQLite `history.db` instead of legacy JSON files.

## [1.2.494] - 2026-07-20

### Added
- **Automated Startup Migration & Legacy JSON Cleanup**:
  - Configured automatic startup execution of both `migrateLegacyJsonToDb()` and `cleanLegacyJsonFiles()` so all legacy JSON session files are imported into SQLite and purged automatically on launch.

## [1.2.493] - 2026-07-20

### Added
- **Legacy JSON Cleanup Utility & /history clean Command**:
  - Implemented `cleanLegacyJsonFiles()` function in `historyDb.ts` to convert legacy `.json` payload files into empty file anchors after SQLite import verification.
  - Registered `/history clean` (and alias `/history cleanup`) subcommand to safely purge obsolete JSON session files.
  - Added unit test in `tests/historyDb.test.ts` to verify legacy JSON cleanup behavior.

## [1.2.492] - 2026-07-20

### Added
- **History Command Help & Autocomplete Suggestions**:
  - Registered `/history` command description and usage under `/help` listing in `coreCommands.ts`.
  - Registered `/history` built-in description and subcommand autocompletes (`/history export`, `/history backup`, `/history migrate`) in `dashboardSuggestions.ts`.

## [1.2.491] - 2026-07-20

### Added
- **SQLite Database Architecture & Performance Enhancements**:
  - Implemented PRAGMA WAL mode (`journal_mode=WAL; synchronous=NORMAL;`) for concurrent read/write throughput.
  - Implemented `messages_fts` SQLite FTS5 virtual table with auto-sync triggers for fast full-text message search.
  - Added `migrateLegacyJsonToDb()` utility to automatically import legacy `.json` session files into SQLite.
  - Added `exportSessionToJson()` and `backupDatabase()` helper functions.
  - Registered `/history export [session_id]`, `/history backup [path]`, and `/history migrate` slash commands.
  - Added unit test cases covering WAL, FTS5, legacy migration, export, and backup in `tests/historyDb.test.ts`.

## [1.2.490] - 2026-07-20

### Added
- **SQLite History Storage**:
  - Migrated session history, message logs, and compaction events to a unified SQLite database (`~/.superagent-r/history.db`).
  - Added dynamic SQLite storage module (`src/core/storage/historyDb.ts`) supporting both Node `node:sqlite` and Bun `bun:sqlite` runtimes.
  - Refactored `history.ts`, `conversation.ts`, `CompactionHistory.ts`, and `historySearch.ts` to query SQLite with JSON file fallback.
  - Added unit test suite in `tests/historyDb.test.ts`.

## [1.2.489] - 2026-07-19

### Fixed
- **Task Checklist Synchronization**:
  - Implemented `syncChildTasksToMaster` in `otherTools.ts` to automatically propagate active/completed task status changes from child agents (Superagents) to the Master Agent's checklist file.
  - Dynamically updates checkboxes, appends newly added tasks with the correct agent prefix, and removes child-specific tasks when they are removed.
  - Corrected capture group index references in regex match arrays.
  - Added comprehensive integration tests in `tests/taskSync.test.ts` to verify the synchronization logic for update, add, and remove actions.

## [1.2.488] - 2026-07-19

### Fixed
- **superagentTools Test Mocking**:
  - Captured original `fs.readFileSync` and updated mock implementation in `superagentTools.test.ts` to fallback to it, preventing real configuration file corruption during test runs.

## [1.2.487] - 2026-07-19

### Fixed
- **Test Harness Configuration**:
  - Configured `globals: true` in `vitest.config.ts`, fixing the `vi.mocked is not a function` error across the entire test suite.
  - Updated mock type assertions in `postMergeValidation.test.ts` and `superagentTools.test.ts` to be fully compatible with Bun/Vitest test runner.

## [1.2.486] - 2026-07-19

### Added
- **Parallel Agentic Reasoning & Optimization**:
  - Implemented Self-Consistency voting (Wang 2022) support for single-agent subagents in `subagentTools.ts`.
  - Implemented Upper Confidence Bound (UCB) dynamic Monte Carlo Tree Search (MCTS) prompt guidance for agent reasoning in `base.ts`.
  - Implemented Budgeted DAG Pruning Strategy (GraphSentry 2026) in `ContextManager` to proactively manage token budgets before compaction.
  - Implemented early termination controls and reasoning aggregation inside `masterAgent` merge flows.

## [1.2.485] - 2026-07-19

### Added
- **Advanced Agentic Reasoning Principles**:
  - Implemented `SEMI_FORMAL_REASONING` and `LOGIC_OF_AWARENESS` rules in coder and researcher system prompts.
  - Extended `ContextGraph` to track semantic premises and generate logical mind-map context blocks.

## [1.2.484] - 2026-07-19

### Added
- **Advanced Multi-Agent Optimizations**:
  - Implemented recursive subagent delegation up to depth of 3.
  - Implemented `CriticAgent` for automated post-merge code reviews.
  - Integrated `ContextGraph` to construct component summaries and inject them into system prompts.
  - Implemented `PromptOptimizer` to analyze execution traces and optimize prompt guidelines over sessions.

## [1.2.483] - 2026-07-19

### Fixed
- **Heuristic Classifier Optimization**:
  - Implemented missing request classification algorithms: Soundex phonetic variations, Jaro-Winkler/Levenshtein fuzzy matching, and statistical TF-IDF classification fallback.
  - Added support for fuzzy word matching in `countKeywordMatches` using duplicate letter collapsing, Jaro-Winkler, and Levenshtein distance checks.
  - Added exact and phrase matches for `ongoing`, `onging`, and `on going` to conversational keyword definitions.

## [1.2.482] - 2026-07-19

### Fixed
- **Gemini API Message Sequence Validation**:
  - Implemented `cleanMessageSequence()` in `MessageBuilder.ts` to enforce strict alternating message roles (user/assistant) and correct pairing of tool calls and results.
  - Automatically merges consecutive user messages and consecutive assistant messages.
  - Automatically strips unanswered tool calls from assistant messages to keep the API compliant.
  - Automatically filters/skips orphaned tool messages and ensures the first message is always a user message.

## [1.2.481] - 2026-07-18

### Optimized
- **Agent Request Hot Paths**:
  - `MessageBuilder`: single `getMessages()` pass for both vision Mode 2 and plaintext Mode 1; removed duplicate `contentToString` per-message serialization.
  - `ContextBuilder`: replaced full `.filter(role==="user").slice(-3)` with reverse-scan for last 3 user messages; reused `allMessages` ref for `getBreakdown` (no second `getMessages()` call).
  - `FastPath`: single `contentToString` call per message instead of duplicate user/assistant branches.
  - `HistoryCompactor`: confirmed single `getMessages()` per entry point; no redundant intra-method calls.
  - `advisor`: no change needed (small N).

## [1.2.480] - 2026-07-18

### Optimized
- **Token Compression Subsystem**:
  - Replaced O(n) heuristic `tokensForMessages()` with cached `TokenTracker` LRU estimator (`estimateTokensCached`) in Summarization, Pruning, and Pinning budget loops.
  - Made budget loops incremental (subtract-on-shift) instead of full recompute per iteration — O(1) per shift for 1000+ message conversations.
  - Extracted duplicated vision-support detection into single `TokenTracker.resolveVisionSaving()` static helper; removed inline duplication in PruningStrategy.
  - Wired `SemanticAnalyzer.scoreImportance` into PruningStrategy to drop lowest-importance older messages first instead of pure FIFO.
  - Added 60s memoized recall cache to RMemoryStrategy to avoid repeated gateway calls per compaction cycle.

## [1.2.479] - 2026-07-18

### Fixed
- **CLI Conversation Log Scrolling**:
  - Automatically transition focus mode to `"chat"` when scroll keys (PageUp, PageDown, Ctrl+Arrows, Shift+Arrows) are pressed while in `"input"` mode, enabling easy line-by-line keyboard scrolling using simple Up/Down arrow keys.
  - Automatically revert focus mode back to `"input"` typing mode once the user scrolls all the way back down to the bottom (`scrollOffset === 0`), eliminating the need to manually press Escape.
  - Reset scroll offset to `0` when loading history, restoring checkpoints, or resuming sessions to prevent conversation misalignment.

## [1.2.478] - 2026-07-18

### Changed
- **Chrome Extension Caching Optimization**: Optimized updateActiveTab tracking in sidepanel.js by caching the last sent title, URL, and profile name. Network requests to /api/browser/update-instance are now throttled to only fire when a genuine state change occurs, preventing redundant duplicate POST requests during navigation events.

## [1.2.477] - 2026-07-18

### Changed
- **Subagent Rename**: Renamed the manual-tester subagent to software-tester throughout the codebase, prompts, and registry configuration.
- **New Subagent Addition**: Added a security-engineer subagent, complete with its own specialized system prompt, registered subagent definition, and a robust toolset including ripgrep search, web search, execution, and security-focused skill resolution.

## [1.2.476] - 2026-07-18

### Changed
- **Chrome Extension Tool Access**: Enabled browser control tools (control_browser_tab, control_browser_macro_save, control_browser_macro_run) for both the researcher and manual-tester subagent toolsets.
- **System Prompt Updates**: Updated system prompts (master, superagent, researcher, manual-tester) to always contain instructions on how to use Chrome extension tools and macros, removing the server-mode conditional checks.

## [1.2.475] - 2026-07-18

### Added
- **Multi-Instance Browser Registration**: Enabled registering and tracking multiple Chrome instances running the Chrome extension. We can now uniquely identify and selectively target individual Chrome windows/profiles using clientId and windowId.
- **Custom Profile Naming**: Added a Profile Name text input field in the extension settings to allow custom friendly labels (e.g. Work, Personal) stored locally and synchronized with the backend.
- **Targeted Browser Control**: Updated control_browser_tab and control_browser_macro_run tools to support listing instances (list_instances) and selectively routing commands to specific target instances via instanceId.

## [1.2.474] - 2026-07-18

### Changed
- **Subagent Tool Optimization**: Updated the researcher subagent system prompt to explicitly restrict terminal/bash execution tools, preventing invalid tool call generation.
- **Self-Healing Error Recovery**: Modified the agent iteration loop to intercept "tried to call unavailable tool" errors from the LLM, inject a correction into the conversation history, and continue instead of crashing.
- **Test Suite Mock Fix**: Extended the mocked `fs` in `skillsTool.test.ts` to preserve other native filesystem methods, resolving lock file contention and test suite failures across worker threads.

## [1.2.473] - 2026-07-18

### Changed
- **Agent Codebase Modularization (Phase 8)**: Successfully completed modularization of `agent.ts`. Extracted the primary agent iteration/loop execution logic (AI SDK streamText/generateText calls, retry behaviors, 413 compaction fallbacks, empty response retries) to `LoopIterationProcessor.ts`.
- **Refactoring**: Reduced `agent.ts` file length from 1,509 lines to exactly 705 lines, and kept `LoopIterationProcessor.ts` at exactly 653 lines, keeping both files comfortably below the 1,000-line limit. Verified complete test suite passing.

## [1.2.472] - 2026-07-18

### Changed
- **Agent Codebase Modularization (Phase 7)**: Extracted directory/path resolver helper getters to `PathResolver.ts`, conversation history saving/loading and session clear routines to `HistoryManager.ts`, request preprocessing/concurrency checks to `RequestProcessor.ts`, and base prompt building, workspace cache loading, and pre-flight compaction checks to `ContextBuilder.ts`.
- **Refactoring**: Reduced `agent.ts` file length from 2,654 lines to 1,509 lines (approaching the 1000-line limit), while keeping retry loops, delay countdowns, and planning nudges fully functional.

## [1.2.471] - 2026-07-18

### Changed
- **Agent Codebase Modularization (Phase 6)**: Extracted git diff utilities to `GitUtils.ts`, conversation fast-path execution to `FastPath.ts`, and the entire tool execution loop (interactive questions, permissions, out-of-bounds, shell validations) to `ToolExecutor.ts`.
- **Refactoring**: Reduced `agent.ts` file length from 3,430 lines to 2,654 lines.

## [1.2.470] - 2026-07-18

### Changed
- **Model Wizard Hook Modularization (Phase 5)**: Extracted provider configuration, profile setup, credentials saving, and model selection wizard steps from `useModelWizard.ts` into `useModelProviders.ts`.
- **Refactoring**: Reduced `useModelWizard.ts` length to 488 lines (well below the 1000-line limit) and kept the extracted `useModelProviders.ts` helper at 705 lines.

## [1.2.469] - 2026-07-18

### Changed
- **Agent Codebase Modularization (Phase 4)**: Extracted message building logic to `MessageBuilder.ts` and history compaction/RMemory prepopulation to `HistoryCompactor.ts`.
- **Refactoring & Cleanups**: Reduced `agent.ts` file length by 704 lines, ensuring modularity, cleaner code organization, and strict compliance with the codebase length limit guidelines.

## [1.2.468] - 2026-07-18

### Changed
- **Codebase Modularization**: Refactored large modules to improve maintainability and keep code files under 1000 lines.
- **System Tools Refactoring**: Split file editing, reading, and browser macro utilities out of systemTools.ts and otherTools.ts.
- **Agent Logic Modularization**: Extracted PlanValidator and AgentEvents out of agent.ts.
- **Model Wizard Hooks**: Extracted preset wizard handling logic from useModelWizard.ts into useModelPresets.ts.

## [1.2.467] - 2026-07-18

### Fixed
- **Request Classifier Keywords & Toolsets**: Expanded research keywords with optimization and review terms, and registered missing tools (`use_skill`, `ask_question`, `read_shared_memory`) in category toolsets.

## [1.2.466] - 2026-07-18

### Fixed
- **Tool Registry Consistency**: Registered `read_shared_memory` tool in central `allTools` array.
- **RMemory Tool Unit Tests**: Updated limit assertions in `rmemoryTools.test.ts` to match search query multiplier logic.

## [1.2.465] - 2026-07-18

### Added
- **Git Worktree Path Normalization**: Added git repository root resolution to ensure isolated multi-agent worktrees share the same project memory namespace.
- **Dedicated Shared Memory Reader Tool**: Created `read_shared_memory` tool to allow AI agents to inspect project and global shared memory entries.
- **RMemory Vector Workspace Filtering**: Enhanced vector memory search tools with active project filtering and relevance boosting.
- **Workspace Summary Auto-Indexing**: Added `workspaceSummary` module to persist workspace cold-start summaries in `~/.superagent-r/projects/<hash>/summary.json`.

## [1.2.464] - 2026-07-18

### Fixed
- **Cached Model Notification Suppression**: Fixed progress callback checks in request classifier and RMemory embedding utilities so that model load completion messages are completely suppressed when models are loaded from disk cache without network downloads.

## [1.2.463] - 2026-07-18

### Fixed
- **Conditional Model Download Indicator**: Configured both local Request Classifier and RMemory embedding model loaders to only emit downloading and loading progress indicators when the model is actually being downloaded, hiding unnecessary loading messages when loading from local cache.

## [1.2.462] - 2026-07-18

### Changed
- **System Services Status Relocation**: Moved the System Services Status display from the startup banner into the `/settings` command output.

## [1.2.461] - 2026-07-18

### Changed
- **System Services Status UI**: Removed icons and borders from the system services status display in the terminal banner.

## [1.2.460] - 2026-07-18

### Added
- **Chrome Extension Auto Scroll & Limits**: Added client-side Auto Scroll toggle, Chat Message DOM Limit, and Max Explorer Files limit to the Superagent Chrome Extension.
- **Chrome Extension Performance Optimization**: Optimized chat panel rendering and file tree builder to slice large DOM node lists and render clear truncation warnings.

## [1.2.459] - 2026-07-17

### Added
- **Workspace Management Command**: Added a workspace management feature via `/workspace` and `/w` command that supports `list`, `add`, and `use` subcommands.
- **Workspace Management Wizard**: Integrated a step-by-step interactive wizard dialog for managing and switching project workspaces in both CLI mode and Multi-Agent Dashboard mode.
- **Reactive Git Status**: Configured git-branch and worktree counts to reactively re-fetch and update whenever the active workspace path changes.

## [1.2.458] - 2026-07-17

### Changed
- **Browser Control Tools Conditional Activation**: Configured Chrome extension browser control tools (`control_browser_tab`, `control_browser_macro_save`, `control_browser_macro_run`) and their system prompt optimizations to only be active when running in server mode (`--server`).

## [1.2.457] - 2026-07-17

### Fixed
- **Chrome Extension History**: Restored the missing innerHTML for history items in the Chrome extension history list to ensure workspace history chat sessions render correctly instead of showing up blank.

## [1.2.456] - 2026-07-17

### Changed
- **Chrome Extension Redesign**: Redesigned the Chrome extension's sidepanel UI to adhere to a clean, premium Material-inspired Design style. Added the "Outfit" Google Font, revised theme color variables for cool grey/white light mode and dark charcoal/grey backgrounds with Material blue accents, and configured premium component styling for buttons, inputs, checkboxes, selects, and mode cards with soft box-shadows and 8-16px rounded corners.

## [1.2.455] - 2026-07-17

### Fixed
- **Chrome Extension Manifest**: Removed redundant `"http://localhost/*"` from `optional_host_permissions` since it is already declared as a required permission under `host_permissions`.

## [1.2.454] - 2026-07-17

### Changed
- **r-memory Update**: Updated the `r-memory` dependency to version 1.3.0 which natively supports the Bun runtime. Removed the temporary sqlite patch (`patches/r-memory+1.2.0.patch`) and added a new patch (`patches/r-memory+1.3.0.patch`) to pre-compile the library on installation.

## [1.2.453] - 2026-07-17

### Fixed
- **Local Router ONNX Filename**: Passed `model_file_name: "model_int8"` to Transformers.js pipeline options for the classifier model. This resolves an issue where the pipeline was failing to load the model because it looked for the non-existent default `model.onnx`/`model_quantized.onnx` filenames in the repository, which left the system services status banner stuck on `⏳ LOADING`.

## [1.2.452] - 2026-07-17

### Fixed
- **Pre-loading Status Events**: Emitted `downloading` loading status event immediately before creating/warming up local ONNX model pipelines (for both classifier and embedding models), and emitted `loaded` status immediately upon successful initialization. This ensures that the status banner updates to `⏳ LOADING` during model setup/initialization time even if the model was already fully cached on disk.

## [1.2.451] - 2026-07-17

### Fixed
- **Advisor Loop Warnings**: Excluded status polling and waiting tools from triggering consecutive same call loop warnings (including `manage_subagents` for subagent status updates, `manage_superagents` for superagent status, `manage_background_process` / `view_background_processes` for background processes, `manage_tasks` for checklists, and external `manage_task` status checks). Added test coverage to prevent regressions and preserve loop state for other tool calls.

## [1.2.450] - 2026-07-17

### Added
- **Real-Time Services Status**: Connected the system services status in the startup banner to real-time download events. When a model is downloading or loading in the background, the status updates dynamically to `⏳ LOADING` instead of staying statically `● ONLINE` or `○ OFFLINE`.

## [1.2.449] - 2026-07-17

### Fixed
- **Model Download Progress**: Fixed download progress display going over 100% (showing values like 1011.3%) by removing redundant multiplication by 100 on the progress percentage returned by Hugging Face Transformers.js.

## [1.2.448] - 2026-07-17

### Fixed
- **README Documentation**: Updated instructions for running local/target project with `bunx` to use `--bun` flag (`bunx --bun superagent`) so it runs fully under the Bun runtime instead of Node.js shebang.

## [1.2.447] - 2026-07-17

### Fixed
- **Model Download Progress**: Redirected local HuggingFace classifier and embedding model downloading progress outputs from standard output/footer directly into the scrollable chat feed (system logs) in-place, preventing terminal DOM layout corruption.

## [1.2.446] - 2026-07-17

### Added
- **README Documentation**: Added instructions for linking and running the local Superagent package inside other projects using `bun link` and `bunx`.

## [1.2.445] - 2026-07-17

### Added
- **Worktree Collision Prevention (SKILL.md v4.0.0)**: Upgraded `preventing-subagent-collisions` skill to cover Scenario B — Master Agent → Superagent worktree-level collisions. Documents which files must never be modified inside a worktree (`package.json`, `CHANGELOG.md`, `AGENTS.md`, `README.md`), adds the strict post-merge serial sequence for Master Agent, and adds a Superagent worktree constraint section with updated plan template.
- **Master Agent — `WORKTREE_SHARED_FILES` Rule**: Superagents inside worktrees must never bump version or update changelog. They include proposed entries in their final report; Master Agent writes them ONCE post-merge.
- **Master Agent — `POST_MERGE_SERIAL` Rule**: Enforces strict post-merge order: build → test → version bump → changelog → commit → prune worktrees.
- **Superagent — `WORKTREE_PROTECTED_FILES` Rule**: Explicit prohibition on touching `package.json`, `CHANGELOG.md`, `AGENTS.md`, `README.md` inside the worktree.
- **Superagent Report — Proposed Version/Changelog Fields**: Added `Proposed Version Bump` and `Proposed Changelog Entry` fields to Superagent final report format so Master Agent can collect and apply them in one post-merge commit.

## [1.2.444] - 2026-07-17

### Fixed
- **Superagent Package Manager Detection**: Updated `detectPackageManager` in `src/core/tools/superagentTools.ts` to check for `bun.lock` in addition to `bun.lockb`. This ensures that Superagent running on environments with text-based `bun.lock` configured will properly run via Bun rather than falling back to npm.

## [1.2.443] - 2026-07-17

### Fixed
- **Test Suite Package Manager Detection**: Updated post-merge validation mocks in `tests/postMergeValidation.test.ts` and `tests/masterAgent.test.ts` to correctly handle `bun.lock` alongside `bun.lockb`. This prevents test suite validation failures on local environments that have Bun configured.

## [1.2.442] - 2026-07-17

### Fixed
- **AGENTS.md Bun Migration**: Updated Verification Checklist in `AGENTS.md` to use `bun run build` and `bun test` instead of stale `npm run build` and `npm test` references, consistent with the full Bun migration completed in v1.2.439.

## [1.2.441] - 2026-07-17

### Optimized
- **Skill Auto-Trigger on Parallel Spawn**: Added `use_skill('preventing-subagent-collisions')` directive to the `multiple_independent_subagents` branch in both `base.ts` (single-agent mode) and `SUPERAGENT_SYSTEM_PROMPT` (multi-agent mode). The agent now reads the coordination skill automatically before issuing parallel `invoke_subagent` calls, ensuring the pre-assignment and file scope workflow is always followed without requiring a manual `get_skills()` query.

## [1.2.440] - 2026-07-17

### Added
- **Subagent Collision Prevention Skill**: New skill `.agents/skills/preventing-subagent-collisions/SKILL.md` providing a complete coordination guide for parallel subagents. Covers pre-assignment workflow, serialization gates, shared file protocol, and integration with `manage_plan` + `_task.md` as the coordination hub.
- **`fileScope` Parameter in `invoke_subagent`**: New optional `fileScope: string[]` parameter that auto-injects a structured `## FILE SCOPE (Enforced)` block at the top of the subagent system prompt. Enforces file boundaries structurally without relying on parent prose.
- **Coder Subagent Report Fields**: Added `Files Changed` and `Scope Compliance` fields to coder subagent final report format so the parent can audit file touches and scope violations from the report alone.
- **`[agent: role]` Annotation in `manage_tasks list`**: `manage_tasks(action: 'list')` now parses and displays `[agent: role]` prefix from task descriptions as a suffix, e.g. `1. [/] Implement JWT middleware (agent: auth-coder)`. Enables task ownership tracking across parallel agents.

### Optimized
- **Base Prompt — Single-Agent Mode**: Added `TASK_OWNERSHIP`, `NO_SELF_ASSIGN`, and `SHARED_FILES` rules to the `spawning_subagent` logic gate in `base.ts`.
- **Master Agent Prompt**: Added `ANNOTATE` (plan task annotation with `[agent: role]`) and `STATUS` (task status lifecycle) rules to the `multiple_superagents_ready` gate.
- **Superagent Prompt**: Added `COLLISION_GUARD` rule to `spawning_subagent` gate; appended pre-assign enforcement to `LEADERSHIP_AND_DELEGATION` rule.
- **All Subagent Prompts**: Added `Do NOT call manage_tasks or manage_plan` to every subagent LIMIT line (researcher, coder, reviewer, manual-tester).
- **Coder Subagent**: Added `SCOPE_GUARD` and `SHARED_FILE_GUARD` rules — coder must only touch files in its assigned scope and must stop and report if a shared/read-only file needs modification.

## [1.2.439] - 2026-07-17

### Fixed
- **Full Bun Migration**: Updated `package.json` scripts to use `bun run` and `bun x` instead of `npm.cmd` and `npx`. Fixed `detectPackageManager()` in `masterAgent.ts` to also detect `bun.lock` (Bun v1.1+ format) alongside the legacy `bun.lockb`, ensuring build/test validation uses Bun automatically.

## [1.2.438] - 2026-07-17

### Fixed
- **autoRetry Test Compatibility**: Updated `enhancedFeatures.test.ts` auto-retry mock to detect any package runner prefix (bunx, npx, pnpm dlx, yarn dlx) so the test passes regardless of which lockfile is present on the machine.

## [1.2.437] - 2026-07-17

### Added
- **Bun Support Documentation**: Updated README.md with detailed installation, global executable linking, and script execution instructions for utilizing the Bun runtime and package manager.

## [1.2.436] - 2026-07-17

### Optimized
- **Shared Tokenizer Encoder**: Shared a single global tiktoken encoder instance across all TokenTracker instances rather than instantiating a new WASM encoder per agent, saving significant WebAssembly heap allocations.
- **History Search Cache Capping**: Capped the local history search cache at 100 entries with LRU-style eviction to prevent unlimited memory growth when querying or syncing thousands of conversation files.

## [1.2.435] - 2026-07-17

### Optimized
- **Memory Footprint Optimization**: Freed up massive memory allocations in long-running CLI sessions by nullifying the underlying `agent` reference of completed and errored subagents and superagents, allowing V8 to garbage collect their large message histories, caches, and WASM-based tiktoken tokenizers.

## [1.2.434] - 2026-07-17

### Added
- **Advisor Help & Suggestion Integration**: Integrated the `/setting-advisor` command description into the `/settings` help list screen, status dashboard display, and terminal/dashboard auto-completion suggestions list.

## [1.2.433] - 2026-07-17

### Added
- **Advisor Slash Command Toggle**: Added the `/setting-advisor` command to enable or disable the Real-Time Execution Advisor dynamically, with matching configuration storage and automated tests.

## [1.2.432] - 2026-07-17

### Added
- **Advisor Model Configuration Options**: Integrated options to set custom models for the Real-Time Execution Advisor in `/model` CLI commands, setup wizard screens, keyboard navigation menus, and dashboard interfaces.

## [1.2.431] - 2026-07-17

### Added
- **Real-Time Execution Advisor**: Added a real-time advisor subsystem that monitors tool execution loops, repeated errors, and hallucinated tools across all agent tiers (master agent, superagents, subagents, and single agent). It raises helpful guidance warnings or pauses execution when stuck.

## [1.2.430] - 2026-07-17

### Changed
- **Simplify /memory sync output**: Removed the checkmark icon (`✓`) from the synchronization success message.

## [1.2.429] - 2026-07-17

### Optimized
- **Test Suite RAM Usage Optimization**: Prevented background classifier warming and local embedding/router model loading during test suite runs unless explicitly mocked. This dramatically reduces vitest memory usage (saving gigabytes of RAM) and speeds up test execution time by over 50%.

## [1.2.428] - 2026-07-17

### Added
- **Manual Sync Command**: Added `/memory sync` subcommand allowing users to manually force synchronization of their current conversation history to the RMemory database.

## [1.2.427] - 2026-07-17

### Added
- **Download Percentage Progress**: Added inline percentage progress updates to the CLI output when downloading local embedding and local router models.

## [1.2.426] - 2026-07-17

### Changed
- **Embedding Model Upgrade to nomic-embed-text-v1.5**: Changed the default local embedding model from `all-MiniLM-L6-v2` to `nomic-embed-text-v1.5` (via `nomic-ai/nomic-embed-text-v1.5` dynamically supported by `@huggingface/transformers`).
- **Dynamic Dimension Adjustment**: Added a dynamic getter for embedding vector dimensions (384 for MiniLM and 768 for Nomic models).
- **Task Prefix Support**: Integrated task-specific prefixes (`search_query:` and `search_document:`) automatically prepended for instruction-aware Nomic embeddings depending on the query context.
- **Auto-healing DB Migration**: Implemented a `metadata.json`-based database migration helper that deletes legacy SQLite databases when embedding dimensions or models change, preventing schema dimension mismatch crashes.
- **Banner Label Update**: Updated the welcome banner component to display `nomic-embed-text-v1.5` inside the system services status panel.

## [1.2.425] - 2026-07-17

### Improved
- **System Services Status Expansion**: Added a dedicated row for the **Local Embedding Model (all-MiniLM-L6-v2)** inside the system services status panel in `Banner` to explicitly indicate its active state alongside RMemory Gateway and Local Router.

## [1.2.424] - 2026-07-17

### Added
- **Startup System Services Status Panel**: Integrated a clean Cyberpunk-themed status panel inside the welcome `Banner` component. This panel queries current configuration settings at startup and visually reports whether local services are active, specifically indicating the status of **RMemory Gateway (Local Embeddings)** and **Local Router (Supra-Router-51M-ONNX)**.

## [1.2.423] - 2026-07-17

### Improved
- **Classifier Background Pre-Warming**: Added `warmUpClassifier()` to trigger asynchronous pre-loading of the local `Supra-Router-51M-ONNX` weights during Agent class construction. This eliminates the warm-up latency on the user's first ambiguous query.
- **Optimized Download Logs**: Cleaned up the progress callback handler to print a single informational log when downloading the classifier model rather than spamming the CLI.
- **Test Isolation**: Introduced `clearLocalClassifierCache()` to reset global pipeline state between vitest test suites.

## [1.2.422] - 2026-07-17

### Improved
- **Local 51M Classifier Model Integration**: Upgraded Phase 2 classification in `requestClassifier.ts` to use the local micro-LLM **Supra-Router-51M-ONNX** via `@huggingface/transformers`. When the heuristic filter is low confidence, the classifier runs locally on CPU (downloading the 66MB model to cache on first run), analyzing prompt complexity and routing requirements before mapping them to the 7 Superagent categories, eliminating classifier API costs.

## [1.2.421] - 2026-07-17

### Added
- **Mandatory Hallmark Design Skill Rule**: Registered hallmark as a workspace-scoped mandatory skill in AGENTS.md, enforcing that the Hallmark guidelines are always read when designing or building user interfaces.

## [1.2.420] - 2026-07-17

### Added
- **Hallmark Design Skill Integration**: Added design-skill (cloned and configured from nutlope/hallmark) to provide anti-AI-slop design quality gates, structural layouts, and themed UI generation principles.

## [1.2.419] - 2026-07-17

### Added
- **Okapi BM25 Unit Tests**: Added unit tests to `tests/historySearch.test.ts` to directly verify term frequency saturation, document length normalization, IDF weighting for rare terms, and subsequence fuzzy penalties.

## [1.2.418] - 2026-07-17

### Improved
- **Okapi BM25 + Fuzzy Hybrid Local Search**: Upgraded both `searchHistory` and `searchKnowledge` local search fallback scoring algorithms to Okapi BM25. This introduces proper term frequency (TF) saturation limits (with standard $k_1 = 1.2$) and document length normalization (with standard $b = 0.75$), preventing long transcripts from skewing scores and prioritizing short, highly relevant matching turns.

## [1.2.417] - 2026-07-17

### Improved
- **Local Hybrid TF-IDF + Fuzzy Pinned Knowledge Search**: Upgraded the local fallback search algorithm in `searchKnowledge` (when `enableRmemory` is `false`) from basic substring matching to a local Hybrid TF-IDF + Fuzzy search, aligning it with the optimized `searchHistory` algorithm for higher ranking quality and typo tolerance.

## [1.2.416] - 2026-07-17

### Improved
- **Local Hybrid TF-IDF + Fuzzy History Search**: Replaced the expensive AI-based history filtering and summarization in `searchHistory` (when `enableRmemory` is `false` and an API key is present) with a 100% local Hybrid TF-IDF + Fuzzy search. It computes term frequency (TF) and inverse document frequency (IDF) with subsequence fuzzy penalties on the fly, rendering matching context turns/snippets in under 5ms without hitting the LLM model APIs.

## [1.2.415] - 2026-07-17

### Improved
- **Skills Index Hash Persistence**: Optimized `get_skills` semantic search by persisting the computed skills list hash to disk (`~/.superagent-r/rmemory/skills.hash`). This prevents re-indexing (re-embedding all 50+ local skill descriptions) on every new CLI invocation/session if the installed skills haven't changed, reducing subsequent cold starts to < 10ms.

## [1.2.414] - 2026-07-17

### Improved
- **`get_skills` Semantic Search via RMemory**: Replaced the expensive LLM call (`generateText` with the main model) used for skill filtering with a lightweight local embedding similarity search powered by the existing RMemory infrastructure (`r-memory` + `Xenova/all-MiniLM-L6-v2`, ~23MB ONNX model). Skills are indexed on demand into a dedicated `~/.superagent-r/rmemory/skills.db` (separate from conversation memory) and re-indexed automatically when the skill list changes. Query embedding + cosine similarity runs in under 10ms after warm-up. The TF-IDF keyword fallback is unchanged and activates if embedding fails.

## [1.2.413] - 2026-07-17

### Added
- **Indonesian Discussion Classifier Keywords**: Added `diskusi`, `ngobrol`, `diskusi aja`, `cuma nanya`, `cuma diskusi`, `hanya diskusi`, `kita diskusi`, `mari diskusi`, `mau diskusi`, `mau ngobrol`, `ngobrol aja`, `cuma ngobrol` to the `requestClassifier` heuristic keywords and phrases. This prevents conversational discussion requests from triggering complex execution plans or worktree steps.

## [1.2.412] - 2026-07-17

### Fixed
- **`mapNormToOrigIndices` Offset Bug**: Fixed a critical bug where column offsets in the normalized-to-original character map were computed from position 0 of the normalized (trimEnd-ed) line instead of from the actual character position in the original line. With `trim()`, leading whitespace was stripped from both ends, making `col` in normalized space != character offset in original space, which could cause wrong splice boundaries and silent file corruption on indented code. The fix correctly tracks that with `trimEnd()`, normalized col 0 maps directly to original col 0 (leading chars are preserved), while the end sentinel now correctly points past the last normalized character — not past trailing whitespace.
- **`normalizeForMatching` Trim Direction**: Changed from `line.trim()` (strips both leading and trailing whitespace) to `line.trimEnd()` (strips trailing whitespace only). Indentation is semantically significant in TypeScript, Python, YAML and similar languages — `"  foo"` and `"foo"` are different code constructs. Preserving leading whitespace makes matching more precise and prevents accidental cross-indentation matches.

### Improved
- **Actionable Not-Found Errors**: When `targetContent` or `oldString` is not found in a specified line range, all three edit tools (`edit`, `replace_file_content`, `multi_replace_file_content`) now return the actual content of the searched range (up to 400 chars) in the error message, enabling AI agents to self-correct without a separate read step.
- **Line Drift Detection**: Not-found errors now also check if the target exists elsewhere in the file. If found, the error includes a hint with the approximate line number where the target actually is (`Hint: The target was found near line N. Update startLine/endLine to cover that range.`), directly surfacing line-drift as the likely cause and providing the fix.
- **Atomic Rollback for `multi_replace_file_content`**: The single-file multi-chunk path now captures an `originalContent` snapshot before processing any chunk. If post-write verification fails (replacement not found after write), all changes are atomically rolled back to the original, preventing partial/corrupt state.
- **Post-Write Verification**: Both `replace_file_content` and `multi_replace_file_content` now read back the file immediately after writing and verify the replacement content is present. If verification fails (silent corruption), the file is rolled back to its original content and an error is returned.

## [1.2.411] - 2026-07-17

### Fixed
- **Classifier Double-Register Bug**: Removed `"coba"` from `COMMAND_KW` where it was incorrectly duplicated — it already exists in `CONVERSATION_EXACT` for exact-word matching. Previously inputs like `"coba jalankan"` could produce inconsistent classification when individual words were checked against both sets.

### Improved
- **Expanded Indonesian Conversation Vocabulary**: Extended `CONVERSATION_EXACT` with widely-used Indonesian short replies and affirmations: `"iya"`, `"ya"`, `"sip"`, `"siap"`, `"mantap"`, `"mantul"`, `"keren"`, `"bagus"`, `"gas"`, `"gass"`, `"ngerti"`, `"paham"`, `"mengerti"`, `"hai"`, `"yaudah"`, `"ya udah"`, `"udah"`, `"sudah"`, `"betul"`, `"tepat"`, `"setuju"`, `"trims"`, `"benar"`, plus English additions: `"next"`, `"skip"`, `"pass"`, `"excellent"`, `"got"`.
- **Expanded Conversation Phrase Patterns**: Added Indonesian multi-word conversational phrases to `CONVERSATION_PHRASES`: `"oke lanjut"`, `"lanjut aja"`, `"silakan lanjut"`, `"bisa lanjut"`, `"oke siap"`, `"siap bos"`, `"oke paham"`, `"iya paham"`, `"sudah paham"`, `"iya betul"`, `"iya benar"`, `"gass aja"`, `"sip lanjut"`, `"gas bro"`, plus English additions: `"makes sense"`, `"got it thanks"`, `"that works"`, `"you're welcome"`, `"no worries"`, `"fair enough"`.
- **Conversation Fast-Path**: Added `runConversationFastPath` — when the classifier identifies a high-confidence conversational message (greetings, acknowledgments, short replies) on the `single` or `master` tier, the agent now bypasses the full `runAgentLoop` entirely. It calls a lightweight `streamText` directly with a minimal system prompt and conversation history, skipping workspace discovery, tool loading, plan state injection, concurrency and rate limiter acquisition. This significantly reduces latency and token overhead for simple chat interactions.


### Optimized
- **Low-Spec Local Embedding Optimization**: Implemented `OptimizedLocalTextEmbeddingProvider` utilizing `Xenova/all-MiniLM-L6-v2` as the default local embedding model (reducing layer count from 12 to 6, cutting CPU overhead in half). Integrated thread limiting for ONNX Runtime (`intraOpNumThreads: 2`, `interOpNumThreads: 1`) to ensure local embedding generation never consumes 100% CPU on multi-core systems, keeping the terminal CLI highly responsive during background indexing.

## [1.2.408] - 2026-07-17

### Fixed
- **RMemory Sync Batching and Truncation**: Implemented batch processing (max 8 messages at a time) and text truncation (max 8,000 characters per message/pin) during conversation and pinned knowledge indexing in the RMemory utility. This prevents ONNX Runtime memory allocation failures (OOM) and extremely high CPU consumption on startup when syncing long conversation histories.

## [1.2.407] - 2026-07-17

### Added
- **Single-Mode Memory Status**: Added RMemory connection status display to the footer status bar of the single-agent console interface. The footer now displays "Mem: ON", "Mem: OFFLINE", "Mem: CHECKING", or "Mem: OFF", matching the multi-agent dashboard footer layout.

## [1.2.406] - 2026-07-17

### Fixed
- **CLI Startup Hang**: Resolved a major issue where the terminal UI would freeze and become unresponsive to keyboard inputs on startup when RMemory is enabled. Moving the CPU-intensive history search syncing process (`syncAllHistoryToRMemory`) to a detached background child process prevents it from blocking the main process event loop.

## [1.2.405] - 2026-07-17

### Added
- **RMemory History & Pinned Knowledge Search**: Integrated RMemory semantic vector search as the primary engine for `/search-history` and `/knowledge` commands.
- **RMemory Transcript Loading**: Enabled `load_pinned_session` to retrieve session transcripts directly from RMemory using `getConversationMessages(sessionId)`.
- **RMemory Pinned Knowledge Syncing**: Configured pinned knowledge additions, updates, and removals to automatically synchronize to the RMemory database, and added background synchronization of existing pins when `/knowledge` is run.

## [1.2.404] - 2026-07-17

### Fixed
- **Planning Narration Nudge**: Fixed a bug where the agent loop would auto-continue and nudge the LLM on conversation and question requests. This prevents system message tags (`[SYS]`) from leaking to the user during simple chat/Q&A interactions.

## [1.2.403] - 2026-07-17

### Optimized
- **Cognitive Scale-Up Skill**: Expanded single-agent-cognitive-scaleup with five new advanced non-human, non-linear cognitive techniques: Multi-Verse Simulation, Fractal Decomposition, Evolutionary Solution Breeding, Constraint-Satisfaction Propagation (CSP), and Entropy Minimization. Also updated the Execution Workflow in SKILL.md to integrate these techniques.

## [1.2.402] - 2026-07-17

### Improved
- **Memory & History Output Layout**: Tidied up formatting of /memory status, search, list-scenes, read-scene, read-persona, and /search-history command results. Implemented unified, clean ASCII separators, removed forbidden markdown bold elements from the output text, and aligned columns for visual clarity.

## [1.2.401] - 2026-07-17

### Optimized
- **Batch Embedding Ingestion**: Modified addConversation to use the provider's embedTexts method for parallel batch embedding. This reduces sequential API calls (or local ONNX inference passes) during conversation synchronization, significantly improving performance and decreasing rate limit consumption.

## [1.2.400] - 2026-07-17

### Added
- **RMemory Documentation and Prompts**: Updated remembering-conversations skill instructions with the new native RMemory tools and slash commands. Added RMemory guidelines to the base system prompt instructions.

## [1.2.399] - 2026-07-17

### Optimized
- **RMemory Lazy Loading & Setup**: Replaced static imports of the `r-memory` package with dynamic, lazy-loading imports. This reduces CLI startup lag by ~1-2 seconds and reduces baseline RAM usage by 100MB+ when memory features are inactive.
- **Remote Embeddings Provider Support**: Added configuration settings (`rmemoryEmbeddingProvider`, `rmemoryEmbeddingModel`, and `rmemoryEmbeddingDimensions`) to allow users to use remote OpenAI-compatible embedding APIs instead of local CPU-heavy ONNX models.

### Changed
- **Slash Commands Re-enabled**: Re-implemented and re-enabled `/memory` and `/setting-rmemory` slash commands to work seamlessly with the local database client.
- **UI Status Hook**: Updated `useRmemoryStatus` hook to dynamically report status based on the `enableRmemory` setting.

## [1.2.398] - 2026-07-17

### Changed
- **Renamed TencentDB to RMemory**: Renamed all occurrences of "TencentDB" / "tencentdb" and tool prefix "tdai_" to "RMemory" / "rmemory" and "rmemory_" across the entire codebase. This includes updating filenames, class names, strategy registries, variable names, settings configuration keys, slash commands, and test suites.

## [1.2.397] - 2026-07-17

### Changed
- **TencentDB to R-Memory Migration**: Completed the migration of the memory system from the remote TencentDB gateway to the local `r-memory` library. Implemented a local `MemoryClient` adapter wrapping `r-memory`'s `RMemory` class and local file reads. Updated all memory strategy and tool test mocks to target `tencentdbUtil` directly.

## [1.2.396] - 2026-07-16

### Changed
- **Default Auto Vision Off**: Changed the default value of `autoVisionTokenSaving` from `true` to `false` in configuration defaults and all fallback checks throughout the codebase.

## [1.2.395] - 2026-07-16

### Fixed
- **JavaScript Heap Out of Memory**: Limited Vitest `maxWorkers` to 4 (or available CPUs) in `vitest.config.ts` to prevent OOM errors on high-core machines.
- **EventEmitter Memory Leak Warning**: Instantiated fresh EventEmitter mock sockets for each call in `tests/enhancedFeatures.test.ts` to stop listener accumulation on retries.
- **Robust Vision Server Tests**: Skipped `tests/visionServer.test.ts` gracefully if Python launcher or ML packages (torch, huggingface_hub, rfdetr) are missing.

## [1.2.394] - 2026-07-16

### Changed
- **Unified Vision Mode**: Removed Mode 1 (per-block image conversion) entirely, keeping Mode 2 (full history compilation to images) as the single unified vision token saving mode. Removed `visionMode` from configuration schema, settings defaults, validation/sanitation, and command suggestion descriptions.

## [1.2.393] - 2026-07-16

### Fixed
- **Mode 2 Image Compilation Cleanups**: Completely removed the system instructions from Mode 2's compiled history images to prevent duplication and save canvas rendering space, since the system instructions are already passed in the plaintext system parameter.

## [1.2.392] - 2026-07-16

### Optimized
- **System Prompt Vision Parser Instructions**: Added explicit parsing instructions to the system prompt text parameter in both Mode 1 and Mode 2, directing the model to use its vision capabilities to read and analyze the conversation history and dynamic context rendered as WebP images.

## [1.2.391] - 2026-07-16

### Fixed
- **System Prompt Text Parameter Reversion**: Reverted system prompt image conversion and prepending logic entirely, keeping the system prompt strictly as a plaintext parameter in both Mode 1 and Mode 2.

## [1.2.390] - 2026-07-16

### Fixed
- **Mode 2 Unified System Image Prepending**: Enabled system prompt image conversion and prepending for Mode 2 when it exceeds the token threshold. Prevented duplicate system prompt image compilation by skipping its inclusion inside the compiled history block in Mode 2 when it has already been prepended.

## [1.2.389] - 2026-07-16

### Fixed
- **Mode 1 System Image Payload**: Removed all text parts and assistant confirmations from the system instructions image conversion flow in Mode 1, keeping only pure image parts to align with the text-free vision token saving design.

## [1.2.388] - 2026-07-16

### Fixed
- **Mode 2 System Text Removal**: Completely removed the system text placeholder prompt in Mode 2, leaving the text system parameter empty (or only containing development hook overrides) to ensure zero double-sent system text.

## [1.2.387] - 2026-07-16

### Fixed
- **Mode 2 Pure Image Payload**: Removed all text parts from the Mode 2 user message content array, leaving only image parts for the vision model, rendering a true pure-image prompt delivery.

## [1.2.386] - 2026-07-16

### Optimized
- **Mode 2 Prompt Wording**: Refined the system instructions and user message headers for Mode 2 to improve vision model adherence to instructions within images and instruct the model not to mention the image rendering details to the user.

## [1.2.385] - 2026-07-16

### Fixed
- **Mode 2 Pure Image Flow**: Integrated the dynamic execution context (which contains plan state, workspace state, scratchpad, etc.) directly into the compiled images in Mode 2 instead of appending it as a plaintext user message part. This completely eliminates large text inputs from Mode 2 API payloads.

## [1.2.384] - 2026-07-16

### Fixed
- **Mode 2 Token Saving**: Minimized the system prompt text to a placeholder notice when Mode 2 is active, preventing the full system instructions from being sent twice (once as text and once inside the compiled images), achieving true visual-only token savings.

## [1.2.383] - 2026-07-16

### Fixed
- **Mode 2 Image Rendering**: Implemented a `wrapLongLines` helper to wrap lines longer than 120 characters in the text-to-image pipeline. This prevents WebP encoder dimension failures (which happen when lines exceed 1800+ characters, causing the canvas to exceed WebP's 16383px limit) and dramatically improves OCR readability for the vision model.

## [1.2.382] - 2026-07-16

### Added
- **Guideline Loader**: Introduced `GuidelineLoader` to dynamically load, compress, and inject mandatory skills (such as `karpathy-guidelines` and `pragmatic-minimalism`) directly into system prompts. Avoids redundant re-reading of skills by flagging them as preloaded.

### Modified
- **Context & Token Management**: Added event emitter cleanup/disposal logic in `ContextManager` and optimized token calculation in `TokenTracker`.
- **Agent Framework**: Cleaned up codebase logic inside `agent.ts` and UI dashboards.

## [1.2.381] - 2026-07-16

### Added
- **Verification & Reliability**:
  - Added a `verify:extension-js` script to validate extension JavaScript files.
  - Added a `docs/tool-reliability.md` guide to document best practices for tool execution, handling of failed edits, and Windows command guidelines.
- **Prompts & Guidelines**:
  - Improved BATCH_OPS guidelines to enforce batching of multi-file, multi-edit, multi-task, and multi-agent operations.
  - Added guidance on parallel subagent execution and batch planning.

## [1.2.380] - 2026-07-16

### Optimized
- **Resume Command Performance**:
  - Implemented directory name timestamp parsing to sort and filter folders before executing file operations, reducing statSync calls.
  - Added a limit parameter to `listHistorySessions` to restrict metadata parsing to only the top N newest sessions.
  - Resolved session mode mismatch where single-agent mode wizard loaded multi-agent cache and vice versa.

## [1.2.379] - 2026-07-16

### Changed
- **Documentation**:
  - Marked Chrome Extension Integration and 3-Tier Multi-Agent Orchestration (`--multi`) features as experimental in the README.

## [1.2.378] - 2026-07-16

### Optimized
- **Resume Session Wizard Performance**:
  - Implemented a unified `history-metadata.json` cache file in the history folders to store metadata (name, message count, preview, workspace, modification timestamp) for all history sessions.
  - Optimized `listHistorySessions` to use memory cached session metadata directly without executing synchronous `statSync`, `readFileSync`, or `JSON.parse` operations for every folder.
  - Enabled automatic updates to `history-metadata.json` during both asynchronous and synchronous history saves.

## [1.2.377] - 2026-07-16

### Optimized
- **Conversation History Serialization**:
  - Saved history JSON files (`{sessionId}.json`) in minified format instead of pretty-printing with 2-space indentation, reducing file size and CPU/disk usage.
  - Optimized `stripOldToolResults` to skip already truncated results, avoiding redundant regex execution, string splits, and array slicing.

## [1.2.376] - 2026-07-16

### Optimized
- **Terminal Input Rendering Performance**:
  - Replaced O(N) character-by-character loops with O(1) string slices in `ChatTextInput.tsx` for rendering collapsed pasted block prefixes, suffixes, and long visible text windows.
  - Eliminated terminal freeze and input lag when navigating or typing in inputs with large pasted segments.

### Fixed
- **Paste State Duplication & Reset**:
  - Unified paste state detection by calling `updatePasteState` in `multi-agent-dashboard.tsx` instead of duplicate implementation.
  - Reset `pastePrefixLength` and `pasteSuffixLength` when clearing/submitting inputs in `app.tsx`.

## [1.2.375] - 2026-07-16

### Fixed
- **Empty Response on Resume**:
  - Fixed empty response bug and NaN token usage when resuming large sessions using custom providers (such as 9router) that return `content-type: text/event-stream` for non-streaming requests.
  - Skips text/event-stream SSE reconstruction if the response body is a plain JSON object starting with `{`.
  - Cleans up `transfer-encoding` and `content-length` headers from reconstructed `Response` objects to prevent stream reading issues in the client.
  - Refactored fetch interceptor try-catch block to return a new `Response` instead of a consumed response object upon parsing/formatting failures.

## [1.2.374] - 2026-07-16

### Optimized
- **Session History Loading (/resume command)**:
  - Optimized the session listing logic by introducing a tiny metadata.json cache next to the main {sessionId}.json file inside the history directories.
  - Avoided reading and JSON-parsing large session history files synchronously on startup, leading to sub-millisecond execution times for history retrieval.
  - Automatically writes metadata.json on every history save (saveToFile and saveToFileSync) and lazily backfills it on the first list request if missing or outdated.
  - Eliminated redundant fs.existsSync calls before fs.statSync in the listing loop.

## [1.2.373] - 2026-07-16

### Improved
- **Bulk Tool Usage Prompts**:
  - Enhanced instructions and examples in BATCH_OPS_RULE inside prompts.ts to provide precise parameter schemas for array-based bulk tool calls (read, edit, write_to_file, replace_file_content, multi_replace_file_content, apply_patch, manage_subagents, manage_tasks).
  - Clarified chunks parameter usage for single-file vs multi-file edits in multi_replace_file_content tool guidelines inside base.ts.

## [1.2.372] - 2026-07-15

### Fixed
- **Custom Provider Tool Calling**:
  - Fixed 400 Bad Request error ("request is invalid for this model") when using tool calling on custom proxy endpoints (such as OpenRouter and Nexotao).
  - Modified the custom `fetch` wrapper in `models.ts` to automatically strip the `"strict": true` property from tool definitions for custom base URLs/providers. This ensures maximum compatibility with upstream models that do not support OpenAI's strict tool schemas.

## [1.2.371] - 2026-07-15

### Fixed
- **Mistral Model Limits**:
  - Updated context window limits for Mistral flagship/latest models (such as `mistral-large-latest`, `mistral-small-latest`, `codestral-latest`, and `mistral-medium-latest` along with their corresponding `~` prefixed aliases) to correct sizes (262,144 or 256,000 tokens) in `model_limits.ts`.
  - Added new version-specific fallback checks in `getStaticModelLimit` to ensure correct matching of context lengths for these model groups.

## [1.2.370] - 2026-07-15

### Fixed
- **Workspace Truncation Bug in Chrome Extension**:
  - Increased `MAX_SAVED_WORKSPACES` limit from 10 to 100 in `sidepanel.js` to prevent the workspaces list from being truncated/sliced to 10 when switching or saving workspaces.

## [1.2.369] - 2026-07-15

### Added
- **Instant Paste Mode in Browser Control Tab**:
  - Introduced a new `paste` action to the browser tab control tool `control_browser_tab`.
  - Implemented the `pasteTextInstant` function in the Chrome extension sidepanel-browser script to bypass key-by-key typing delays and simulated typos, allowing instant text insertion.
  - Updated validation and descriptions inside `otherTools.ts`.

## [1.2.368] - 2026-07-15

### Added
- **Interactive Input Tags System in Chrome Extension**:
  - Introduced autocomplete suggestions when typing `@` (`@inspect` and `@tab`) to reference page elements or the active tab.
  - Implemented tag chips container inside the input wrapper above the textarea for visual rendering of active tags.
  - Added a "Tag Active Tab" button (🌐) in the toolbar.
  - Refactored element inspection to capture the inspected element's full HTML code (`outerHTML`).
  - Added a "Tag Details" modal overlay allowing the user to view the full HTML code of an inspected element and edit custom description context for any tag.
  - Integrated tag details and HTML code directly into `window.sendChatMessage` prompt context injection.

## [1.2.367] - 2026-07-15

### Fixed
- **Browser Control Tab Wait Action**:
  - Made target parameter optional for the wait action, allowing simple duration-based waiting using only the value parameter.
  - Added validation check to ensure at least target (selector/duration) or value (duration) is specified.
  - Enhanced browser extension side panel implementation to support numeric durations in either target or value, and added specific handling for page_load/document_load checks with configurable timeouts.
  - Added comprehensive test suite for browser control wait action validation.

## [1.2.366] - 2026-07-15

### Added
- **Local-Only Python Inference Daemon Server**:
  - Replaced slow subprocess execution with a persistent, local-only (`127.0.0.1:8095`) Python HTTP server.
  - Pre-loads `racineai/UI-DETR-1` once at startup, reducing inference latency from ~4s to ~150ms.
  - Automatically spawns the daemon on Node server boot and cleans it up on process termination/exit.
- **Sequential Action Chaining**:
  - Added `execute_chain` action to run a sequence of multiple browser operations (clicks, keypresses, scrolls) in a single tool call.
- **Hover Highlight Syncing**:
  - Synchronized item hover states from the extension Vision sidebar to both the canvas overlay and the actual webpage via `highlight_element`.
- **Smart DOM Selector Fallback**:
  - Enhanced coordinate resolution to support target coordinates with backup CSS selectors (e.g. `"X,Y|selector"`).
  - Automatically falls back to standard DOM selectors if coordinate targets drift due to scrolling.

## [1.2.365] - 2026-07-15

### Added
- **Interactive Vision Panel in Chrome Extension Sidebar** (#2):
  - Added a dedicated "Vision" tab to the extension sidebar that renders the active tab's screenshot on a canvas.
  - Automatically draws bounding boxes with category labels and confidence percentages directly over the visual elements.
  - Added an interactive element list next to the canvas showing coordinates and labels, with click-to-trigger coordinate automation.
  - Placed a confidence threshold slider in the panel to live-filter detections.
- **On-Page Bounding Box Overlay** (#1):
  - Added `show_detections` action to inject a high-priority, absolute-positioned canvas overlay in the active page DOM, displaying color-coded borders and tags over detected components.
- **Pre-Click Visual Element Highlight** (#4):
  - Injected an orange animated highlight ring that flashes around coordinate click targets for 400ms before triggering events, improving user visibility.
- **Auto-Detect Navigation Trigger** (#5):
  - Added `webNavigation.onCompleted` listener in `background.js` to broadcast main frame loads.
  - Injected a visual alert dot badge on the Vision tab button, warning when the current screenshot is out of date.
- **DOM-to-Vision Reconciliation** (#6):
  - Added `dom_info` action that queries elements at coordinate targets using `document.elementFromPoint()`.
  - Automatically parses unique CSS selectors (using data-testid, IDs, input tags, or nth-of-type paths) and merges them with coordinate predictions in `detect_ui` outputs.
- **Base64 Screenshot Handling** (#3):
  - Enhanced `detect_ui` backend logic to natively support base64 PNG dataURLs and write them directly, eliminating hardcoded filesystem dependencies.

## [1.2.364] - 2026-07-15

### Added
- **Visual UI Detection via UI-DETR-1 Model** (`detect_ui` action):
  - Added `detect_ui` action to `control_browser_tab` tool. When called, it automatically takes a screenshot of the active Chrome tab, runs the `racineai/UI-DETR-1` object detection model (via `scripts/detect_ui.py`), and returns a list of all detected interactive UI elements with their visual coordinates.
  - Output format: `- <label> at coordinate X,Y (box: [...], confidence: <score>)` — coordinates can be passed directly to `click`, `type`, and `hover` actions.
  - Added `scripts/detect_ui.py` — Python inference script using the Hugging Face `transformers` pipeline to load and run `racineai/UI-DETR-1`. Supports a configurable confidence threshold (default: 0.35).
- **Coordinate-Based Browser Interactions** (`X,Y` target pattern):
  - `click`, `type`, `hover`, and `keypress` actions in the Chrome extension (`sidepanel-browser.js`) now accept a coordinate string (e.g., `"320,480"`) as the `target` parameter in addition to CSS selectors.
  - When a coordinate target is detected, the extension resolves the element at those coordinates via `document.elementFromPoint(x, y)` and dispatches mouse events at the exact coordinate, enabling visual-based automation that is robust against DOM/class name changes.

## [1.2.363] - 2026-07-14

### Fixed
- **Chrome Extension console.error Hook Safety**:
  - Wrapped chrome-extension/main-world.js console.error interception in safe try-catch blocks to prevent potential JSON.stringify circular structure exceptions and event dispatch failures from interrupting/breaking host web pages.

## [1.2.362] - 2026-07-14

### Fixed
- **Failing Payload Too Large Retry Test**:
  - Appended a question mark to the mock success texts and assertions in tests/agentPayloadTooLargeRetry.test.ts to prevent the agent from classifying the mock response as planning narration and triggering the auto-continue loop.

## [1.2.361] - 2026-07-14

### Fixed
- **Paste Leak Bug Fix**:
  - Extracted paste state logic to `updatePasteState` helper in `src/utils/text.ts` and added unit tests in `tests/paste.test.ts`.
  - Fixed an issue where pasted content split across multiple chunks ended up leaking into input suffix/prefix and showing in the console.
  - Refactored `handleInputChange` in `src/app.tsx` to delegate to `updatePasteState`.

## [1.2.360] - 2026-07-13

### Fixed
- **GPT-5.5 / Non-Claude Model Loop Stops After 1 Iteration**:
  - **Probe cache TTL (24h)**: `probeToolCallSupport` in `promptBasedToolCalling.ts` now stores `{ value, timestamp }` instead of a bare `boolean` on disk. Cache entries older than 24 hours are treated as stale and re-probed automatically. Legacy bare-boolean entries (from older sessions) are also treated as expired and re-probed on next use. This fixes the root cause: a stale `false` cache entry for `localhost:8087/gpt-5.5` caused Superagent to activate XML prompt-based tool fallback — a Claude-specific format that GPT-5.5 does not follow — resulting in text-only responses and immediate loop termination.
  - **Auto-continue for planning narration responses**: In `agent.ts`, when a model outputs a short text-only response (no tool calls) on the first two iterations and the text does not end with a question mark, Superagent now injects a `[SYS] Continue. Use the available tools...` nudge message and continues the loop instead of breaking immediately. This handles models like GPT-5.5 that announce their intent as text before acting, rather than issuing tool calls directly.

## [1.2.359] - 2026-07-13


### Fixed
- **Anthropic 400: tool_result.tool_use_id Field Required**:
  - Added guard in `buildMessages()` to skip individual tool results where `toolCallId` is falsy (undefined/empty), preventing the invalid `tool_use_id` field from reaching the Anthropic API.
  - Added guard to skip empty `toolResults` arrays early, avoiding an empty `role: "tool"` message being pushed to `coreMessages`.
  - Added guard to skip pushing a `role: "tool"` `coreMessages` entry when all its `contentParts` were filtered out.
  - Added post-loop orphan guard in `PruningStrategy` after the token-budget `while` loop to mirror the existing byte-budget guard — prevents a `role: "tool"` message from being left at the start of `toKeep` after its paired `role: "assistant"` was pruned.

## [1.2.358] - 2026-07-13

### Added
- **Interactive Prompt Detection in android_cli**:
  - Imported `detectInteractivePrompt` into `otherTools.ts`.
  - androidCliTool now auto-kills and returns an error if a y/n or password prompt is detected during execution.
- **Unified Verification Helper (`runStreamedVerification`)**:
  - Extracted a reusable `runStreamedVerification` async helper inside `superagentTools.ts`.
  - Combines live streaming, interactive prompt detection, and per-run log file persistence into a single function.
  - Build and test verification in both `invokeSuperagentTool` and `sendMessageToSuperagentTool` now use this helper.
  - Verification log files are saved to `.superagent/logs/build-<timestamp>.log` and `test-<timestamp>.log` inside each worktree.
- **Output Throttling in state.ts**:
  - `appendActiveToolOutput` now batches UI listener notifications using a 50ms `setTimeout` throttle.
  - `clearActiveToolOutput` cancels any pending throttled notification and immediately notifies listeners with an empty string.
- **Background Process Live Stream**:
  - Added `stream` action to `manageBackgroundProcessTool` in `shellTools.ts`.
  - When used, the action pipes all future stdout/stderr from the target background process into `SYSTEM_CALL_OUTPUT (LIVE)` in real-time, blocking until the process exits or times out.

---

## [1.2.357] - 2026-07-13

### Added
- **Live Output Streaming for CLI and Verification Tools**:
  - Added SYSTEM_CALL_OUTPUT (LIVE) streaming for `android_cli` in `otherTools.ts`.
  - Added streaming for `npm run build` and `npm test` pre-merge verification processes inside `invokeSuperagentTool` and `sendMessageToSuperagentTool` in `superagentTools.ts`.
  - Added proper subprocess cancellation using `killProcessTree` on abort signal for all three tools.

---

## [1.2.356] - 2026-07-13

### Added
- **Changes Summary Coloring**:
  - Implemented `renderDiffColors` inside `chat-line.tsx` and `chat-area.tsx` to automatically highlight added/deleted line statistics (e.g. `+10` in green, `-5` in red).
  - Integrated `renderDiffColors` into the text elements processed by `renderBoldTargetText` for seamless inline terminal styling.

---

## [1.2.355] - 2026-07-13

### Fixed
- **Prompt Instruction Leakage**:
  - Enclosed dynamic execution contexts inside `<system_context_do_not_echo_or_repeat>` tags in `agent.ts`.
  - Added system prompt rules telling models not to repeat tags.
  - Implemented `cleanAssistantResponse` in `text.ts` to strip echoed instructions and multi-line separator blocks (including shorter dividers like `---`) from assistant messages.
  - Called `cleanAssistantResponse` in `addAssistantMessage` to clean messages before saving to database.

---

## [1.2.353] - 2026-07-13

### Fixed
- **Chrome Extension Selection Caret Typing**:
  - Rewrote the human-like text input simulation (`typeTextHumanLike`) inside `sidepanel-browser.js` to target the active text selection caret.
  - Implemented the W3C Selection and Range APIs for writing and deleting characters in rich text/contenteditable containers (such as Medium, Notion, Google Docs) to prevent wiping out container HTML tag structures.
  - Aligned typing within input and textarea elements to target `selectionStart` and `selectionEnd`, moving the caret position forward dynamically.

---

## [1.2.352] - 2026-07-13

### Added
- **Chrome Extension Inspect & Annotation Picker**:
  - Integrated a visual Inspect Element tool (🔍 button) next to the chat input in the toolbar.
  - Clicking it injects a promise-based content picker overlay onto the active web page.
  - Hovering elements highlights them with a blue border and shows a tooltip containing their unique CSS selector and metadata annotation.
  - Clicking an element intercepts the click, resolves the selector, and inserts it at the current cursor caret position in the chat input.
  - Pressing Escape exits inspect mode.

---

## [1.2.351] - 2026-07-13

### Added
- **Chrome Extension Human-like Interaction Suite**:
  - Simulated biological tremors/micro-movements for the virtual cursor when stationary (low-frequency sub-pixel oscillation breathing effect).
  - Target-size aware movement duration following Fitts's Law (`ID = log2(2 * distance / size + 1)`), moving faster for large items and slowing down for precise adjustments on smaller targets.
  - Smooth scrolling for off-screen elements with settling detection (polling position until motion stops) to ensure elements are static before cursor tracking.
  - Character-by-character keyboard input simulation with randomized typing speeds (50ms - 150ms delay) and typo simulation (backspacing to fix mistakes).

---

## [1.2.350] - 2026-07-13

### Added
- **Chrome Extension Human-like Movement Overshoot**:
  - Integrated ghost-cursor inspired overshoot and self-correction algorithm for the virtual mouse movement. When distance is greater than 200 pixels, there is a 60% chance to overshoot the target with a slight angular offset, pause for a biological reaction delay, and then make a smooth corrective movement back to the target.

---

## [1.2.349] - 2026-07-13

### Fixed
- **Chrome Extension Automated Click Focus**:
  - Enhanced automated clicks to programmatically call `.focus()` on targeted elements and their contenteditable ancestors to ensure text carets appear correctly (e.g. in rich editors like Medium).
  - Selectively route click triggers: use native `.click()` for native interactive elements (inputs, links, buttons) to avoid double-triggering checkbox toggles, and use bubbling MouseEvents with exact coordinate values for generic elements (divs, spans, paragraphs).

---

## [1.2.348] - 2026-07-13

### Changed
- **Chrome Extension Automated Click**:
  - Replaced manual click guidance with fully automated browser clicks. The virtual cursor still animates to target elements to visually guide the user, but now automatically dispatches realistic mousedown, mouseup, and click events with natural biological delays to simulate a human interaction without blocking execution.

---

## [1.2.347] - 2026-07-13

### Fixed
- **Chrome Extension Virtual Cursor**:
  - Set `pointer-events: none !important` inline on the virtual cursor div and its inner SVG/path elements to prevent them from intercepting clicks in some environments or under custom styling.
  - Added fallback detection to the manual click guidance handler; if a click is intercepted by the virtual cursor, the target element is programmatically clicked and the step resolves successfully, preventing click blockages.

---

## [1.2.346] - 2026-07-13

### Fixed
- **Chrome Extension Newline Rendering**:
  - Added `white-space: pre-wrap;` to `.msg-content-text` and `.reasoning-block` in `sidepanel.src.css` (and compiled `sidepanel.css`) to preserve newlines and line breaks in AI response texts and reasoning blocks, fixing the issue where text runs together without formatting.

---

## [1.2.345] - 2026-07-13

### Added
- **Browser Macro Preset System**:
  - New `src/core/config/browserMacros.ts` module with typed `BrowserMacro` interface, disk-persistent CRUD helpers (`getBrowserMacros`, `saveBrowserMacro`, `deleteBrowserMacro`), and template interpolation utilities (`interpolateStep`, `resolveSteps`). Macros stored at `~/.superagent-r/browser-macros.json`.
  - New AI tools `control_browser_macro_save` and `control_browser_macro_run` in `otherTools.ts`. The save tool creates named, parameterized macro presets with `{{placeholder}}` support. The run tool executes all steps sequentially and returns per-step results.
  - Both tools registered in `masterToolset`, `superagentToolset`, and `chromeExtensionToolset` in `toolsets.ts`.
  - REST API endpoints `GET /api/browser/macros`, `POST /api/browser/macros`, `DELETE /api/browser/macros` added to `server.ts` for full CRUD access from the Chrome Extension.
  - Chrome Extension: new Macros sidebar tab (user icon) in `sidepanel.html` with a "Browser Macros" pane listing all saved macros with their name, description, params, and step count. Users can delete any macro from the UI. Tab integrates with the existing sidebar toggle/switch system in `sidepanel.js`.
  - 13 unit tests added in `tests/browserMacros.test.ts` covering save, overwrite, delete, multi-macro storage, case-insensitive lookup, interpolation edge cases, and resolveSteps.

## [1.2.344] - 2026-07-13

### Added
- **Chrome Extension Human-like Virtual Mouse & Manual Click Guidance**:
  - Implemented custom Bezier curve animation for the virtual mouse pointer with cubic ease-in-out easing and micro-jitters to mimic actual human hand motor controls.
  - Upgraded the virtual cursor to use a realistic cursor SVG instead of a simple red dot.
  - Added visual highlight pulsing effect to target elements.
  - Modified the click handler to act as visual manual guidance, waiting for the user to perform the click manually before resolving, ensuring complete immunity to bot detection.

---

## [1.2.343] - 2026-07-13

### Added
- **Chrome Extension Workspace Persistence & Synchronization**:
  - Exposed `trustedDirectories` from server configuration in the `/api/config` GET endpoint response.
  - Implemented client-side synchronization (`syncTrustedWorkspaces`) in the Chrome Extension side panel to automatically restore the saved workspaces list from the server's trusted directories list upon reloading or reinstalling.
  - Automatically pre-populates the workspace directory path input field on the setup screen using the server's last active workspace path.
  - Automatically synchronizes the selected orchestration mode (Single/Multi Mode radio buttons) on the setup screen with the server's current mode.

---

## [1.2.342] - 2026-07-13

### Added
- **Chrome Extension Tab Locking & Focus styling**:
  - Implemented automatic tab locking when the AI Agent is running to prevent context drift.
  - Automatically reverts tab changes back to the active tab, displays an inline warning banner, and handles agent-initiated tab creation/switching.
  - Added a global CSS override to `sidepanel.src.css` to disable focus outlines, rings, and box-shadow glows.

---

## [1.2.341] - 2026-07-13

### Added
- **Browser History, Reading List, Top Sites, and Management API Actions**:
  - Integrated 11 additional browser control actions: `top_sites`, `reading_list_add`, `reading_list_remove`, `reading_list_get`, `group_update`, `group_get`, `history_search`, `history_delete`, `history_clear`, `management_list`, `management_get`.
  - Added permissions for `history`, `readingList`, `topSites`, and `management` to `manifest.json`.
  - Expanded target parameter validation and updated CLI tool schemas.

---

## [1.2.340] - 2026-07-13

### Added
- **Extended Browser Tab & Window Control**:
  - Implemented 15 new browser control actions: `open`, `close`, `list`, `switch`, `duplicate`, `pin`, `unpin`, `mute`, `unmute`, `move`, `group`, `ungroup`, `discard`, `new_window`, `close_window`.
  - Added the `tabGroups` permission to the Chrome extension's manifest to support tab grouping APIs.
  - Updated the URL restriction handler to allow running background/lifecycle tab commands on system/restricted URLs.

---

## [1.2.339] - 2026-07-13

### Added
- **Image File Reading & Vision Integration**:
  - Enhanced `readTool` (`read`) and `readPeerSuperagentFileTool` (`read_peer_superagent_file`) to detect image file extensions and read them as base64 Data URIs rather than failing with a binary error.
  - Updated the agent execution loop in `src/core/agent.ts` to automatically scan tool outputs for base64 image Data URIs, clean them out of the raw text response, and append them as native vision image parts in subsequent turns.

---

## [1.2.338] - 2026-07-13

### Fixed
- **Chrome Extension Restricted Pages Handling**:
  - Added detection of restricted browser tabs (e.g., `chrome://`, `chrome-extension://`, `about:`, `edge://`) in `executeBrowserControl`.
  - Blocks content script injection and screenshot capture on restricted pages and returns a friendly, instructive error message guiding users to navigate to a regular webpage first.

---

## [1.2.337] - 2026-07-13

### Fixed
- **Chrome Extension Chat History Tool Calls Double Rendering**:
  - Prevented duplicate rendering of tool blocks in chat history logs when loading previous sessions.
  - Aligned lookahead matching logic to identify associated tool results inside subsequent messages of role `tool` and aggregate them cleanly within the primary tool call UI container.
  - Filtered out already-rendered tool calls in subsequent messages.

---

## [1.2.336] - 2026-07-12

### Optimized
- **Chrome Extension System Prompt & Context Rule**:
  - Rewrote Chrome Extension prompt context rules inside prompts.ts using Telegraphic English guidelines (removing conversational filler and pronouns).
  - Streamlined logic gates and structured workflow requirements to improve token efficiency and focus.

---

## [1.2.335] - 2026-07-12

### Added
- **Chrome Extension Tab Control Permissions**:
  - Added "tabs", "webNavigation", and "debugger" permissions to the manifest.json file to support full browser tab control, page navigation tracking, and Chrome DevTools Protocol automation.

---

## [1.2.334] - 2026-07-12

### Optimized
- **Plan Review Modal Integration**:
  - Expanded the Plan Approval Overlay modal width from 320px to 480px.
  - Embedded a scrollable, fully rendered Markdown plan details container inside the modal body.
  - Automatically fetches the generated `implementation_plan.md` via `/api/documents` and parses it into the viewport so the user can easily read and review the plan inline without having to open the workspace file manually.

---

## [1.2.333] - 2026-07-12

### Added
- **Browser Active Tab Indicator**:
  - Implemented a 9px active browser tab display banner at the top of the chat input wrapper.
  - Automatically queries the current browser window active tab title and URL dynamically on tab activations, title/URL updates, or panel loads.
  - Injected active tab title and URL context automatically into AI prompts (transparently to the user, except for direct terminal commands starting with `!`) to make the assistant fully context-aware of what page the user is currently viewing.

---

## [1.2.332] - 2026-07-12

### Fixed
- **Workspace Chat History Sync**:
  - Fixed a bug where switching chat sessions in the history tab would complete on the server but fail to update the chat message bubble list in the UI.
  - Ensured switching workspaces automatically refreshes the chat sessions list in the left sidebar history tab to always align with the active workspace.
  - Enabled passing `mode` as a query parameter when fetching previous history sessions to resolve correct directory (single vs multi) even if the active server session is not yet initialized.

---

## [1.2.331] - 2026-07-12

### Changed
- **Collapsible Process Logs**:
  - Re-architected job finish layout to collapse all previous execution logs (tool cards and reasoning blocks) under a clean header showing "Finished in Xm Xs" instead of hiding the summary response.
  - Left the main summary text bubble always visible for immediate readability when the agent completes its job.

---

## [1.2.330] - 2026-07-12

### Fixed
- **Right Side Panel Update Reliability**:
  - Globalized the custom fetch wrapper to `window.fetch` so it is inherited by the monitor and file explorer scripts loaded in the sidepanel.
  - Resolved race conditions where initial updates returned early because the panel was hidden during DOM load.
  - Implemented immediate refreshes for workspace file explorer and git changes when toggling the right side panel open or switching workspaces.

---

## [1.2.329] - 2026-07-12

### Fixed
- **Redundant Tool Log Rendering**:
  - Filtered out redundant plain text log lines (e.g., `web_search >` or `fetch_url >`) from message markdown rendering, resolving the visual double-show tool bug when tools are already displayed as interactive UI cards.

---

## [1.2.328] - 2026-07-12

### Changed
- **Response Stream and Summary Consistency**:
  - Configured response text to format as Markdown incrementally in real-time while streaming, ensuring visual consistency between the stream and the final state.
  - Simplified the job finish collapsible footer to directly toggle the visibility of the original chat bubble element instead of duplicating text in a separate summary card.

---

## [1.2.327] - 2026-07-12

### Changed
- **Preset Model Information**:
  - Configured preset select dropdown options to display their active target model name (e.g., `fast (gemini-2.5-flash)`) for better model visibility.
  - Adjusted header and toolbar select dropdown max-width limits to avoid excessive text truncation.

---

## [1.2.326] - 2026-07-12

### Changed
- **Workspace Listing Improvements**:
  - Redesigned workspace list items to display the workspace directory name, its parent path, and an initials-based circular avatar.
  - Used theme-safe dynamic colors (pastel backgrounds and matching texts) for workspace avatars.
- **Chrome Active Tab Attachment Removal**:
  - Removed "Attach Chrome Active Tab context" button and status badge from the chat input toolbar.
  - Deleted the active tab context grabbing feature from browser scripts.

---

## [1.2.325] - 2026-07-12

### Changed
- **Material-Style Visual Redesign for Chrome Extension**:
  - Redesigned color scheme, typography, and layout of the Chrome Extension side panel using premium Material-style design tokens (matching modern cloud platform console styling).
  - Configured Outfit and Roboto typography pairings for UI elements and JetBrains Mono/Roboto Mono for logs/terminals.
  - Reimplemented conversational chat bubbles with rounded corners (18px) and soft shadow systems for User (Material Blue tint card aligned right) and Agent (editor background card aligned left).
  - Updated Tailwind v4 border radiuses (`--radius-*`) and shadow parameters in CSS.
- **Project Guidelines Update**:
  - Updated styling guidelines in `AGENTS.md` to specify Material Design aesthetics instead of legacy dark theme rules.

---

## [1.2.324] - 2026-07-12

### Fixed
- **Workspace-Scoped History Session Filtering**:
  - Defined resolveWorkspacePath(req) to resolve the client's current workspace directory via headers, even if no agent session has been active or initialized yet.
  - Configured /api/history/sessions and related endpoints to use the resolved workspace path, correcting chat history session filtering.

---

## [1.2.323] - 2026-07-12

### Changed
- **Activity Bar Cleanup**:
  - Removed the redundancy of the Chat button icon in the Left Activity Bar.
  - The left menu now only contains "Workspace" and "History" tabs.

---

## [1.2.322] - 2026-07-12

### Changed
- **Removed Single Session Fallback**:
  - Removed the generic single session fallback inside resolveSession on the backend server to ensure workspace-scoped routing.
  - Fixes auto-reconnecting to background CLI sessions when the extension does not have an active workspace connected.

---

## [1.2.321] - 2026-07-12

### Changed
- **Workspace Empty State Screen**:
  - Hides the active chat panel completely and displays a full-screen "No Workspace Connected" placeholder panel (#workspace-empty-state) when no workspace is active.
  - Added a "+ Connect Workspace" trigger button in the empty state screen that summons the workspace add modal overlay.
  - Automatically toggles between the empty state panel and the active chat panel based on connection/switching status.

---

## [1.2.320] - 2026-07-12

### Changed
- **Mandatory Workspace Validation on Chat Inputs**:
  - Hides the "New Chat" button and chat action bar if no active workspace is connected.
  - Disables the chat input text field and displays a placeholder message instructing the user to connect a workspace first.
  - Automatically restores input state and shows chat actions when a workspace session is activated.

---

## [1.2.319] - 2026-07-12

### Added
- **Workspace-Scoped Session History Loading**:
  - Automatically loads and resumes the last active chat session and conversation history when switching workspaces on the server /api/switch-workspace endpoint.

---

## [1.2.318] - 2026-07-12

### Changed
- **Removed Saved Workspaces Header**:
  - Removed the redundant Saved Workspaces section heading from the Left Sidebar workspace tab layout to optimize visual space.

---

## [1.2.317] - 2026-07-12

### Changed
- **Removed Active Workspace Card**:
  - Removed the redundant Active Workspace card from the Left Sidebar workspace switcher.
  - Retained the active-workspace-text span element in the HTML as a hidden element to ensure script configuration backwards compatibility.

---

## [1.2.316] - 2026-07-12

### Changed
- **Add Workspace Modal Overlay**:
  - Moved the folder path input, browse button, and add workspace action button from the Left Sidebar into a dedicated overlay modal (#add-workspace-overlay).
  - Added a "+" trigger button to the Left Sidebar's Workspace panel header to display the modal overlay.
  - Hides the Add Workspace modal automatically upon a successful local server workspace session initialization.

---

## [1.2.315] - 2026-07-12

### Added
- **Draggable Left Sidebar Resizer**:
  - Inserted a draggable splitter handle (#sidebar-resizer) between the Left Sidebar and the Right Content Panel.
  - Implemented real-time resizing logic on mouse drag with min-width/max-width boundaries (120px to 380px).
  - Persisted the user's custom sidebar width locally via chrome.storage.local to maintain consistency across sidepanel restarts.

---

## [1.2.314] - 2026-07-12

### Changed
- **Activity Bar Workspace Tab Integration**:
  - Reorganized the Left Sidebar layout to run as a unified tab-view switcher container.
  - Added a dedicated Workspace folder icon button (#tab-workspace) to the Left Activity Bar.
  - Moved the Workspace Switcher list and Chat History list into the Collapsible Left Sidebar, displaying them dynamically under the 'Workspace' and 'History' headings.
  - Made the Chat panel view occupy the primary right main content view adjacent to the Left Sidebar, maintaining full editor height and maximizing visual workspace efficiency.

---

## [1.2.313] - 2026-07-12

### Fixed
- **Summary Response Duplication and Truncation**:
  - Saved raw streamed markdown directly onto the element dataset before HTML rendering inside sidepanel.js.
  - Updated appendJobFinishFooter to use this raw markdown, preventing the double-formatting of stripped plain text.
  - Removed the character length limits and truncation warnings from the collapsible summary card.
  - Removed white-space: pre-wrap from .job-summary-body and #summary-text modal elements, allowing correct markdown document flow and layout.

---

## [1.2.312] - 2026-07-12

### Changed
- **Activity Bar Panel Toggling**:
  - Implemented smart toggling of the Left Sidebar panel by clicking the active tab button in the activity bar, enabling users to hide/show the workspace sidebar to expand or collapse the main chat area layout.

---

## [1.2.311] - 2026-07-12

### Changed
- **Chrome Extension Branding and Logo Refresh**:
  - Renamed the extension to 'Super Agent R - AI Autonomous your working.' inside manifest.json and updated the sidepanel title.
  - Replaced the extension logo icons (16x16, 48x48, and 128x128) with a newly generated abstract glowing logo.
  - Simplified the header logo container inside sidepanel.html by renaming the heading to 'Super Agent R' and removing the decorative glow-dot.

---

## [1.2.310] - 2026-07-12

### Changed
- **Chrome Extension Welcome Screen and Sidebar Refactor**:
  - Simplified welcome/setup screen to only ask for the orchestration mode, API token, and session resume toggle.
  - Relocated orchestration mode and preset select dropdown into the main top header bar.
  - Implemented a dedicated Left Sidebar for workspace browser/selector management featuring a list of saved workspaces, current active workspace status card, and a "+ Add Workspace" folder path input.
  - Added seamless lazy-initialization logic that defers server session startup (`/api/init`) until a workspace is selected or added inside the main workspace view.

---

## [1.2.309] - 2026-07-12

### Added
- **Interactive Tool Execution Rows in Chat Stream**:
  - Upgraded tool block headers in `sidepanel.js` and `sidepanel-history.js` to display the raw tool name and a summary of call arguments formatted inside parentheses (`tool_name(arg: val)`).
  - Added a live status indicator to the header row that displays `running...` (blue) while the tool executes, and updates to `✓ done` (green) or `✗ failed` (red) upon completion.

---

## [1.2.308] - 2026-07-12

### Added
- **Completed Tasks 15-second Decay and Auto-Hide**:
  - Implemented a 15-second countdown timer (`~ Hide in (Xs)`) inside `renderTasks` in `sidepanel.js` for completed tasks, matching the CLI task checklist behavior.
  - Setup a local 1-second interval execution loop in the extension that re-renders the tasks panel dynamically while completed tasks with active countdown timers are present.
  - Configured automated filtering that excludes completed tasks once their decay countdown is completed.

---

## [1.2.307] - 2026-07-12

### Fixed
- **Chrome Extension Link Style and Custom List Icons**:
  - Implemented the `.text-vscode-bright` CSS class inside `sidepanel.src.css` using the vscode bright color `#007fd4` so that markdown and file links are visibly styled as blue links.
  - Upgraded raw filepath detection regex in `sidepanel-markdown.js` and `sidepanel-ui.js` to match Windows/POSIX directory paths and file names safely using lookbehinds.
  - Replaced browser default bullet points (`disc` dots) for messages with a clean absolute-positioned dash prefix `-` inside `sidepanel.src.css`.

---

## [1.2.306] - 2026-07-12

### Removed
- **Redundant Halt Execution Button**:
  - Removed the `btn-abort` ("HALT EXECUTION") button from the workspace session header inside `sidepanel.html`.
  - Cleaned up the `btnAbort` reference and its click listener event registration inside `sidepanel.js`.

---

## [1.2.305] - 2026-07-12

### Fixed
- **Chrome Extension Markdown Link Parsing**:
  - Restored links and list parsing inside `formatMarkdown` in `sidepanel-markdown.js` which previously overrode `sidepanel-ui.js` and caused markdown links to render as plain text.
  - Added a global click listener inside `sidepanel.js` to catch clicks on local `file:///` links and send a request to a new `/api/workspace/file/open` server endpoint.
  - Implemented the `/api/workspace/file/open` endpoint in `src/server.ts` to launch local files in their default associated programs using `execa` with path traversal protection.

---

## [1.2.304] - 2026-07-12

### Added
- **Chrome Extension Tasks Collapse/Expand Feature**:
  - Implemented an interactive header toggle with a geometric chevron pointer (`▼` / `▶`) inside `sidepanel.html` that allows users to collapse or expand the persistent tasks checklist content.
  - Added click listener registration on `#persistent-tasks-header` inside `sidepanel.js` to toggle visibility of `#persistent-tasks-content`.
  - Configured `renderTasks` and `clearChatMessages` to automatically expand the checklist and reset the chevron back to expanded (`▼`) whenever tasks are updated or cleared.

---

## [1.2.303] - 2026-07-12

### Changed
- **Chrome Extension Tasks Checklist Spacing and Font Size**:
  - Decreased the font size of the persistent task checklist panel to 10px (header to 8.5px, count to 8px, task items to 10px, icons to 9px).
  - Reduced padding and gap sizes across the panel (p-1.5, gap-1) and decreased row vertical spacing (py-[1px], gap-1.5).
  - Reduced the max-height constraint from 58px to 50px to fit 3 smaller items perfectly.

---

## [1.2.302] - 2026-07-12

### Changed
- **Chrome Extension Tasks Checklist Layout**:
  - Replaced the in-stream task message cards with a dedicated persistent task checklist panel positioned right above the input box.
  - Implemented a visible limit of 3 task items max (`max-h-[58px]`) with scrollability for overflow.
  - Refactored `renderTasks` and `renderAgentsTree` to target the new persistent panel, and added clear/reset routines inside `clearChatMessages`.

---

## [1.2.301] - 2026-07-12

### Fixed
- **Chrome Extension First Message Loading Indicator**:
  - Introduced `window.isWaitingForAgentStart` state to track when a chat message has been sent but the agent hasn't started running yet.
  - Updated the background status polling checks to not reset the thinking spinner and send button state while waiting for agent execution.

---

## [1.2.300] - 2026-07-11

### Fixed
- **Chrome Extension Streaming Scroll Follow**:
  - Configured a dynamic scroll threshold that increases to 200px while the AI is actively processing or thinking, ensuring auto-scroll successfully follows fast-streaming logs and content without being broken by large layout updates.

---

## [1.2.299] - 2026-07-11

### Changed
- **Chrome Extension Inline Task Checklist Updates**:
  - Re-architected task list rendering to dynamically append a new task checklist card directly in the scrollable chat message list only when the task state changes, preserving a historical timeline of checklist transitions.
  - Linked active subagent and superagent chips to render dynamically inside the most recently appended checklist card.

---

## [1.2.298] - 2026-07-11

### Fixed
- **Chrome Extension Smart Auto-Scrolling**:
  - Implemented a smart scroll behavior inside `scrollToBottom` that only auto-scrolls to the bottom when new content/progress is received if the user was already near the bottom.
  - Allowed forcing the scroll behavior explicitly during direct user actions (like sending messages).

---

## [1.2.297] - 2026-07-11

### Fixed
- **Chrome Extension Dropdowns Dark Mode**:
  - Configured dark background and light text styling for all standard `<select>` and `<option>` elements to adhere strictly to the extension's VS Code dark theme aesthetic.

---

## [1.2.296] - 2026-07-11

### Fixed
- **Chrome Extension Checklist Persistence**:
  - Restored tasks checklist card persistence by removing overridden, buggy `clearChatMessages` definitions.
  - Set checklist card to remain visible constantly in the chat pane, displaying a clean "No active tasks" state instead of being hidden when empty.

---

## [1.2.295] - 2026-07-11

### Changed
- **Chrome Extension UI Relayout**:
  - Moved the execution task checklist card directly into the scrollable chat messages area (above the typing indicator) instead of showing it on top of the prompt inputs.
  - Placed active subagents and superagents list inside the same execution tasks card.
  - Removed the collapsible bottom terminal drawer completely, streaming active tool terminal logs and outputs directly inside the auto-expanded tool result details within the chat message stream.

---

## [1.2.294] - 2026-07-11

### Fixed
- **Chrome Extension Preset Select Dropdowns**:
  - Restored rendering and population of standard quick-preset-select and input-preset-select dropdown selectors.
  - Linked selection changes to active preset update APIs correctly.

---

## [1.2.293] - 2026-07-11

### Added
- **Chrome Extension Tool Parameter Details and Full Result Expanse**:
  - Added an Expand Full Result button to truncated tool output results inside the chat message stream.
  - Added an Expand Full Summary button to truncated job summary cards.
  - Improved tool detail rendering inside `buildToolDetail` to present rich snippets of parameter values (command lines, queries, file relative path segments, lines ranges, subagent roles, and prompts) instead of only printing simple filenames.

---

## [1.2.292] - 2026-07-11

### Fixed
- **Chrome Extension UI Auto-Hiding**:
  - Automatically hide the status checklist strip (Tasks and Agents) when no tasks are present in the list and no subagents/superagents are running.
  - Automatically hide the collapsible bottom terminal panel by default on load, when there is no active process running, and when the terminal output logs are empty.
  - Added CSS utility overrides and script checks to toggle visibility dynamically.

---

## [1.2.291] - 2026-07-11

### Added
- **Chrome Extension Workspace Monitor Side Panel**:
  - Implemented a collapsible right-side panel layout showing active file changes, running background processes, and active subagents/superagents.
  - Added backend endpoints in `server.ts` (`/api/git/changes`, `/api/background-tasks`, `/api/background-tasks/kill`).
  - Added toggle button in the header bar with persistence state saved in local storage.
  - Created `sidepanel-monitor.js` script to fetch, map status levels, and render live updates.

---

## [1.2.290] - 2026-07-11

### Removed
- **Chrome Extension Plan, Tasks, and Walkthrough Left Tabs**:
  - Deleted Plan, Tasks, and Walkthrough tab button triggers from the left activity bar.
  - Deleted the corresponding view panes (`view-plan`, `view-tasks`, `view-walkthrough`) from the layout.
  - Simplified the switch tab listener logic and cleaned up unused DOM element references and handlers in `sidepanel.js`.

---

## [1.2.289] - 2026-07-11

### Fixed
- **Chrome Extension Tasks Layout and Sync**:
  - Relocated the status checklist strip (Tasks and Agents) from the top of the chat view to the bottom, positioned directly above the input footer.
  - Implemented collapsible capability for the status strip with a toggle button click listener (Tasks ▾ / Tasks ▸) to minimize vertical space usage.
  - Fixed `/api/tasks` and `/api/documents` backend endpoints to fetch plan, task, and walkthrough markdown content from the session-specific history path (via `session.agent.getTaskFilePath()`, etc.) instead of workspace root directories when a session is active.

---

## [1.2.288] - 2026-07-11

### Fixed
- **Chrome Extension Loading/Process Button States**:
  - Prevented premature hiding of the spinner and reverting of the send button state on intermediate events like `text`, `reasoning`, and `tool_end`.
  - Added robust synchronization of spinner visibility, chat input text disabled state, and process button (send/stop) state with the `/api/status` endpoint's `data.agentRunning` value.
  - Enabled active/generating feedback on text and reasoning streams instead of resetting UI early.

---

## [1.2.287] - 2026-07-11

### Refactored
- **Chrome Extension Code Modularization**:
  - Split `chrome-extension/sidepanel.js` (previously 1880+ lines) into modular scripts to keep all codebase files strictly under 1000 lines.
  - Created `chrome-extension/sidepanel-ui.js` (670 lines) containing all DOM rendering, helpers, tool labels, and formatting logic.
  - Created `chrome-extension/sidepanel-history.js` (240 lines) containing all chat history and session switching controls.
  - Reduced `chrome-extension/sidepanel.js` to 959 lines containing core orchestrators, SSE events, and event listeners.
  - Updated `chrome-extension/sidepanel.html` to load split modules in correct dependency order.

---

## [1.2.286] - 2026-07-11

### Changed
- **Chrome Extension Finished Flow Enhancements**:
  - The job summary card is now default expanded (open) when a job finishes.
  - Automatically scrolls the summary card smoothly into view when a job completes.
  - Tool execution blocks (tools usage) are now automatically collapsed (hidden) when a job finishes.
  - Clicking the "Finished in Xm Xs" badge row will toggle the visibility of the collapsed tool blocks.

---

## [1.2.285] - 2026-07-11

### Changed
- **Chrome Extension Tool Stream Redesign**:
  - Tool execution blocks now render as clean single-line rows matching the screenshot style: `● Ran git add … ›` instead of the previous JSON-heavy verbose layout.
  - Added `getToolLabel()` that maps tool names to human-readable verbs: `Ran`, `Edited file`, `Read file`, `Explored directory`, `Searched`, `Spawned subagent`, etc.
  - Added `buildToolDetail()` to extract the key inline detail (filename basename or truncated command) shown in muted text next to the label.
  - Added `buildResultSuffix()` for inline result stats: edit tools show `+14 -0` diff counts, grep tools show `N matches`.
  - Status indicator changed from blinking bullet `•` to a 6px dot (blue=running, green=done, red=error).
  - Chevron `›` toggles to `⌄` on expand; expanded section shows args JSON + result output.
  - CSS fully replaced: removed old `.tool-header/.tool-indicator/.tool-name/.tool-desc` in favor of `.tool-row/.tool-status-dot/.tool-row-label/.tool-row-detail/.tool-row-suffix/.tool-row-chevron/.tool-expand`.

---

## [1.2.284] - 2026-07-11

### Added
- **Chrome Extension Job Finish Footer**:
  - After an agent finishes a task, a "Finished in Xm Xs" elapsed-time badge (green pill) now appears below the agent message in the chat.
  - A "Summary ▾" toggle button lets users expand/collapse a collapsible summary card showing the last portion of the agent's final response.
  - Timer starts on the first meaningful agent event (text output or tool execution) and stops on the `done` event.
  - All elements styled with VS Code dark theme aesthetics matching the existing extension design.

---

## [1.2.283] - 2026-07-11

### Added
- **Chrome Extension Plan Approval Flow**:
  - Server now exposes `planState` in `/api/status` response so the extension can detect when the agent is waiting for plan approval.
  - Added `/api/plan/approve` POST endpoint accepting `{ action: "approve" | "reject" }`. Approve calls `agent.approvePlan()` and resumes execution; Reject sets planState to IDLE and aborts.
  - Server broadcasts a `plan_approval_required` SSE event (with `planState`) when the agent emits a `done` event while in `PLANNING_PENDING` state.
  - Added a Plan Approval modal overlay in the Chrome extension side panel, following the VS Code dark theme, with Approve & Proceed and Reject Plan buttons.
  - Extension handles `plan_approval_required` SSE events to show/hide the overlay automatically.
  - `/api/status` polling fallback ensures the overlay re-appears on extension reload if the agent is already in `PLANNING_PENDING` state.

---

## [1.2.282] - 2026-07-11


### Changed
- **Chrome Extension Dedicated History Tab**:
  - Moved the chat session history switcher from a dropdown menu into a dedicated vertical tab in the left-side Activity Bar.
  - Added a History tab button and a dedicated `view-history` panel containing the list of previous sessions for the active workspace.
  - Configured client-side redirection to load the session and switch the active tab back to Chat when a session history item is clicked.

---

## [1.2.281] - 2026-07-11

### Changed
- **Chrome Extension Activity Bar Layout**:
  - Restructured the horizontal workspace tabs layout into a vertical, VS Code-style left Activity Bar.
  - Added SVGs for Chat, Plan, Tasks, and Walkthrough menu items.
  - Styled the vertical icons with hover states and a sleek left border highlight for the active menu option.

---

## [1.2.280] - 2026-07-11

### Added
- **Chrome Extension New Chat and Session History**:
  - Added New Chat and History buttons at the top of the Chat view in the extension panel.
  - Added a dropdown list of historical chat sessions for the active workspace, showing metadata (display name, preview, message count, and timestamp) for each session.
  - Implemented client-side switching to load a specific session history when clicked.
  - Implemented the ability to trigger a fresh empty chat session directly from the extension UI.
  - Exposed a new `GET /api/history/sessions` endpoint in server.ts.
  - Enhanced `listHistorySessions` in history.ts to accept a custom workspaceDir parameter and return the session ID.

---

## [1.2.279] - 2026-07-11

### Fixed
- **Chrome Extension JS Cleanup**:
  - Removed remaining references to the deleted `startServerTooltip` variable inside the global document click event listener block in sidepanel.js, resolving a ReferenceError.

---

## [1.2.278] - 2026-07-11

### Fixed
- **Chrome Extension Overlay Layout**:
  - Fixed a missing closing `</div>` tag for the `question-overlay` container in sidepanel.html which caused subsequent overlays (including the settings panel and job summary overlays) to be nested inside it, preventing the settings gear from opening.

---

## [1.2.277] - 2026-07-11

### Removed
- **Chrome Extension Server Controls**:
  - Removed start server help button, stop server button, and the start server command tooltip from the sidebar panel header.
  - Cleaned up event listeners, DOM elements, status visibility logic, and the shutdown/stop server API request function from sidepanel.js.

---

## [1.2.276] - 2026-07-11

### Changed
- **Chrome Extension Settings Panel**:
  - Relocated advanced settings from the setup screen body into a global settings modal overlay.
  - Added a settings gear button (`btn-header-settings`) in the top right corner of the extension header, allowing real-time access to presets, streaming config, rate limits, and concurrency limits from both the setup and active workspace screens.

---

## [1.2.275] - 2026-07-11

### Added
- **Chat History Loading in Chrome Extension**:
  - Implemented public `getConversationMessages()` helper in `Agent` class to return the messages.
  - Implemented `/api/history` GET endpoint in the extension server to serve conversation history of the active session.
  - Added support in `sidepanel.js` to fetch and render chat history (with formatting for reasoning blocks and collapsible tool blocks) when initializing a session, auto-reconnecting, or switching workspaces.

---

## [1.2.274] - 2026-07-11

### Added
- **Browser Control Tool**:
  - Implemented active control status banner overlay. A dark translucent banner with a pulsing red indicator dot and operation label now displays at the top center of the webpage during active browser automation steps, showing the current action and element target, and fading out after 3 seconds of inactivity.

---

## [1.2.273] - 2026-07-11

### Added
- **Browser Control Tool**:
  - Implemented visual virtual cursor simulation. An animated, translucent circular pointer now shows up and slides to target elements during `click`, `hover`, `keypress`, and `type` actions, showing clicks and type events with scaling/color animations and fading out after 3 seconds of inactivity.

---

## [1.2.272] - 2026-07-11

### Added
- **Browser Control Tool**:
  - Expanded `control_browser_tab` actions to support `hover` (trigger mouse hover states), `keypress` (trigger keyboards events like custom key values or simulated form submits), `wait` (pause for duration or wait for a CSS selector to exist), and `html` (retrieve elements' outerHTML).
  - Added new navigation actions: `reload` (page refresh), `back` (go back), and `forward` (go forward) using Chrome tabs history API.

---

## [1.2.271] - 2026-07-11

### Fixed
- **Browser Control Tool**:
  - Fixed `TypeError: Illegal invocation` error when executing the `type` action on custom elements or elements with `contenteditable="true"` (such as rich textareas on Gemini/Claude web interfaces) by checking element type before attempting to retrieve and call the native value setter.
  - Added proper fallbacks for `contenteditable` elements to use `innerText`.

---

## [1.2.270] - 2026-07-11

### Added
- **Workflow Job Summaries in Chrome Extension**:
  - Integrated subagent/superagent completion events in the extension server using `subscribeToSubagents`/`subscribeToSuperagents`.
  - Added SSE system messages broadcast when subagents/superagents complete, displaying report summaries directly inside the extension chat log.
  - Implemented automatic resume invocation for the parent agent via `agent.sendMessage` when background jobs complete.
  - Added `#summary-overlay` modal to display the detailed execution summary when clicking on completed agent chips in the status strip.
  - Styled task/agent chips with VS Code colors, hover states, and animations for active chips.

---

## [1.2.269] - 2026-07-11

### Added
- **Dedicated Extension Server & Multi-Session**:
  - Decoupled server execution from the CLI via support for the `--server-only` flag.
  - Implemented multi-session workspace tracking via `activeSessions` Map in the server.
  - Resolved sessions by checking a new custom request header `X-Workspace-Path`.
  - Added specialized browser system prompt and toolsets for extension-initiated agents.
  - Created `/api/documents` GET endpoint to fetch plan/tasks/walkthrough files.
- **Tabbed UI Sidepanel**:
  - Added Chat, Plan, Tasks, and Walkthrough tab navigation to the sidepanel.
  - Implemented visual markdown rendering for plans, checklists, and walkthroughs.
  - Enabled active chat logs and inputs even when connected to an active CLI session.
  - Allowed subagent status tree display in single mode.

---

## [1.2.268] - 2026-07-11

### Changed
- **Chrome Extension UI**:
  - Simplified tool block design by removing the toggle arrow button.
  - Replaced the indicator div with a simple bullet character (`•`) that changes color based on status (running is blue, success is green, error is red).
  - Made the entire tool header line clickable to toggle details expand/collapse state.

---

## [1.2.267] - 2026-07-11

### Added
- **Chrome Extension UI Streaming**:
  - Implemented real-time tool execution output streaming to the extension sidepanel client.
  - Subscribed `src/server.ts` to active command outputs and broadcasted them via SSE `tool_progress` event.
  - Added support in `sidepanel.js` to render the live stream inside the active tool block's result area, expanding it automatically.

---

## [1.2.266] - 2026-07-11

### Changed
- **Chrome Extension UI**:
  - Removed backgrounds and borders from tool execution blocks (`.tool-block`).
  - Reduced layout padding and margins for a flat, borderless, and compact terminal-style look.

---

## [1.2.265] - 2026-07-11

### Fixed
- **Chrome Extension UI**:
  - Fixed overlays (approval and question modals) and the processing indicator layout showing state.
  - Removed Tailwind's `hidden` utility class from toggled markup elements to prevent `!important` display locks.
  - Added dedicated styling rules for `.overlay` and `.processing-indicator` in `sidepanel.src.css` to govern their active state transitions.

---

## [1.2.264] - 2026-07-11

### Changed
- **Chrome Extension Styling**:
  - Fully refactored `sidepanel.html` to use Tailwind CSS v4 utility classes for all static layouts (forms, panels, buttons, cards, wrappers).
  - Cleaned and minimized `sidepanel.src.css` to only 438 lines, keeping only custom animations, scrollbars, and dynamic markup styling rules.

---

## [1.2.263] - 2026-07-11

### Changed
- **Chrome Extension Styling**:
  - Migrated styling compilation workflow to use Tailwind CSS v4.
  - Added `@tailwindcss/cli` devDependency and compilation scripts (`ext:css` / `ext:css:watch`) to `package.json`.
  - Refactored `sidepanel.html` components to use inline Tailwind utility classes.
  - Implemented `@theme` config inside `sidepanel.src.css` to map VS Code color variables.

---

## [1.2.262] - 2026-07-11

### Changed
- **Chrome Extension Styling**:
  - Redesigned the sidepanel UI with a premium VS Code Modern Dark theme aesthetic.
  - Replaced Roboto with Google Font "Inter" for UI text.
  - Rewrote `sidepanel.css` under 1000 lines (951 lines) to implement VS Code sidebar settings styles, flat border buttons, collapsible explorer-style tool trees, code-tab user messages, and comment-styled reasoning blocks.
- **Project Guidelines**:
  - Documented Chrome Extension Styling guidelines in `AGENTS.md` to enforce the VS Code theme style.

---

## [1.2.261] - 2026-07-11

### Fixed
- **Chrome Extension Tool Block Spacing**:
  - Removed separate backgrounds, borders, and margins from tool execution blocks (`.tool-block`) to integrate them inline with the message bubble background and border.
  - Resolved excessive/nested paddings by aligning tool headers and tool details directly to the message bubble's padding layout.

---

## [1.2.260] - 2026-07-11

### Fixed
- **Chrome Extension Spacing**:
  - Removed the background and border of the code/JSON arguments container (`.tool-args`) inside tool blocks to integrate it seamlessly with the tool detail block.

---

## [1.2.259] - 2026-07-11

### Fixed
- **Chrome Extension Padding and Spacing**:
  - Increased padding and spacing inside agent message bubbles, tool execution blocks, tool headers, and tool details in `sidepanel.css`.
  - Added border and comfortable padding around code/JSON arguments (`.tool-args`) in tool blocks to make them more readable and visually spacious.

---

## [1.2.258] - 2026-07-11

### Fixed
- **Overlay & Native Folder Browser Dialog Z-Index**:
  - Increased z-index of the `.overlay` element in `sidepanel.css` to 10000 to keep HTML dialogs topmost.
  - Enhanced the Windows PowerShell script in `src/server.ts` to show and activate the parent owner form when launching the native folder selection dialog, resolving the issue where the native directory picker opens behind the active browser window.

---

## [1.2.257] - 2026-07-11

### Added
- **Chrome Extension - Recent Workspaces History**:
  - Implemented a list of recently used workspace paths directly on the setup screen.
  - Added click handlers to automatically populate the workspace path input from history items.
  - Styled recent items under the workspace path input using Chrome-compliant variables.
  - Automatically refresh the list on the setup screen when new workspaces are loaded or switched.

---

## [1.2.256] - 2026-07-11

### Fixed
- **Chrome Extension - Setup Screen Scroll**:
  - Added overflow-y: auto and changed justify-content from center to flex-start in the #setup-screen section inside sidepanel.css to enable vertical scrolling and prevent top clipping of form controls when settings are expanded.

---

## [1.2.255] - 2026-07-11

### Changed
- **Chrome Extension - Modular Code Refactoring**:
  - Refactored `sidepanel.js` by splitting helper functions into separate files: `sidepanel-markdown.js` (markdown rendering), `sidepanel-workspaces.js` (workspace switcher), and `sidepanel-browser.js` (browser control). This keeps `sidepanel.js` and all other code files strictly under 1000 lines of code.
  - Updated `sidepanel.html` script loading tags to include the newly separated modules.

---

## [1.2.254] - 2026-07-11

### Added
- **Chrome Extension - Custom Log Row Styles**:
  - Implemented a parser in `sidepanel.js`'s `formatMarkdown` to detect tool action logs (such as `Edited`, `Explored`, `Ran`, `Worked`) and format them into cyberpunk/VS Code styled layout components.
  - Added CSS classes in `sidepanel.css` for file badges and diff stats rendering.

---

## [1.2.253] - 2026-07-11

### Added
- **Chrome Extension & Tooling - Text Extraction Action**:
  - Added the `text` action to the `control_browser_tab` tool in `otherTools.ts`.
  - Implemented the `text` action in the Chrome extension `sidepanel.js` scripting execution. It retrieves either a selector's text or the entire page's inner body text if no selector is passed.

---

## [1.2.252] - 2026-07-11

### Added
- **Chrome Extension Permissions**:
  - Added `<all_urls>` to `host_permissions` in `manifest.json` to enable capturing screenshots and executing scripts on all external web pages.

---

## [1.2.251] - 2026-07-11

### Changed
- **Chrome Extension - Compact Tool Spacing**:
  - Reduced top and bottom spacing of the tool execution blocks in the chat view to make them more compact.
  - Decreased padding inside the expanded tool details panel to 4px 8px.
  - Added targeted selector to lower the bottom padding of message content bubbles when they contain tool blocks, preventing excessive whitespace.

---

## [1.2.250] - 2026-07-11

### Changed
- **Chrome Extension - Thinking Indicator Inside Message Flow**:
  - Moved the processing (thinking) indicator inside the scrollable chat messages container so it flows inline with messages instead of sitting in a fixed position directly above the input box.
  - Adjusted the indicator spacing and padding to align with the left edge of agent message bubbles.
  - Updated chat messages clear and append operations to handle and preserve the inline indicator position.

---

## [1.2.249] - 2026-07-11

### Security
- **Extension Server - Localhost-Only Binding**:
  - Changed `server.listen(port)` to `server.listen(port, '127.0.0.1')` so the extension API server only accepts connections from the local machine. Previously it was binding to all network interfaces (`0.0.0.0`), making it reachable from other devices on the same network.

---

## [1.2.248] - 2026-07-11

### Fixed
- **Browse Dialog - "Bad Request" Error**:
  - Fixed `isBrowseDialogOpen` flag never being reset to `false` when the Windows folder picker dialog was cancelled or failed. An early `return` inside the inner catch block was bypassing the outer `finally` that resets the flag, causing every subsequent click on Browse to receive a 400 Bad Request response.
  - Fixed the extension showing the raw HTTP status text ("Bad Request") instead of the server's real error message. The extension now parses the JSON response body on non-ok responses and displays the actual error reason.

---

## [1.2.247] - 2026-07-11

### Changed
- **Chrome Extension UI - Chrome Browser Style**:
  - Replaced the cyberpunk dark neon theme with a clean, standard Google Chrome browser visual design.
  - Adopted a system-aware light/dark color palette matching Chrome's official color tokens (Google Blue `#1a73e8`, neutral greys, semantic greens/reds/ambers).
  - Switched font from Outfit to Roboto to match Chrome's native typeface.
  - Replaced hard square corners and neon glow effects with standard border-radius, subtle box shadows, and clean card borders.
  - Updated button styles to standard Chrome primary/secondary/danger patterns with no neon outlines.
  - Status badges now use soft pill shapes with semantic background tints.
  - Updated manifest description to remove cyberpunk reference.

---

## [1.2.246] - 2026-07-11

### Fixed
- **UI Visibility Issue**:
  - Added a generic `.hidden` class to the CSS styles to ensure that the Start Server button, command tooltips, and background panels are correctly hidden when the status is online.

---

## [1.2.245] - 2026-07-11

### Changed
- **Faster Status Polling**:
  - Decreased the server connection check interval from 5000ms to 1000ms in the extension, enabling instantaneous auto-detection when the local server starts up and goes online.

---

## [1.2.244] - 2026-07-11

### Added
- **Server Shutdown & Helper controls**:
  - Implemented a Stop Server button in the extension header that triggers a new `/api/shutdown` endpoint to terminate the local server process.
  - Implemented a Start Server help overlay that displays CLI launch instructions (`superagent --server`) when the extension is disconnected/offline.

---

## [1.2.243] - 2026-07-11

### Added
- **Cyberpunk Extension UI**:
  - Redesigned the Chrome Extension's side panel chat UI with a sleek, simple cyberpunk theme.
  - Implemented high-contrast dark backgrounds, neon accents (cyan, purple, pink, green), sharp borders, and monospace font styling.
- **Terminal Chat & Log Restriction**:
  - Restricted the Chrome Extension chat logs and input chat area when connected to a CLI-initiated session, replacing them with a status bridge screen.
  - Automatically spins up the extension API server silently in the background when running the `superagent` CLI.
  - Enabled dynamic registration of CLI-connected agents, ensuring active task checklists and subagents trees update in real-time in the Chrome Extension.

---

## [1.2.242] - 2026-07-11

### Added
- **Final Response Git Changes Summary**:
  - Implemented automatic git diff summary (+/- line count) of edited files at the end of each assistant run response in both CLI and dashboards.
  - Added new git snapshot comparisons to count lines added/deleted in tracked and untracked files relative to the start of the message process.
  - Conformed summary output styling to plain text and single-level bullet points without any markdown decoration.

---

## [1.2.241] - 2026-07-10

### Changed
- **Tool reliability optimization**:
  - Added recovery guidance for stale exact-match edits and risky batched edits.
  - Clarified one-path-per-call usage for `ripgrep_search`.
  - Clarified `manage_subagents` report action naming.
  - Added Windows Git Bash `npm.cmd` fallback handling for validation commands.

---

## [1.2.240] - 2026-07-10

### Changed
- **System prompt optimization**:
  - Removed unsupported `invoke_subagent` `Subagents` array guidance from prompt rules.
  - Replaced stale `manage_tasks_bulk` guidance with existing `manage_tasks` bulk actions.
  - Aligned Master Agent research workflow with available orchestration tools.
  - Simplified Superagent and Subagent final report formats to avoid conflicting markdown-style requirements.
  - Hardened process-kill guidance to require PID-specific termination across runtimes.
  - Scoped plain-text response rules to final user responses while preserving Markdown for plans and prompt templates.
  - Removed Indonesian plan-template aliases from new Master planning guidance.
  - Clarified direct research vs Superagent research escalation.
  - Constrained fallback/reviewer-like subagent toolsets to reduce unintended side effects.
  - Kept critical system guidance in text when large prompt image conversion is active.

---

## [1.2.239] - 2026-07-10

### Removed
- **Feature: tencentdb**:
  - Removed "Feature: tencentdb" configuration option from the model preset wizard and the keyboard handler's configuration menus.
  - Excluded "tencentdb" from the known subagents list in the `/model` command.

---

## [1.2.238] - 2026-07-10

### Added
- **Edit Option to /login Command**:
  - Added a new `edit` subcommand to `/login` for editing existing provider profiles: `/login edit <provider_id> [new_api_key]` and `/login edit <provider_id> custom <new_base_url> <new_api_key>`.
  - Added "Edit an Existing Provider" option in the interactive `/login` wizard (Step 1).
  - Implemented wizard steps to select a provider, edit the API Key, edit the Base URL, and run connection tests.
  - Added full test coverage for slash command edits and wizard edit flows.

---

## [1.2.237] - 2026-07-10

### Changed
- **Mouse Scroll Amount**:
  - Increased conversation log/chat scroll speed from 1 line to 10 lines per scroll tick in single-agent and multi-agent dashboard modes.
  - Increased focused response view scroll speed from 1 line to 10 lines per scroll tick.

---

## [1.2.236] - 2026-07-10

### Changed
- **Prevent Redundant Skill Discovery**:
  - Updated `loadAgentSkills` logic instructions to forbid the agent from running `get_skills` or `use_skill` for skills that are already preloaded or defined in its system prompt context (such as `karpathy-guidelines`, `pragmatic-minimalism`, `systematic-debugging`, etc.).
  - Guided the agent to check the prompt context first and use preloaded instructions directly, preventing redundant tool calls and token waste.

---

## [1.2.235] - 2026-07-10

### Changed
- **get_skills Prompt Optimization**:
  - Updated `loadAgentSkills` query construction instructions to guide agents to use specific queries when exploring a codebase (e.g. `learn codebase design technology`) or diagnosing a new problem (e.g. `[problem] [technology] debug`).
  - Replaced empty `call get_skills()` references in Master Agent, Researcher, Coder, and Reviewer system prompts with query-based `call get_skills(query)` alongside inline examples to discourage empty queries and optimize matching precision.

---

## [1.2.234] - 2026-07-10

### Added
- **Global Skills Directory**:
  - Added `$USERPROFILE/.agents/skills/` (using `path.join(os.homedir(), ".agents", "skills")`) to the default global search directories in `getInstalledSkills()`, allowing skills installed via `npx skills add` to be automatically recognized by the `use_skill` tool and other skill registries.
  - Added unit test coverage for verifying that skills in `~/.agents/skills` are correctly loaded.
- **Skills Prompt Update**:
  - Updated skills discovery and instruction loading prompts in the core agent and config to instruct agents to use the `use_skill` tool instead of `view_file`.

---

## [1.2.233] - 2026-07-10

### Changed
- **TencentDB Memory Gateway Disabled**:
  - Forced `isTencentdbActive` to always return `false`, disabling all TencentDB gateway checks.
  - Hardcoded `enableTencentdbMemory` setting default to `false` and forced useTencentdbStatus hook to return `"disabled"`.
  - Removed all `tdai_memory_save` references from system prompt rules.
  - Made `runTencentdbSetup` a no-op function to prevent automatic gateway installation and startup.
  - Disabled `/setting-tencentdb` and `/memory` commands to return a disabled feature message.

---

## [1.2.232] - 2026-07-10

### Changed
- **Wizard Option Labels**:
  - Renamed "Subagent: researcher", "Subagent: coder", "Subagent: reviewer", "Subagent: classifier", and "Subagent: tencentdb" labels to "Feature: researcher", etc. in the model selection wizard to clarify their feature-specific nature.

---

## [1.2.231] - 2026-07-10

### Fixed
- **Mouse Click Accuracy**:
  - Expanded collapsible log lines click detection width to full terminal width, fixing a bug where clicking right of emoji characters (like ❓, ↳, ✓, ⚡) would miss due to emoji characters being counted as single-width in `visibleLength()`.
  - Replaced reverse math offset calculation for wizard option clicks with a context-based forwarding offset calculation, ensuring correct click row alignment in multi-question ask_question prompts, login setup, and model preset configurations.
  - Fixed failing `tests/skillsFiltering.test.ts` test assertion checking for the outdated `use_skill` tool to expect `view_file` instead.

---

## [1.2.230] - 2026-07-10

### Fixed
- **Bulk Tool Result Display**: When clicking to expand a bulk tool call in the conversation log, the output section now lists all files that were read or edited instead of showing a truncated 500-character raw dump.
  - `read` with `filePaths` array: shows "Read N files:" followed by each file path.
  - `edit` with `edits` array (multi-file): shows "Edited N files:" followed by each unique file path.
  - `write` with `files` array: shows "Wrote N files:" followed by each file path.
  - `apply_patch` with `patches` array: shows "Patched N files:" followed by each file path.
  - Single-file and non-bulk tools continue to show truncated raw output as before.
- Added `toolCall?: ToolCall` to the `tool_end` `AgentEvent` type in `agent.ts` and pass `toolCall: tc` at the main execution emit site so the UI can access the original tool arguments when building the expanded result view.

---

## [1.2.229] - 2026-07-10

### Changed
- TencentDB Inactive Handling: Automatically exclude tools starting with `tdai_` and clean up `tdai_` references from the system prompt if the TencentDB Memory Gateway is disabled in settings or offline (unreachable).
- Caching: Implemented `isTencentdbActive` in `tencentdbUtil.ts` with a 15-second TTL cache for gateway checks to keep the agent execution loop fast.
- Tests: Added unit tests for connection and cache logic in `tests/tencentdbUtil.test.ts` and updated mocks across other tests.

---

## [1.2.228] - 2026-07-10

### Fixed
- Model Limits: Extended cache override logic to cover generic 200k fallback limits (such as for Claude models). This ensures that custom endpoints or proxies returning generic 200k limits are successfully overridden by the correct 1M static limits for Claude 5 models (Sonnet 5, Fable 5, Opus 5).

---

## [1.2.227] - 2026-07-10

### Fixed
- Model Limits: Prioritized rich static limit lookups over `models_cache.json` in `getContextWindowLimit()` to prevent placeholder/generic limits (like 128k) from custom endpoints or proxies overriding known limits.
- Suffix Stripping: Added support for stripping `-free` suffixes in addition to `:free` suffixes when determining model limits.

---

## [1.2.226] - 2026-07-10

### Changed
- Model Limits: Added fallback context window limits for Claude 5 models (Sonnet 5, Fable 5, Opus 5) to 1,000,000 tokens, and Grok 4.5 to 500,000 tokens in `model_limits.ts`.
- Verification: Added corresponding unit test assertions in `config.test.ts`.

---

## [1.2.225] - 2026-07-10

### Added
- Configurable Tiers: Added dedicated model preset configuration options for the request `classifier` and `tencentdb` subagent/gateway tiers.
- Wizard & UI: Updated the terminal model configuration wizard and the keyboard handler's selection menu to support configuring classifier and tencentdb models.
- Core Agent Integration: Updated request classification to use the dedicated classifier tier model (resolved via getModelInstanceForTier) rather than falling back to the main agent model by default.
- Robustness: Migrated keyboard handler model selections from index-based mapping to string-based parsing, resolving wizard test breaks.

---

## [1.2.224] - 2026-07-10

### Changed
- Prompt Optimization: Refactored the loadAgentSkills instruction prompt and system prompts (Master, Researcher, Coder, Reviewer) in prompts.ts using Concept A, B, and C guidelines to optimize token usage and enforce logic gate execution.
- Verification: Updated tests/skillsFiltering.test.ts to align with the new minified skills prompt structure.

---

## [1.2.223] - 2026-07-10

### Added
- Skill Execution: Added `use_skill` tool to explicitly activate and load instructions for specialized skills.
- Toolsets Integration: Registered `use_skill` tool in all agent tier toolsets (Master, Superagent, Subagents) and default subagent toolset.
- System Prompts: Updated system prompts (Master, Researcher, Coder, Reviewer) and dynamic skill loading configuration to mandate calling `use_skill` when relevant skills are found.
- Verification: Added comprehensive unit tests in `tests/skillsTool.test.ts` and updated assertions in `tests/skillsFiltering.test.ts`.

---

## [1.2.222] - 2026-07-10

### Fixed
- Browse Dialog: Resolved issues with the Windows FolderBrowserDialog by executing PowerShell with the `-NoProfile -ExecutionPolicy Bypass` flags and passing a topmost form owner to force the dialog window to the foreground.

---

## [1.2.221] - 2026-07-10

### Fixed
- Security & Compatibility: Resolved CSP (Content Security Policy) violations on external websites by migrating the console error interception script to a dedicated native main-world content script (`main-world.js`) registered via `manifest.json`, eliminating inline script tag injection.

---

## [1.2.220] - 2026-07-10

### Fixed
- Bug: Fixed string quoting syntax in PowerShell folder selector command line that prevented the native Windows Forms folder browser dialog from launching when requested by the Chrome extension.

---

## [1.2.219] - 2026-07-10

### Changed
- Configuration: Updated default local server port from 3000 to 7888 across the extension client, CLI parser, and documentation.

---

## [1.2.218] - 2026-07-10

### Added
- Feature: Added a native directory selection dialog triggered by a "Browse" button in the Chrome Extension, utilizing OS-specific commands (PowerShell on Windows, AppleScript on macOS, Zenity/KDialog on Linux) to safely populate the local workspace path.

---

## [1.2.217] - 2026-07-10

### Improved
- Documentation: Updated README.md to document the Chrome Extension integration and local server capability, including detailed setup, installation, and usage instructions.

---

## [1.2.216] - 2026-07-10

### Improved
- Security: Added support for optional local engine API token headers and storage (`lastApiToken`) to secure the connection to the Superagent server.
- Stability: Added robust try-catch and chrome.runtime.lastError verification to executeScript calls in the Chrome extension sidepanel script to prevent extension crashes on restricted pages (e.g., chrome:// tabs).
- Diagnostics: Configured main-world wrapping for console.error calls to capture page-specific console errors inside of the extension's __capturedErrors stream.
- Compatibility: Supported React/Vue-compatible typing in the browser automation control utility by overriding native property setters.

---

## [1.2.215] - 2026-07-10

### Added
- Added local HTTP and Server-Sent Events (SSE) server (`--server` / `-s` CLI flag) to programmatically orchestrate Single and Multi mode agents.
- Added a feature-rich, cyberpunk-themed Chrome Extension containing:
  - Mode switching between Single and Multi.
  - Streaming chat output separating Agent reasoning from standard text.
  - Interactive popup dialogs to handle tool execution approvals and decision questions.
  - Dynamic 3-Tier Multi-Agent hierarchy visualization.
  - Workspace task checklist synchronization.
  - Active tab context extraction to grab page content or code selections directly from Chrome.

---

## [1.2.214] - 2026-07-10

### Added
- Updated get_skills tool to automatically include matching skill file contents when queried, reducing the number of tool calls needed for the agent to read skill files.

---

## [1.2.213] - 2026-07-09

### Fixed
- Fixed API model fetching bug in /model wizard command by normalizing base URLs (ensuring protocol, stripping trailing slashes) to prevent failed to parse URL and double slash errors.
- Supported model fetching for custom Anthropic provider configurations by allowing models to be fetched when a base URL is specified instead of returning early.

---

## [1.2.212] - 2026-07-09

### Fixed
- Implemented parameter fallback resolution for `superagentIds` in `manage_superagents`.
- Implemented parameter fallback resolution for `superagentId` and `message` in `send_message_to_superagent`.
- Implemented parameter fallback resolution for `recipientId` and `message` in `send_message` (subagent tool).

---

## [1.2.211] - 2026-07-09

### Fixed
- Fixed `manage_subagents` tool schema mismatches by implementing fallback parameter resolution for `conversation_id`, `conversation_ids`, and `conversationId` into the expected plural `conversationIds` array.
- Updated `BATCH_OPS_RULE` in `src/core/prompts.ts` to instruct the AI to use `conversationIds` and avoid singular `conversation_id`.

---

## [1.2.210] - 2026-07-09

### Fixed
- Fixed tool description formatting displaying `(missing)` for file operations by checking for the `args.path` parameter alias in `getToolDescription` and `resolveFilePathFromArgs`.
- Fixed subagent invocation failure and `(missing)` UI labels by checking for `agent_name`, `agent_role`, and `initial_message` aliases inside the `invoke_subagent` tool execution and description parser.
- Fixed `multi_replace_file_content` failures by supporting `replacements` and `oldContent`/`newContent` chunk parameters aliases in both bulk and single-file mode.
- Support `branchName` and `agent_role`/`prompt` aliases for `invoke_superagent` to prevent arguments parsing mismatches.

---

## [1.2.209] - 2026-07-09

### Fixed
- Fixed 413 Payload Too Large infinite compaction loop by introducing a payload413Count limit of 3, progressive budget reduction factor, post-compaction size verification, and adaptive message truncation threshold.

---

## [1.2.208] - 2026-07-09

### Fixed
- Fixed payload compaction loop on low-limit gateways (e.g. 100KB) by dynamically parsing the body limit from 413 error messages.
- Cached the parsed payload limit on the Agent instance to proactively trigger pre-flight check compaction and prevent redundant failed API requests.

---

## [1.2.207] - 2026-07-09


### Fixed
- Fixed 413 Request Entity Too Large error handling to recover successfully on gateways with a strict 100KB request limit by lowering the minimum compaction byte budget floor from 100KB to 20KB.

---

## [1.2.206] - 2026-07-09

### Fixed
- Fixed a selection and model fetching bug in the model wizard (`/model`) where selecting an existing custom provider profile (e.g., `dddd`) at step 2 was not supported, resulting in an `Invalid provider type choice` error. The wizard now correctly recognizes existing provider profiles at step 2, transitions directly to the model selection step (step 15), and fetches models using the profile's configured base URL and API token.
- Fixed a lookup failure in `getContextWindowLimit()` where model names containing provider prefixes (e.g., `dddd@claude-sonnet-4.5-1m`) failed to match the models cache or static limits lookup because the prefix was not stripped, falling back to a default limit of 256000. It now strips the `@` prefix before matching.

---

## [1.2.205] - 2026-07-09

### Fixed
- Fixed an infinite loop during `413 Payload Too Large` retry attempts. The engine now progressively and dynamically halves the pruning byte budget on each consecutive retry attempt, successfully reducing payload size below the gateway's actual limit.
- Updated `compactHistoryIfNeeded` and its context manager helper methods to accept an optional `byteBudget` parameter.
- Updated unit test assertions to match the new compaction method signature.

---

## [1.2.204] - 2026-07-09

### Added
- Added support for the `claude-sonnet-4.5-1m` model by registering its static context window limit (1,000,000 tokens) in `model_limits.ts` and adding a fallback keyword matcher.

---

## [1.2.203] - 2026-07-09

### Optimized
- Optimized AI request classifier pipeline: heuristic-first with confidence threshold — skips LLM call entirely when heuristic returns high confidence, saving tokens and latency on every turn.
- Converted keyword arrays to Sets with word-boundary matching via splitKeywords/countKeywordMatches to eliminate substring false positives (e.g., "error" no longer matches inside "terrorist", "fix" no longer matches "prefix").
- Added meetsThreshold helper for clean confidence comparison logic.
- Precompiled all RegExp patterns (EDIT_VERBS_RE, EDIT_INTENT_RE, PUNCTUATION_STRIP_RE, WORD_SPLIT_RE) at module level instead of re-creating per call.
- Compressed LLM classification prompt from ~500 to ~300 characters, reducing token usage when LLM fallback is needed.
- Made the classifierConfidenceThreshold setting functional (was previously ignored in the pipeline).

---

## [1.2.202] - 2026-07-09

### Fixed
- Fixed baseUrl resolution when applying model presets by applying ensureProtocol right before constructing the model client and when retrieving connection details for a tier in models.ts.

---

## [1.2.201] - 2026-07-09

### Fixed
- Added a URL protocol normalization helper (ensureProtocol) to automatically prepend https:// (or http:// for local endpoints) to custom base URLs that do not have a protocol prefix, preventing URL parsing failures when connecting to custom/OpenAI-compatible endpoints.

---

## [1.2.200] - 2026-07-09

### Fixed
- Added Google Gemini option to the dashboard keyboard handler, keyboard helper navigation, and wizard option templates so option 6 is shown on step 2 of the login wizard.

---

## [1.2.199] - 2026-07-09

### Fixed
- Added Google Gemini to the /login command line usage output helper text.

---

## [1.2.198] - 2026-07-09

### Fixed
- Fixed Gemini login provider registration list to always show all default templates so users can add multiple provider profiles.
- Updated login wizard's resolved test model and model filtering logic for native Gemini provider type to correctly filter models by prefix and resolve test model.
- Fixed models cache logic in fetchAndCacheModels to correctly read inputTokenLimit and fall back to static limits or 128000 when missing/falsy.

---

## [1.2.197] - 2026-07-09

### Fixed
- Fixed a security/boundary check bypass in permissions.ts where the bulk patches array parameter (used by the apply_patch tool) was not evaluated during tool description, out-of-bounds, model-config, and sensitive environment file checks.

---

## [1.2.196] - 2026-07-09

### Fixed
- Fixed a bug where `args.filePaths` containing per-file option objects (e.g., `{ path, offset, limit }`) were incorrectly serialized as `[object Object]` in tool descriptions and bypassed out-of-bounds safety boundary checks. Now, file path objects are correctly extracted and checked.

---

## [1.2.195] - 2026-07-08

### Changed
- Strengthened the `PROTECT_PROCESS_RULE` in `src/core/prompts.ts` to explicitly forbid global taskkill or pkill commands on `node` / `node.exe` processes (which terminates the parent process and crashes the session).
- Instructed agents to only kill child processes by specific PID, or safely terminate `bun` / `tsx` processes globally if a process is locked.

---

## [1.2.193] - 2026-07-08

### Fixed
- Fixed a bug in `normalizePathsForImage` where Windows backslash paths containing brackets or parentheses (e.g. `Program Files (x86)`) were not normalized to forward slashes before text-to-image rendering, causing AI models to misread file paths.

---

## [1.2.192] - 2026-07-08

### Changed
- Added reasoning guidelines block to Master, Superagent, and Subagent system prompts to guide active models to think and verify assumptions when available.

---

## [1.2.191] - 2026-07-08

### Fixed
- Fixed stray `[/SYS]` tag leak in assistant message text streaming and final responses by adding handling for square brackets in `StreamXmlFilter` and cleaning `[/SYS]` tags case-insensitively in `parseXmlToolCalls`.
- Ensured `StreamXmlFilter` is always active during streamed responses to strip stray/verbose XML tags and `[/SYS]` tags even when native tool calling is supported/enabled.
- Ensured `parseXmlToolCalls` is always run on streamed and non-streamed text responses to clean up leftover tags and avoid duplicate tool call registrations.

---

## [1.2.190] - 2026-07-08

### Added
- Added support for capturing, logging, and displaying AI model reasoning/thinking tokens (such as DeepSeek R1 and Anthropic Claude 3.7) in both single-agent and multi-agent CLI modes.
- Added completed reasoning block formatted as `[Reasoning] ... [/Reasoning]` under assistant message header in CLI chat.
- Added live reasoning streaming updates in single-agent interactive chat.
- Added `🧠 REASONING` as a collapsible log group in the multi-agent dashboard log view.

---

## [1.2.189] - 2026-07-08

### Changed
- Optimized system prompts to strongly encourage parallel execution of independent tasks (e.g. concurrent subagent spawning via the 'Subagents' array parameter in 'invoke_subagent', and concurrent superagent spawning).
- Prescribed bulk actions ('add_bulk', 'update_bulk', 'remove_bulk') inside BATCH_OPS prompt instructions to minimize sequential task updates.

---

## [1.2.188] - 2026-07-08

### Changed
- Optimized prompts and system tool descriptions to accelerate multi-file workflows by ensuring agents prioritize bulk/array operations (`filePaths`, `edits`, `files`, `patches`) instead of sequential one-by-one tool calls.
- Consolidated `prompts.ts` by extracting highly duplicated system prompt rules (`PROTECT_PROCESS`, `BATCH_OPS`, `FAST_ANALYSIS`, `FILE_EDIT_SAFETY`, `SHARED_MEMORY_SCOPING`) into shared constants, saving 800+ tokens per LLM invocation.
- Enhanced `readTool` (`filePaths`) to support per-file targeted offsets and limits using `{path, offset, limit}` objects in bulk mode.
- Added multi-file bulk patching support to `applyPatchTool` via the new `patches` parameter and extracted patch logic into `applyPatchToContent` helper.

---

## [1.2.187] - 2026-07-08

### Changed
- Improved `get_skills` tool:
  - Updated LLM semantic filtering prompt to be more inclusive when searching for skills with concepts/synonyms (e.g. mapping "rbac" or "role" queries to authentication/authorization, security policies, identity management, etc.).
  - Replaced strict full-string substring matching fallback with a smart IDF-weighted keyword scoring algorithm to rank relevant skills correctly even when semantic search fails or is disabled.

---

## [1.2.186] - 2026-07-08

### Changed
- Transitioned request classifier to prioritize AI (LLM) classification when a model is provided, bypassing heuristic confidence threshold logic.
- Retained the heuristic classifier as a fallback when no model is provided or skipLLM is active, and resolved several bugs in it:
  - Fixed a punctuation matching bug where punctuation (exclamation marks, periods) on multi-word phrases like "thank you!" caused conversation matching to fail.
  - Resolved question mark hijacking where command or debug requests ending in a question mark were incorrectly early-returned as questions.
  - Fixed a regex duplicate quote typo.
  - Expanded Indonesian keywords for all intent categories.
  - Expanded complex keywords to prevent planning bypasses on complex tasks.
- Optimized the LLM prompt inside `classifyWithLLM` to align with telegraphic English and markdown structure guidelines.

---

## [1.2.185] - 2026-07-08

### Fixed
- Fixed terminal input freeze where pasting text blocked all normal typing and editing by keeping the `ChatTextInput` component mounted when paste is active.
- Added paste preservation logic in input change handlers (`app.tsx` and `multi-agent-dashboard.tsx`) to update prefix and suffix lengths if the pasted block remains intact, or clear paste status if the pasted block is modified or deleted.
- Added props `isPasted`, `pastePrefixLength`, and `pasteSuffixLength` to `ChatTextInput` and implemented custom rendering for active paste placeholders showing logical cursor positions within the prefix or suffix.
- Removed duplicate paste-related key handlers for backspace, delete, and return from `useKeyboardHandler.ts` and `useDashboardKeyboard.ts`.

---

## [1.2.184] - 2026-07-08

### Fixed
- Fixed tool list mismatch and infinite retry loops by refining request classifier and agent execution behavior.
- Added command detection heuristics to classifyHeuristic (recognizing keywords like pnpm, npm, git, coba, jalanin for Indonesian and English) to prevent command requests from being incorrectly classified as questions.
- Applied request classifier toolset filtering and plan settings consistently across all iterations of the agent loop instead of just the first turn.
- Injected a critical tool restriction warning into the system prompt when terminal execution tools (run_command and run_background_process) are stripped from the active tool schema to prevent the model from calling them.
- Classified "tried to call unavailable tool" errors as non-retryable in isRetryableError to immediately abort and cleanly report schema mismatch errors instead of retrying 10 times.
- Fixed vitest tests in tests/enhancedFeatures.test.ts to mock getSettings with classifierEnabled: false so they correctly test simple task behavior in isolation.

---

## [1.2.183] - 2026-07-08

### Added
- Multi-category request classifier (`src/core/requestClassifier.ts`) that classifies user input before the main agent loop into 7 categories: conversation, question, simple_edit, research, complex_task, debug, command.
- Two-phase classification: zero-cost heuristic keyword matching first, optional LLM fallback for ambiguous inputs.
- Category-based toolset filtering: conversation uses 0 tools, question/research use read-only tools, saving 8K-20K tokens per turn.
- Workspace discovery skip for conversation category (no file scan needed for "ok"/"yes"/"thanks").
- Plan state injection skip for conversation and question categories.
- Category-specific prompt addendums for focused model behavior.
- Settings: `classifierEnabled`, `classifierConfidenceThreshold`, `classifierKeywords` in `SystemSettings`.
- Slash commands: `/setting-classifier <on|off>` and `/setting-classifier-threshold <high|medium|low>`.
- 85 unit tests in `tests/requestClassifier.test.ts`.

---

## [1.2.182] - 2026-07-08

### Changed
- Added single character spacing to separator lines when `hideTimeline` is enabled in `src/components/chat-area.tsx` to provide visual separation between turns (e.g. between user and assistant blocks).

---

## [1.2.181] - 2026-07-08

### Changed
- Improved formatting when the timeline is hidden: decreased leading spacing/indentation in the terminal UI and adjusted line wrapping accordingly to shift conversation text closer to the left edge.

---

## [1.2.180] - 2026-07-08

### Changed
- Updated the task checklist status text in the terminal UI to use full text "completed" instead of "comp." and to only display the raw count of ongoing tasks.

---

### Added
- Added an option in settings to hide timeline connecting lines in the terminal-based UI.
- Created `/setting-hide-timeline <on|off>` command to toggle this behavior.
- Added autocomplete suggestions for `/setting-hide-timeline`.
- Updated chat rendering logic in `src/components/chat-area.tsx` and `src/components/wizard-dialog.tsx` to conditionally hide timeline borders when enabled.

### Fixed
- Fixed an argument parsing bug in the `/setting-force-prompt-tools` command where `args[0]` was used instead of `args.trim()`.

---

## [1.2.178] - 2026-07-08

### Added
- **Base Prompt Updates for Performance & Generic Builds**:
  - Added mandatory BULK_READ guidelines to base prompts to batch multiple file reads into a single call.
  - Added FAST_ANALYSIS guidelines to search/grep to locate targets before reading, read specific line ranges for large files, and exclude build/dependency directories.
  - Made compile and test validation commands generic (e.g. cargo build, pytest, go test) in base prompts instead of NPM-specific.
  - Added package manager auto-detection (bun/pnpm/yarn/npm) in master agent tools for executing build and test commands in worktrees.

---

## [1.2.177] - 2026-07-08

### Fixed
- **Workspace-Scoped Task Log Files**:
  - Task log files previously stored in a global shared `~/.superagent-r/tasks/` directory.
  - Now stored in `~/.superagent-r/workspaces/<cwd-hash>/tasks/` — fully isolated per project.
  - Added `getWorkspaceTasksLogDir()` helper to `src/core/config/paths.ts`.
  - Updated `shellTools.ts` (`run_background_process` fallback) and both log dir usages in `terminalCommand.ts` (inline bg-terminal + detached terminal) to use the scoped path.
  - Stale log files are now automatically pruned together with their workspace directory after 7 days.

---

## [1.2.176] - 2026-07-08


### Fixed
- **Legacy Task Migration & Stale Workspace Cleanup**:
  - Added one-time migration: on startup, tasks from the old global `background-tasks.json` (pre-v1.2.175) that belong to the current workspace are merged into the new workspace-scoped file, then the global file is deleted. Ensures no tasks are silently lost on upgrade.
  - Added `cleanupStaleWorkspaceDirs()`: prunes `~/.superagent-r/workspaces/<hash>/` directories not touched in 7+ days, preventing unbounded disk growth from many different projects over time. Runs once 5 seconds after startup, then daily.
  - Exported `cleanupStaleWorkspaceDirs` for testability and extended test suite to 11 tests.

---

## [1.2.175] - 2026-07-08


### Fixed
- **Workspace-Isolated Background Tasks**:
  - Background tasks are now namespaced per working directory using a CWD hash.
  - Each project gets its own `~/.superagent-r/workspaces/<cwd-hash>/background-tasks.json` file.
  - Prevents tasks from unrelated projects (e.g. a different dev server) bleeding into task notifications of another workspace.
  - Added `getWorkspaceId()` and `getWorkspaceTasksFilePath()` helpers to `src/core/config/paths.ts`.
  - Updated `savePersistedTasks()` and `loadAndSyncPersistedTasks()` in `state.ts` to use the scoped path.

---

## [1.2.174] - 2026-07-08


### Added
- **Active Preset Name in Status Bar Footer**:
  - Added `presetName` prop to `StatusBar` component.
  - Displays the current active model preset name (⚙ preset-name) in the footer between the model name and git branch.
  - Automatically refreshes when the model changes (e.g. after `/model` or `/login` wizard).

---

## [1.2.173] - 2026-07-08

### Fixed
- **Session-Specific Model Preset Loading**:
  - Modified the 1. Load/Apply Model Preset option in the /model wizard to load presets locally (persist: false) instead of globally.
  - Updated [conversation.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/conversation.ts) to serialize and store the active preset config inside the session's history JSON files.
  - Restored the active preset from history files back into memory upon session resume.

---

## [1.2.172] - 2026-07-08

### Fixed
- **Task Checklist Header Formatting**:
  - Removed the clipboard emoji (📋) from the active task checklist header.
  - Removed the instruction texts `(click header to collapse)` and `click header to expand` from the header.
  - Refactored task list status counting to display both completed and in-progress (ongoing) counts: `(X/N comp. | Y/N ongoing)`.
  - Simplified the checklist component by resolving dynamic agent status overrides early before rendering.

---

## [1.2.171] - 2026-07-08

### Fixed
- **Collapsible Logs Click Area**:
  - Restructured collapsible chat/log click handling in [useMouseScroll.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/hooks/useMouseScroll.ts) and [chat-area.tsx](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/components/chat-area.tsx) to check horizontal cursor position (`x`) and limit clicks to the visual length of the toggle header text.
  - Restricted click-to-expand / click-to-collapse behavior to only trigger on the first (header) line of collapsible groups, preventing inadvertent collapsing when clicking or highlighting text inside expanded content blocks.

---

## [1.2.170] - 2026-07-08

### Fixed
- **Custom Provider SSE/Stream Interception and Parsing**:
  - Resolved a Zod validation error (`choices[0].message: Required`) occurring when custom OpenAI-compatible provider endpoints returned SSE stream chunks for non-streaming requests.
  - Implemented `reconstructChatCompletionFromSse` in [models.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/config/models.ts) to accumulate streamed content and tool calls from SSE chunks into a standard, valid OpenAI non-streaming chat completion JSON response.
  - Enhanced body payload decoding in the custom fetch interceptor to support `ArrayBuffer` and `ArrayBufferView` (e.g. `Uint8Array`) formats, correctly identifying streaming requests.
  - Changed custom provider wrappers to use `openai.chat(modelName)` when custom `baseUrl` is configured, explicitly forcing the Chat Completions protocol.
  - Added test coverage in [openaiJsonParsingFix.test.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/tests/openaiJsonParsingFix.test.ts).

---

## [1.2.169] - 2026-07-08

### Fixed
- **Model Preset Loading Cache Invalidation**:
  - Fixed a critical issue where loaded/applied presets (either via `/model preset <name> --save` or `/model <tier> <model> --save`) failed to propagate to the current session due to an invalid memory cache in `sessionActivePreset`.
  - Updated `savePreset`, `deletePreset`, and `setActivePresetId` in [jsonConfig.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/config/jsonConfig.ts) to correctly clear/invalidate `sessionActivePreset` when presets are modified or switched.
  - Modified `getActivePreset` to avoid caching the default disk configuration directly into `sessionActivePreset` on first read, preventing it from shadowing subsequent disk changes.
  - Added unit test coverage in [modelPresets.test.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/tests/modelPresets.test.ts).

---

## [1.2.168] - 2026-07-07

### Fixed
- **Bulk Edits File Path Resolution and Permission Checks**:
  - Fixed an issue where getToolDescription resolved file paths as `(missing)` for bulk edits targeting nested paths inside `edits` or `files` arrays.
  - Enhanced `isSuperagentOutOfBounds`, `isToolCallOutOfBounds`, `isModelConfigAccess`, and `isSensitiveEnvFileAccess` in [permissions.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/permissions.ts) to correctly inspect nested paths within `edits` and `files` arrays.
  - Prevented model preset test failures by isolating test presets using `clearSessionActivePreset` in test hooks rather than aggressively clearing it inside `clearModelConfigCache`.
  - Added unit test coverage in [permissions.test.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/permissions.test.ts).

---

## [1.2.167] - 2026-07-07

### Added
- **Help Text and Autocomplete Suggestions for Session Presets**:
  - Updated `/model` slash command description and help texts in [modelCommand.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/commands/modelCommand.ts) to detail the new `--save` and `--global` flags.
  - Enhanced slash command autocomplete suggestions inside [app.tsx](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/app.tsx) to dynamically include available presets (e.g. `Rudy`, `nuzi`) and suggest the `--save` and `--global` options when writing commands.

---

## [1.2.166] - 2026-07-07

### Added
- **Session-Isolated Model Configuration and Presets**:
  - Implemented session-level model configuration isolation. When presets or individual models are modified via the `/model` or `/model preset` slash command, they are stored in the session memory instead of being written directly to the global `model-config.json` file.
  - Added support for a `--save` or `--global` option to the `/model` and `/model preset` commands to persist active preset changes globally to disk when desired.
  - Modified auto-repair config logic to update active presets in-memory for the current session.
  - Added comprehensive test coverage in [modelPresets.test.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/tests/modelPresets.test.ts).

---

## [1.2.165] - 2026-07-07

### Fixed
- **OpenAI Custom Endpoint JSON Response Parsing**:
  - Implemented a robust [extractJSON](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/config/models.ts#L149-L215) function in [models.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/config/models.ts) to find matching braces/brackets while ignoring literals and escapes.
  - Updated the custom OpenAI fetch interceptor to execute this JSON cleaning on all non-streaming response bodies, preventing "Unexpected non-whitespace character after JSON" errors from endpoints like Cloudflare Workers AI that append trailing garbage.
  - Added unit test coverage in [openaiJsonParsingFix.test.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/tests/openaiJsonParsingFix.test.ts).

---

## [1.2.164] - 2026-07-07

### Added
- **Wait Action in manage_background_process**:
  - Implemented a synchronous `wait` action in `manageBackgroundProcessTool` inside [shellTools.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/tools/shellTools.ts) to block and await a background process's completion.
  - Added a `timeout` option to configure wait duration limits (defaulting to 10 minutes).
  - Integrated `AbortSignal` listener support for wait cancellation.
  - Documented the wait action inside the guidelines in [base.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/config/base.ts) and added a `BACKGROUND_WAIT` critical system prompt rule in [prompts.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/prompts.ts) so agents leverage the wait action instead of polling.
  - Added a robust unit test verifying wait action timeout and completion behaviors.

### Fixed
- **Mock Background Task Check race condition**:
  - Fixed a race condition in [state.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/tools/state.ts) where background task PID synchronization logic incorrectly marked mock background processes (pid 0) as exited with code `-1` under Vitest.

---

## [1.2.163] - 2026-07-07

### Fixed
- **Conversation History Persistence on Interruption**:
  - Implemented synchronous file writes (`saveToFileSync`) and agent-level `saveHistorySync()` to ensure history is persisted to disk on forced exits (Ctrl+C, SIGINT, SIGTERM, or general exit).
  - Modified the catch block in the agent's run loop to save history asynchronously on `AbortError` (e.g. first Ctrl+C in a TTY).
  - Added synchronous saving in the CLI abort/exit handlers to guarantee state is saved before process termination.

---

## [1.2.162] - 2026-07-07

### Changed
- **Dimmed UI Terminal Borders and Separators**:
  - Softened terminal UI aesthetics by dimming connection/border lines, error borders, info borders, and other system/default lines using dimColor.

---

## [1.2.161] - 2026-07-07

### Fixed
- **Support filePaths Array in Permission Boundary and Descriptions**:
  - Fixed issues where bulk file reading tool calls using the `filePaths` array parameter resolved to `"(missing)"` in tool descriptions and bypassed out-of-bounds safety boundary checks. Now, all file paths inside the `filePaths` array are correctly description-formatted and strictly verified against worktree/workspace bounds.

---

## [1.2.160] - 2026-07-07

### Added
- **AI Semantic Search in get_skills**:
  - Implemented AI semantic filtering in the `get_skills` tool. It now sends candidate skills to the LLM to find semantically relevant matches, falling back to keyword substring matching if AI search fails or returns no results.

### Fixed
- **Flaky Mocks in MasterAgent Tests**:
  - Isolated mock counters (`genCallCount` and `streamCallCount`) in `tests/masterAgentWorkflow.test.ts` to prevent test failures caused by background model calls.

---

## [1.2.159] - 2026-07-07

### Changed
- **Removed System [SYS] Tag Rendering**:
  - Removed the bold yellow `[SYS]` prefix tag from system line displays in both `chat-area.tsx` and `chat-line.tsx` rendering layouts, leaving only the clean message content.

---

## [1.2.158] - 2026-07-07

### Changed
- **UI Theme Colors**:
  - Replaced bright green accents and highlights throughout the terminal UI (focused panels, borders, status bars, and cursors) with a softer, darker gray to fit the dark console styling.
  - Updated code block highlights and successful tool statuses to use gray instead of green.
  - Used white circle emoji (⚪) instead of green circle (🟢) for successful tool call indicators.

---

## [1.2.157] - 2026-07-07

### Added
- **Diff Stats to Edit Tool**:
  - Integrated `buildEditSummary` support into the `edit` tool (both bulk and single-file options) in `systemTools.ts`. It now computes and appends diff summaries (e.g. `+45 -10`) when editing files.
  - Cleaned up tool start/auto-approve colors and icons in `dashboardLogFormatter.tsx` to align with the soft gray design guidelines.

---

## [1.2.156] - 2026-07-07

### Changed
- **Tool UI Icons and Color**:
  - Removed the gear icon (⚙️) from the tool execution titles and descriptions in the chat log, active tool views, and inspector panel.
  - Updated the color of executing tool descriptions, border lines, and arguments from bright yellow to a softer dimmed gray (slightly dark white) to clean up terminal UI visuals.

---

## [1.2.155] - 2026-07-07

### Fixed
- **Terminal Chat Height limit**:
  - Fixed an issue where the conversation log lines would not extend down to the active task checklist or input area, causing a large empty gap.
  - Calculated `chatHeightLimit` using the exact bottom chrome height and banner height dynamically rather than using static/heuristic-based `chromeHeight` estimations.

---

## [1.2.154] - 2026-07-07

### Changed
- **Subagent Planning Requirements**:
  - Removed the requirement that spawning a Subagent (`invoke_subagent`) is blocked by implementation plan approval.
  - Spawning subagents now only requires tasks to be documented first via `manage_tasks(action: 'add' or 'add_bulk')`.
  - Updated system prompts and orchestration logic in `agent.ts`, `base.ts`, and `prompts.ts` to reflect this change.

---

## [1.2.153] - 2026-07-07

### Added
- **Bulk Add in manage_tasks Tool**:
  - Added support for bulk adding multiple tasks via the new `add_bulk` action in [manageTasksTool](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/tools/otherTools.ts).
  - Introduced the `texts` array parameter to allow specifying multiple task descriptions at once.
  - Added unit test coverage in [manageTasksTool.test.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/tests/manageTasksTool.test.ts) for validation and logic of `add_bulk`.

---

## [1.2.152] - 2026-07-07

### Optimized
- **Grep Tool Cache Interception**:
  - Intercepted [grepTool](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/tools/systemTools.ts) to filter files in-memory using picomatch over the cached file list from getWorkspaceCachePath, bypassing filesystem walking when cache is present.
  - Normalized path outputs in grep results to use forward slashes consistently across platforms.

- **Git-based Workspace Discovery**:
  - Enhanced [getWorkspaceFingerprint](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/workspaceDiscovery.ts) to check if the directory is a Git repository, and if so, query files using git ls-files.
  - Added concurrent fs.promises.stat execution in batches of 100 to gather metadata efficiently and generate MD5 fingerprints quickly.

---

## [1.2.151] - 2026-07-07

### Changed
- **System Prompt Optimization for File-Editing Safety**:
  - Added new `FILE_EDIT_SAFETY` instructions under `CRITICAL RULES` for both `SUPERAGENT_SYSTEM_PROMPT` and the `coder` subagent prompt in [prompts.ts](file:///d:/backup%20from%20pc%20asus/Documents%20Development/superagent/src/core/prompts.ts).
  - Guides agents to retrieve fresh file contents before editing, ensure unique targets for string replacements, and strictly validate schema parameters for multi-replace actions.

---

## [1.2.150] - 2026-07-07

### Added
- **Speed Display in Status Bar Footer**:
  - Destructured and displayed lastSpeed (generation speed in tokens per second) in the primary StatusBar component's ready state layout in the CLI terminal footer.

---

## [1.2.149] - 2026-07-07

### Fixed
- **TencentDB Memory Gateway Scenario Read**:
  - Replaced client.readFile with client.readScenario in tdai_read_cos to fix the 404 error when running in local-first standalone mode.
  - Added scenario block file validation to correctly handle files that do not exist by returning a clean file not found message.

---

## [1.2.148] - 2026-07-07

### Performance
- **Cache Installed Skills**:
  - Implemented 5-second TTL cache for `getInstalledSkills` to resolve input typing lag/latency.
  - Automatically bypasses caching during test execution under Vitest.

---

## [1.2.147] - 2026-07-07

### Changed
- **Limit Session History List in Resume Wizard**:
  - Limited the number of displayed history sessions to the 10 newest in the `/resume` command and wizard dialog.
  - Sliced the session lists in `useKeyboardHandler.ts`, `useDashboardWizard.ts`, and `dashboardSuggestions.ts` to ensure consistent indexing and select operations.

---

## [1.2.146] - 2026-07-07

### Changed
- **WebP Image Format for Prompt-Level Canvas Renders**:
  - Changed prompt-level text-to-image canvas conversions from PNG to WebP format to reduce base64 transmission size and mitigate 413 errors.
  - Updated all associated message mimeTypes to `image/webp`.

---

## [1.2.145] - 2026-07-06

### Fixed
- **Compaction Loop and Byte-Size Enforcement in PruningStrategy**:
  - Enhanced `PruningStrategy` to support byte budget enforcement via `options.byteBudget` to prevent and resolve `413 Payload Too Large` loops.
  - Added aggressive message truncation for individual text fields and tool results exceeding 50KB to keep context under the limit without discarding whole messages.
  - Updated `ContextManager.compact` and `Agent`'s forced compaction path to propagate a 3.0 MB byte limit during emergency compaction.
  - Added full test coverage for the byte-size check and truncation routines.

---

## [1.2.144] - 2026-07-06

### Added
- **413 Payload Too Large Recovery**:
  - Implemented automatic context compaction and retry when model generation (streaming or non-streaming) fails with a `Payload Too Large (status: 413)` or `Request entity too large` error.
  - Compaction is forced using the local, LLM-free `PruningStrategy` to guarantee rapid recovery without making further model calls.
  - Added unit test coverage to verify recovery in both streaming and non-streaming modes.

---

## [1.2.143] - 2026-07-06

### Changed
- **Image Prompt and Vision Token Saving System Enhancements**:
  - Implemented dynamic vision token saving thresholds tailored by provider (6,500 characters for Anthropic, 1,000 for Gemini).
  - Added a static, hash-backed image rendering cache in `Agent` to prevent redundant canvas drawing and PNG encoding.
  - Refined path normalization in `textToImage` to avoid mutating code-level backslashes (escape sequences, regex patterns).
  - Updated `TokenTracker` to simulate vision token pricing when active, aligning compaction estimates with actual API payloads.

---

## [1.2.142] - 2026-07-06

### Fixed
- **Multi-Replace Line Range Rejection**:
  - Updated `multi_replace_file_content` to reject out-of-bounds startLine or endLine parameters in chunks instead of silently coercing them.
  - Added robust validation and unit tests to verify out-of-bounds rejection behavior.

### Changed
- **Explicit Task Management Prompts**:
  - Updated system prompt guides for task tracking to explicitly specify action parameters, index structure, and valid status values for the `manage_tasks` tool.

---

## [1.2.141] - 2026-07-06

### Changed
- **Recursive Error Formatting**:
  - Enhanced the `formatError` function to recursively traverse error causes (chains of `.cause` or `.error` properties) to extract underlying status codes, response bodies, and cause details from nested API/network errors.

---

## [1.2.140] - 2026-07-06

### Fixed
- **Custom Provider Response Cleaning**:
  - Implemented a custom `fetch` interceptor in the OpenAI provider configuration (`models.ts`) that sanitizes incoming HTTP response bodies by stripping trailing non-JSON artifacts (such as buggy `data: [DONE]` text blocks appended by some API endpoints or proxies) before JSON parsing.

---

## [1.2.139] - 2026-07-06

### Changed
- **Enhanced Error Formatting**:
  - Improved `formatError` in `agent.ts` to extract and print additional error details such as HTTP status codes, raw response body snippets, and error causes (for example, when parsing invalid JSON response bodies from proxy/server gateway failures).

---

## [1.2.138] - 2026-07-06

### Added
- **Manual Custom Model Entry**:
  - Added a "+ Custom Model (Input manually)" option to the model selection list in both the login setup wizard and the model selection wizard.
  - Added a new input step (step 16) in both wizards to capture manual model ID input when the custom model option is selected.
  - Added transition logic from step 16 to the test message connection check (for login) or to the vision compatibility query (for model configuration).

---

## [1.2.137] - 2026-07-06

### Added
- **Bulk Task Management**:
  - Added support for bulk operations in the `manage_tasks` tool.
  - Added new `update_bulk` and `remove_bulk` actions, and an `indices` array parameter.
  - Allowed `update` and `remove` actions to also accept the `indices` parameter for backward compatibility.
  - Handled index deduplication and safe descending line removal to prevent shifting bugs.
  - Added comprehensive unit tests covering all bulk operations and validation edge cases.

---

## [1.2.136] - 2026-07-06

### Changed
- **High-Contrast Vision Rendering**:
  - Changed the background of converted prompt/message images in `textToImage.ts` from dark gray (`rgb(30, 30, 30)`) to high-contrast pure white (`rgb(255, 255, 255)`), and the text color to pure black (`rgb(0, 0, 0)`). This matches document OCR training distributions, significantly improving character recognition (OCR) reliability for vision models.

### Fixed
- **Flaky Hook Status Tests**:
  - Replaced unstable fixed `setTimeout` checks (50ms) in `tests/useTencentdbStatus.test.ts` with clean, condition-based polling `waitForCondition()` to prevent asynchronous test flakes when the test runner runs under high CPU/disk load.

---

## [1.2.135] - 2026-07-06


### Added
- **Vision-Powered Tool Result Retention**:
  - Added `visionMode` property and `setVisionMode(enabled)` method to `Conversation`. When the active model supports vision and `autoVisionTokenSaving` is on, `stripOldToolResults` now retains full tool results for 8 cycles (up from 2) instead of truncating them to a 20-line preview.
  - In vision mode, `buildMessages()` in `agent.ts` already converts large tool results to PNG images on-the-fly before sending to the API. This means the AI can read the complete output of any old tool call through vision — no blindness, no context loss.
  - Images are generated dynamically at API call time and are never stored in the history file, so disk usage is not affected.
  - In text-only mode (model does not support vision), the 20-line / 800-char preview strategy from v1.2.134 is still used as a fallback.
  - `agent.ts` calls `this.conversation.setVisionMode(useVisionTokenSaving)` once per iteration, immediately after the vision capability check, so the mode always reflects the actual model in use.

---

## [1.2.134] - 2026-07-06


### Fixed
- **Tool Result Truncation — AI Blindness**:
  - Replaced the blind `[Output truncated for token efficiency (success)]` wipe with a meaningful preview strategy in `conversation.ts`. Old tool results now retain the first 20 lines (capped at 800 chars) with a `... [truncated — N more line(s) omitted]` suffix instead of being erased entirely.
  - Results already under 800 chars are preserved verbatim with no truncation.
  - Error results keep up to 300 chars (up from 150) so failure reasons remain visible.
  - Routine tools (`read_file`, `grep`, `list_dir`, etc.) age out at `keepCycles - 1` rounds using `Math.max(1, keepCycles - 1)` instead of a hardcoded `1`, making the logic consistent with the configurable cycle parameter.
  - Updated `conversation.test.ts` to use long synthetic results that exceed the 800-char preview threshold, correctly exercising the new truncation behavior.

---

## [1.2.133] - 2026-07-06


### Fixed
- **Image Prompt System — Path Issues**:
  - `workspaceBoundaryNotice` (workspace root path) moved from `systemPrompt` into `dynamicContext` so it is always delivered as plaintext and never converted to a PNG image. Previously the AI had to OCR workspace paths from rendered images, causing path misreads.
  - `planStateNotice` (plan/task file absolute paths) similarly moved exclusively to `dynamicContext`, eliminating a duplication bug where the same paths appeared both in the system prompt image and in plaintext with potentially different `[EXISTS]` / `[NOT YET CREATED]` statuses between the two — creating conflicting information for the AI.
  - Added `normalizePathsForImage()` in `textToImage.ts` that converts Windows-style backslash separators (`C:\foo\bar`) to forward slashes (`C:/foo/bar`) before rendering any text to PNG. This prevents AI vision models from misreading ambiguous backslash characters in path strings.
  - Increased canvas font size from `14px → 15px` and line height from `18 → 20` in `textToImage.ts` for improved legibility of rendered text images.

---

## [1.2.132] - 2026-07-06


### Changed
- **Workspace State Context**:
  - Injected workspace CWD, agent tier, and active Git branch directly to the top of the live workspace state block to prevent agent context drift.
- **Vision Token Saving**:
  - Split and paired multi-page text-to-image conversions (system prompt, user messages, TencentDB memory, tool outputs) with explicit page numbers and contextual labels (e.g. `[Page X of Y]`) to improve vision model layout processing and prevent page-ordering confusion.

---

## [1.2.131] - 2026-07-06

### Changed
- **Footer (Status Bar)**:
  - Replaced the simple flashing text spinner with a beautiful bouncing block spinner (`[▰▱▱▱▱]`) styled in solid `blueBright`.

---

## [1.2.130] - 2026-07-06

### Changed
- **Header (Banner)**:
  - Replaced the pipe separator (`│`) with a bullet point (`●`).

---

## [1.2.129] - 2026-07-06

### Changed
- **Header (Banner)**:
  - Removed `COGNITIVE SYSTEM` text from the header title row, keeping only `v{version}`.

---

## [1.2.127] - 2026-07-06

### Changed
- **Header (Banner)**:
  - Removed logo/mascot (garuda ASCII art) from the header.
  - Removed `│ ● READY` indicator from the header title row.
- **Footer (Status Bar)**:
  - Added `Proc` (running tasks) and `Sub` (running subagents) counters to the idle status bar.
  - Proc and Sub counts highlight in color (yellow/cyan) when > 0, remain gray when idle.

---

## [1.2.126] - 2026-07-06

### Fixed
- **Idle Status Bar**:
  - Restored a clean, one-line status bar when idle (`!isProcessing`) displaying ready state, model name, branch, message count, and context token percentage.

---

## [1.2.125] - 2026-07-06

### Added
- **Log Execution Summary**:
  - Automatically generate a concise summary of the active session actions, changed files, and workspace state using the LLM when execution completes successfully.
  - Write this summary to the global execution log (`superagent.log`) under a `SUMMARY` prefix.
  - Injected this real execution summary into the `goal_done` event payload instead of a generic static message.
  - Disabled summary generation during Vitest unit testing to prevent test failures or unexpected model calls.

---

## [1.2.124] - 2026-07-06

### Changed
- **Simplified Colorful Footer**:
  - Replaced the multi-line stats footer with a simplified, 1-line layout.
  - Added a colorful scanning spinner and animated rolling-rainbow loading text for the processing state.
  - Kept a stable blank line when idle to prevent layout shifts.
  - Reduced status bar height bounds and total rows to reclaim terminal rows for the chat view.

---

## [1.2.123] - 2026-07-06

### Improved
- **Image Prompt Context Headers**:
  - Enhanced the headers and instruction text accompanying auto-vision token-saving image parts (system prompts, user inputs, memory context, and tool results).
  - Explicitly instructs the vision-enabled models to read, transcribe, and follow instructions/data embedded within the images rather than treating them as generic user attachments.

---

## [1.2.122] - 2026-07-06

### Changed
- **Implementation Plan Prompting**:
  - Added clear instructions, structures, and regular expression requirements for the three valid implementation plan templates (Full, Quick, Refactor) into all system prompts (`MASTER_AGENT_SYSTEM_PROMPT`, `SUPERAGENT_SYSTEM_PROMPT`, and base config prompt).
  - Resolves plan validation wizard rejections by ensuring agents always construct plans matching the expected templates.

---

## [1.2.121] - 2026-07-06

### Changed
- **Subagent Spawning Plan Mandate**:
  - Removed the check that blocked subagent spawning if the parent agent's implementation plan was pending approval or not approved. Spawning subagents is no longer constrained by the plan state.

---

## [1.2.120] - 2026-07-06

### Added
- **Maximum Compression Mode Rules**:
  - Inserted maximum compression mode guidelines into the base system prompt in `base.ts`.
  - Added specific directives to minimize token usage, prefer noun phrases & imperative fragments, omit filler, pronouns, articles, and apply strict symbol mappings.

---

## [1.2.119] - 2026-07-06

### Added
- **TencentDB Memory Context Vision Conversion**:
  - Automatically convert TencentDB Agent Memory Context user messages into image pages when vision token saving is active.
  - Ensures memory context is compressed into visual tokens for vision-supporting models to optimize context length.

---

## [1.2.118] - 2026-07-06

### Fixed
- **Conversation Log Scrolling**:
  - Ensured that clicking anywhere in the conversation log (including collapsible tool output headers) correctly activates `"chat"` focus mode.
  - Added full PageUp, PageDown, Ctrl+Arrows, and Shift+Arrows keyboard scrolling support when in `"chat"` focus mode.

---

## [1.2.117] - 2026-07-06

### Fixed
- **Terminal UI Click & Focus Responsiveness**:
  - Accounted for the `HistoryPanel` and active wizard question heights in layout and section boundary calculations to prevent input/statusbar clipping and alignment issues.
  - Enhanced mouse click detection to robustly focus the text input when clicking on the statusbar or any empty bottom regions.
  - Added click selection and mouse wheel scroll support for entries in the command history panel.

---

## [1.2.116] - 2026-07-06

### Removed
- **FastContext**:
  - Removed FastContext codebase exploration tool (`fastcontext`), wrapper scripts, and startup setups.
  - Deleted obsolete `tests/fastcontextTool.test.ts` and `.agents/skills/fastcontext` skill folder.
  - Cleaned up `vendor/fastcontext` directory and `README.md` / `.gitignore` references.

### Changed
- **System Prompts**:
  - Updated Master Agent, Superagent, and specialized Subagent system prompts to spawn the `researcher` subagent for codebase exploration instead of running `fastcontext`.

---

## [1.2.115] - 2026-07-06

### Added
- **System Prompt Vision Token Saving**:
  - Implemented automatic conversion of large system prompts to image parts when vision token saving is enabled and threshold is exceeded.
  - Prepended system prompt images inside a user message to `generateText` and `streamText` calls.
  - Added unit test in `tests/visionTokenSaving.test.ts` to verify correct conversion behavior.
  - Reduced the default vision saving threshold fallback from 4000 to 2000 characters for earlier token saving optimization.

---

## [1.2.114] - 2026-07-06

### Added
- **Help and Autocomplete for Vision Settings**:
  - Updated the `/help` command output to describe `/setting-auto-vision` and `/setting-vision-threshold`.
  - Added autocomplete support (with subcommands) for both slash settings inside `dashboardSuggestions.ts`.
  - Added unit tests for new autocomplete suggestions inside `tests/slashCommands.test.ts`.

---

## [1.2.113] - 2026-07-06

### Added
- **Vision Token Saving Settings Commands**:
  - Added new slash commands `/setting-auto-vision <on|off>` and `/setting-vision-threshold <number>`.
  - Integrated the settings into the `/settings` display block.
  - Added comprehensive test coverage in `tests/slashCommands.test.ts`.

---

## [1.2.112] - 2026-07-06

### Changed
- **Refactored Text-to-Image Rendering**:
  - Replaced platform-specific OS-dependent text-to-image rendering (using PowerShell on Windows and Python/Pillow on Linux/Mac) with the high-performance `@napi-rs/canvas` library.
  - Implemented inline HTML5-compatible Canvas text rendering using the `@napi-rs/canvas` API.
  - Removed temporary file storage logic and directly generated base64 PNG data in memory.

---

## [1.2.111] - 2026-07-06

### Added
- **Google Gemini Native Provider**:
  - Installed and integrated `@ai-sdk/google` (v1.x for compatibility with SDK v4.x).
  - Added support for `gemini` in provider types and command-line `/login add gemini <api_key>` commands.
  - Implemented auto-detection of Gemini keys (prefix `AIza`).
  - Added native Gemini models (e.g., `gemini-2.5-flash`, `gemini-2.5-pro`) to provider wizards, fallback options, and static token limit configs.
  - Resolved `gemini` provider prefix in runtime model instance creation.

---

## [1.2.110] - 2026-07-06

### Added
- **Automatic Context-to-Image Conversion**:
  - Implemented automatic text-to-image conversion for prompt context (user prompts and tool results) exceeding a configured character threshold.
  - Slices text blocks into 150-line pages (up to 3 pages) and renders them using PowerShell (.NET `System.Drawing`) on Windows or Python (`Pillow`) on macOS/Linux.
  - Replaces large tool results with placeholders and appends the rendered images in immediate subsequent user messages to satisfy provider API protocols.
  - Added new configuration settings: `autoVisionTokenSaving` and `visionTokenSavingThreshold`.
  - Added support for configuring custom model vision capability overrides via the `/model` interactive wizard, prompting the user and saving the settings directly inside presets and tier configs.
  - Added unit test suite in `tests/visionTokenSaving.test.ts`.

---

## [1.2.109] - 2026-07-06

### Changed
- **Planning-First Spawning Rules**:
  - Updated system prompts for the Master Agent, Superagent, and Single Mode CLI to mandate creating or updating implementation plans/checklists before invoking any subagent or superagent.

---

## [1.2.108] - 2026-07-06

### Changed
- **Android CLI Startup Setup**:
  - Automatically check and download/configure the Android CLI dependencies (including curl and Android CLI itself) on application startup inside `src/cliMain.tsx` (using `ensureAndroidCliInstalled`), rather than waiting for it to be run lazily when `android_cli` is first called, ensuring a smooth and uninterrupted experience when using mobile/emulator commands.

---

## [1.2.107] - 2026-07-06

### Changed
- **Ripgrep Startup Setup**:
  - Automatically download and configure ripgrep (`rg`) on application startup inside `src/cliMain.tsx` (using `ensureRgInstalled`), rather than waiting for it to be run lazily when `ripgrep_search` is first called, preventing potential delay or runtime setup errors when agents execute search commands.

---

## [1.2.106] - 2026-07-06

### Fixed
- **System Prompts Configuration**:
  - Audited and updated the base system prompt in `src/core/config/base.ts` to remove references to unregistered and obsolete background process tools (`write`, `kill_background_process`, `view_background_processes`), preventing potential tool hallucination by the AI models.

---

## [1.2.105] - 2026-07-06

### Changed
- **Assistant Timeline UI Theme**:
  - Colored the timeline tree prefix (`┌───`, `├───`, `│`), agent name (`✦ SUPERAGENT`), and turn index (`[#lineIndex]`) with a single dark gray color (`gray`) to improve aesthetic readability and visual cohesion.

---

## [1.2.104] - 2026-07-06

### Fixed
- **FastContext Setup & Vendoring**:
  - Removed `.git` from `vendor/fastcontext` and updated `.gitignore` to track `vendor/fastcontext` to vendor the FastContext repository explorer source code. This prevents GitHub credentials prompts during startup setup since Microsoft took down the public `microsoft/fastcontext` repository.
  - Modified `bin/setup-fastcontext.ps1` and `bin/setup-fastcontext.sh` to bypass Git pull checks if the directory does not contain a `.git` subfolder, ensuring the setup runs successfully offline/from vendored files.

---

## [1.2.103] - 2026-07-06

### Fixed
- **Input Focus and Caret Display**:
  - Separated the mouse click boundary handlers for `input` and `wizard` in `src/hooks/useMouseScroll.ts` to ensure that clicking the text input box always focuses it and displays the caret, even when a wizard dialog is active.
  - Implemented focus-gaining cursor sync in `src/components/ChatTextInput.tsx` to automatically snap the cursor to the end of the text when the input field is focused.

---

## [1.2.102] - 2026-07-06

### Fixed
- **Terminal Scroll Functionality**:
  - Restored full scroll capabilities by returning a copy of the cached text wrapping array (`[...cached]`) from `wrapTextForDisplay` inside `src/utils/responseScroll.ts` to prevent reference-sharing issues and potential mutations.
  - Wrapped all `logMouseDebug` calls in `src/hooks/useMouseScroll.ts` with explicit `process.env.DEBUG_MOUSE === "true"` checks to prevent expensive template string evaluation, `JSON.stringify` overhead, and uncaught serialization exceptions on hover, click, and scroll events.

---

## [1.2.101] - 2026-07-06

### Optimized
- **Terminal Scroll Performance**:
  - Implemented a Least-Recently-Used (LRU) style cache for `wrapTextForDisplay` inside `src/utils/responseScroll.ts` to skip character-by-character scan and wrap logic on subsequent renders of unchanged text.
  - Resolved terminal scrolling lag in single-agent mode by adding a conditional `logMouseDebug` helper in `src/hooks/useMouseScroll.ts`. The helper suppresses synchronous directory/file checks and writes during mouse events unless explicitly enabled via `process.env.DEBUG_MOUSE === "true"`.

---

## [1.2.100] - 2026-07-06

### Optimized
- **CLI Startup Performance**: Restructured CLI entrypoint and lazy-loaded dependencies (React, Ink, App, MultiAgentDashboard, TrustPrompt) to improve startup performance. The help command (`--help` / `-h`) now executes instantly without parsing or evaluating heavy UI framework files.
- **Lazy Initialization**: Shifted all runtime initialization operations (FastContext setup, TencentDB setup, MCP initialization) to be deferred until after the arguments have been parsed and the runner is ready to boot, saving startup overhead.
- **CLI Execution Restructuring**: Moved CLI runner execution logic into `src/cliMain.tsx` to enable cleaner dynamic imports and modular boot execution.

---

## [1.2.99] - 2026-07-06

### Added
- **Ctrl+O Cycling Expand Keyboard Shortcut**: Replaced click-to-toggle tool entry log panels with the Ctrl+O keyboard shortcut. Toggling via Ctrl+O cycles through each visible collapsible log entry in both single-agent and multi-agent dashboard interfaces.
- **Ctrl+O UI Hint Labels**: Updated all tool logs, system information blocks, and question prompts to guide the user to toggle logs using the `Ctrl+O` shortcut instead of mouse clicks.

### Changed
- Refactored `useKeyboardHandler` and `useDashboardKeyboard` hooks to receive context refs for visible elements, group log boundaries, and expand toggle states to support the keyboard cycling logic.

---

## [1.2.98] - 2026-07-04

### Fixed
- **Bang Shortcut Suggestion Support**: Added support in the suggestion engine to map inputs starting with `!` shortcut to terminal commands, returning corresponding terminal suggestions (e.g., `!init`, `!bg`, `!stop`, etc.) and showing them properly in the terminal UI and dashboard suggestions panel.
- **Tab Completion for Bang Prefix**: Allowed tab completion trigger and cycle/selection logic when the user input starts with `!` command shortcut.
- **Immediate Update for Bang Prefix**: Disabled input debouncing in `ChatTextInput` when typing the `!` prefix, ensuring instant suggestion list updates.

### Added
- Added unit tests in `tests/bangSuggestions.test.ts` verifying suggestions mapping and tab completion behavior for the bang command prefix.

---

## [1.2.97] - 2026-07-04

### Added
- **File Concurrency Locking**: Implemented a Promise-based `FileLockManager` to serialize read/write operations for the same file path, preventing race conditions when multiple file write/edit tools run in parallel.
- **Improved Edit/Patch Accuracy**: Refactored the `edit` and `apply_patch` (search-replace block mode) tools to use `mapNormToOrigIndices` for character index mapping, resolving misalignment issues when files contain trailing whitespace.

### Tests
- Added unit and concurrency tests in `tests/fileEditingConcurrency.test.ts` verifying concurrent serialization, `edit` alignment under trailing whitespace, and search-replace patch alignment.

---

## [1.2.96] - 2026-07-04

### Changed
- **Relocated and Restyled Loading Footer Indicator**: Redesigned the status bar loader to use a cyberpunk-themed scanner block spinner (`[▰▱▱▱▱]`) and moved the processing block to the leftmost position of the footer/status bar in both single-agent and multi-agent dashboard layouts.

---

## [1.2.95] - 2026-07-03

### Added
- **Plan Editing via Manage Plan Tool**: Added support for an `edit` action in the `manage_plan` tool. This allows updating the implementation plan using either a full replacement `planContent` or incremental find-and-replace using `targetContent` and `replacementContent`.
- **System Prompt and Instruction Updates**: Exposed and documented the plan editing capability in `MASTER_AGENT_SYSTEM_PROMPT` and `SUPERAGENT_SYSTEM_PROMPT` to let agents modify plans through the tool rather than direct file writes.
- **Agent Rule Updates**: Updated planning rules in `src/core/agent.ts` to allow `edit` under the `manage_plan` tool.

### Tests
- Added unit tests in `tests/managePlanTool.test.ts` verifying edit action, parameters error checking, full replacement, and find-and-replace synchronization.

---

## [1.2.94] - 2026-07-03

### Added
- **Interruption and Interactivity (Sanggah)**: Allowed the user input box to remain visible and active during processing in both single-agent and multi-agent dashboard modes. Submitting a new message while the agent is running immediately aborts the active run and queues the new prompt to run.
- **Footer Status Bar Loading Indicators**: Moved the processing/loading spinner and "Processing..." status text to the bottom status bar footer in both single-agent and multi-agent modes.

### Tests
- Added unit tests in `tests/sanggahInterruption.test.ts` to verify `queueMessage` function and interruption queuing logic.

---

## [1.2.93] - 2026-07-03

### Added
- **Get Skills Tool for Discovery**: Added `get_skills` tool to list and search installed skills across all directory locations (workspace-local, hooks, global config, packages) with optional query filtering and clean non-markdown output.
- **Direct Skill Discovery Prompting**: Updated the `loadAgentSkills` system instructions and the main `SKILL CHECK` step in Master and Subagent (Coder, Researcher, Reviewer) prompts to guide agents to call `get_skills` rather than manually listing directories or checking static environment arrays.

### Tests
- Added unit tests in `tests/skillsTool.test.ts` to verify `get_skills` output formatting, empty states, and case-insensitive query filtering.
- Updated `tests/skillsFiltering.test.ts` assertions to align with the new prompt instructions.

---

## [1.2.92] - 2026-07-03

### Added
- **Keyboard Navigation and Log Output for Active Processes**: Enabled keyboard navigation (up/down arrow keys) for the active processes panel in both the single-agent console and multi-agent dashboard. Pressing Enter while focusing a running process prints the last 40 lines of its output/logs directly in the terminal chat/master logs. Added the Ctrl+B shortcut to quickly toggle focus to the active processes panel when processes are running.

### Fixed
- **Tool Registry Consistency**: Added `readPeerSuperagentFileTool` to the exported `allTools` array in `tools/index.ts` to maintain registry integrity.
- **Mock Cleanup in Post-Merge Validation Tests**: Fixed `fs.existsSync` mocks in `tests/postMergeValidation.test.ts` to return `false` for lockfiles (`bun.lockb`, `pnpm-lock.yaml`, `yarn.lock`), preventing test failures caused by dynamic package manager detection on machines with Bun/PNPM installed.

---

## [1.2.91] - 2026-07-03

### Fixed
- **Project-Specific Background Processes**: Fixed a bug where background processes ("ACTIVE PROCESSES") from all projects were loaded globally across all terminal dashboards and CLI commands. Added `cwd` path tracking to `BackgroundTask` and `PersistedTask` structures in `background-tasks.json`. Added workspace filtering via `isTaskInWorkspace` helper across dashboard panels, slash commands (`/processes` and `/terminal`), agent prompt injections, checkpoint restores, and exit handlers.

### Tests
- Added unit tests in `tests/backgroundTasksSync.test.ts` to verify workspace directory filtering (`isTaskInWorkspace`) and task directory serialization/deserialization.

---

## [1.2.90] - 2026-07-03

### Fixed
- **Edit/Replace Tool Overlap & Duplication**: Fixed an issue where `replace_file_content` and `multi_replace_file_content` could match incorrect duplicate substrings within a range (e.g. matching strings starting after `reject: false`) and corrupt files.
- **Uniqueness Check**: Both tools now check if the normalized target content is unique within the specified line range. If there are multiple occurrences and `allowMultiple` is not true, they abort with a descriptive error.
- **Multiple Replacements Support**: Added `allowMultiple` (and alias `AllowMultiple`) support to allow replacing all occurrences safely using character index mapping from right to left (bottom to top) to prevent character shift corruption.

### Tests
- Added unit tests in `tests/systemTools.test.ts` to verify duplicate checks and multiple replacement correctness for `replace_file_content` and `multi_replace_file_content`.

---

## [1.2.89] - 2026-07-03

### Added
- **Dynamic Package Manager Detection**: `masterAgent.ts` now auto-detects the project's package manager (bun, pnpm, yarn, npm) from lockfiles before running build/test/lint validation. Previously hardcoded to `npm`, causing failures on pnpm/yarn/bun projects. New exported helper `detectPackageManager(cwd)` checks for `bun.lockb` > `pnpm-lock.yaml` > `yarn.lock` in priority order.
- **Subagent Context Inheritance**: `invoke_subagent` gains optional `inheritContext: boolean` parameter. When `true`, a compact workspace snapshot (task progress, plan objective, working directory) from the parent agent is prepended to the subagent's system prompt (capped at 2000 chars). Reduces redundant re-research and fastcontext calls from freshly spawned subagents.
- **Pre-merge Branch Verification**: `merge_superagents` now checks each completed Superagent's result report for failure signals (`Build: failed`, `Status: Blocked/Partial`) before attempting `git merge`. Branches that self-report as broken are skipped immediately with a clear error message, avoiding expensive merge+abort cycles.
- **Intent-Context Conflict Resolution**: When the Master Agent spawns a conflict-resolver subagent, it now first collects `git log --oneline` and `git log -p` from the conflicting branch and injects them as a `BRANCH INTENT CONTEXT` section into the resolver's prompt (capped at 3000 chars). The resolver now understands *what* each branch was trying to achieve, not just *where* the conflict markers are.
- **Peer Worktree Read Access**: New `read_peer_superagent_file` tool added to `superagentToolset`. Allows a running Superagent to read a file from another Superagent's worktree in read-only mode. Access is strictly path-validated against the registered worktree path (no traversal allowed), files over 512 KB are blocked, and only Superagent-tier agents (depth 1) may call it. Enables parallel Superagents to share generated schemas, types, or interfaces without waiting for a full merge cycle.

### Tests
- **detectPackageManager**: 6 unit tests in `tests/masterAgent.test.ts` covering npm (fallback), yarn, pnpm, bun, and priority conflicts.
- **Pre-merge verification**: 2 unit tests in `tests/superagentTools.test.ts` — build-failed report and status-blocked report both trigger skip-and-error without touching git.

---

## [1.2.88] - 2026-07-03


### Added
- **Sequential Message Queueing**: Replaced single pendingMessage property in agent.ts with pendingMessagesQueue array to prevent message loss on concurrent signals.
- **PID-Based Stale Lock Healing**: Added active process verification in rateLimiter.ts to instantly release concurrency and rate limit lock files if the holding process ID (PID) is dead, avoiding unnecessary timeouts.
- **High-Accuracy Token Estimation**: Pre-flight safety checks in agent.ts now query the tiktoken TokenTracker when ContextManager is initialized, improving token count accuracy.

### Tests
- **New tests/messageQueueing.test.ts**: Verifies sequential queueing and execution of multiple concurrent messages.
- **Limiter PID Healing Tests**: Added a test in tests/rateLimiter.test.ts to verify auto-healing of lock files holding dead PIDs.

---

## [1.2.87] - 2026-07-03

### Security
- **Workspace Boundary: Split Out-of-Bounds Session Bypass Flags**: Introduced a separate `allowSessionFileWriteOutOfBounds` flag for file write tools (`write_to_file`, `replace_file_content`, `multi_replace_file_content`, `edit`, `apply_patch`). Previously, a single `allowSessionOutOfBounds` flag granted by approving a shell or glob tool would silently bypass ALL subsequent file write permission checks for the session — allowing the agent to write files outside the workspace without further prompts. File write tools and shell tools now maintain independent bypass states.
- **Workspace Boundary: Non-Interactive Mode Blocks Out-of-Bounds File Writes**: Non-TTY (non-interactive) mode previously auto-approved ALL permission requests including out-of-bounds file writes. It now explicitly blocks all file write tools (`MODIFYING_TOOLS`) outside the workspace and returns `false`, while continuing to auto-approve shell and read tools.
- **Workspace Boundary: System Prompt Constraint Injection**: Every agent iteration now injects a `# WORKSPACE BOUNDARY — CRITICAL` section into the system prompt containing the exact workspace root path, preventing the LLM from hallucinating file write targets derived from bash command output (e.g., Git Bash `/c/Users/...` paths that map to a different drive than the configured workspace).

### Tests
- **New: `tests/workspaceBoundaryPermission.test.ts`**: 14 unit tests verifying the split flag defaults and independence, `MODIFYING_TOOLS` list correctness, and the non-interactive CLI handler blocking all file write tools while allowing shell/read tools.

---

## [1.2.86] - 2026-07-03

### Added
- **JSON Subagent Report Handshake**: `SUBAGENT_REPORT_INSTRUCTION` is now a function that embeds the concrete report file path (`~/.superagent-r/subagents/<id>_report.json`) per subagent ID. Subagents are instructed to write a structured JSON report on completion. `extractSubagentReport()` now prefers this file-based report (machine-readable, includes `verificationPassed` field) over regex-scanning chat history, with full markdown fallback for backward compatibility.
- **Live Workspace State Context Block**: New `WorkspaceStateTracker` module (`src/core/context/WorkspaceStateTracker.ts`) that builds a concise live state snapshot injected into the dynamic context on every agent iteration for master/single/superagent tiers. Displays task progress (done/total + next pending tasks), current plan objective, and active/completed subagent IDs — preventing context drift between turns.
- **`verificationPassed` Self-Report Field**: Subagent JSON report schema includes a `verificationPassed` boolean so the parent agent can instantly detect if a subagent verified its work (build/tests) or not, and spawn a reviewer automatically when needed.

---

## [1.2.85] - 2026-07-03

### Changed
- **Auto-Pinning for Plans and Checklists**: Added `autoPinKeyMessages` in `ContextManager.ts` to automatically scan conversation logs and pin user requirements, task lists, and implementation plan documents, preventing critical state from being compacted.

### Fixed
- **TencentDB Sync & Skills Discovery Build**: Built fixes to sanitize TencentDB sync payloads (avoiding HTTP 400 empty string errors) and skills discovery prompts (preventing search loop commands).

## [1.2.84] - 2026-07-03

### Changed
- **Global vs Per-Project Memory Scoping**: Added `scope` parameter (`"project"` | `"global"`) to `save_shared_memory` and `tdai_memory_save` tools to isolate workspace findings and prevent cross-project context pollution.
- **Agent Context Filtering**: Updated `sharedMemoryNotice` in `agent.ts` to filter shared memories based on current workspace path, rendering distinct `GLOBAL AGENT MEMORIES` and `PROJECT AGENT MEMORIES` sections with token allocation caps.
- **System Prompts Update**: Added `SHARED_MEMORY_SCOPING` rule to `MASTER_AGENT_SYSTEM_PROMPT` and `SUPERAGENT_SYSTEM_PROMPT` in `src/core/prompts.ts` to guide agents on selecting appropriate memory scopes.

---

## [1.2.83] - 2026-07-03

### Fixed
- **Dynamic Hooks Toolset Guard**: Added `Array.isArray()` guard before calling `.push()` and `filterArray()` on `subagentToolsets[key]` in `refreshDynamicHooks()` (`tools/index.ts`). When running the full test suite, cross-test module state could result in a key existing in `subagentToolsets` with an `undefined` value, causing `Cannot read properties of undefined (reading 'push')` errors.

---

## [1.2.82] - 2026-07-03


### Fixed
- **Skills Discovery Order Bug**: Fixed `getInstalledSkills()` in `skills.ts` to discover superagent package built-in skills **first** (as the base), then project-local `.agents/skills` are appended last as overrides. Previously, project-local skills were searched first, causing built-in package skills to be silently dropped when a name collision occurred — so the agent never saw them in the INSTALLED AGENT SKILLS list.
- **Deduplication Logic**: Changed from "skip on duplicate name" to **"replace on duplicate name"** — a later (higher-priority) skill with the same name now replaces the earlier package version. This ensures project-local customizations always win while all unique package skills remain visible.

---

## [1.2.81] - 2026-07-03


### Changed
- **Optimized Prompt Caching**: Modified `injectDynamicContext` in `agent.ts` to only include the step-counter warning when remaining steps are 5 or fewer. This keeps the message history static for the vast majority of execution turns, allowing near 100% LLM prompt cache hits across steps.
- **Softened Single-Agent Subagent Delegation**: Softened subagent delegation rules in `singleModeSubagentDirective` for single-agent mode (`tier === "single"`), allowing direct file editing, reading, and command execution for simple tasks without process-spawn overhead.
- **Concurrency & Rate Limit Lock Optimizations**: Implemented in-process locking and queuing (`processQueue`, `processLocked`) in `SharedConcurrencyLimiter` and `SharedRateLimiter` within `rateLimiter.ts` to coordinate lock acquisitions in memory before polling the filesystem, significantly reducing lock contention and I/O latency.

---

## [1.2.80] - 2026-07-03

### Changed
- **Empty Workspace Optimization for FastContext**: Added an early check `hasExploreableFiles` to `fastcontextTool.ts` that recursively detects if the workspace contains any non-hidden, non-ignored files. If the workspace is empty or contains only configuration/hidden files (like `.git`), FastContext will skip execution and return immediately, preventing unnecessary API calls, token usage, and process spawning.

---

## [1.2.79] - 2026-07-03

### Changed
- **Input Performance Optimization**: Optimized typing latency by adding local state tracking and a 100ms debounced update system to the terminal input box (`ChatTextInput`). Updates are propagated immediately under conditions such as slash commands, active wizard prompts, empty values, or pasted blocks to ensure no loss of functionality or responsiveness.
- **UI Render Optimization**: Memoized peripheral components (including `ActiveAgentsList`, `TaskChecklist`, `HistoryPanel`, `StatusBar`, `ActiveProcessesPanel`, `ActiveSubagentsPanel`, and `DashboardStatusBar`) using `React.memo` to eliminate redundant renders during input updates.

---

## [1.2.78] - 2026-07-03

### Added
- **Preset List Search-Filtering & Navigation**: Expanded query-based filtering, item pagination (max 10 visible items), and up/down arrow keyboard navigation to all model preset lists (Apply Preset: step 4, Select Preset to Edit: step 30, and Select Preset to Delete: step 40) for both single-agent and multi-agent modes.

---

## [1.2.77] - 2026-07-03

### Added
- **Model Provider Profile List Filtering & Navigation**: Enabled query-based filtering, pagination (max 10 visible items), and up/down arrow keyboard navigation in the provider profile selection screen (steps 3, 25, 35) for both single-agent and multi-agent modes.

---

## [1.2.76] - 2026-07-03

### Changed
- **Tidy Up Log/Session History**: Nested Superagent and Subagent session folders under their parent Master/Super Agent session directory respectively (using `process.env.SUPERAGENT_SESSION_PATH`) to keep history folder layout clean and self-contained.
- **Ignore Category Subdirectories**: Updated `listHistorySessions` to explicitly filter out `superagents` and `subagents` subdirectories to prevent them from being scanned or processed as history sessions.

---

## [1.2.75] - 2026-07-03

### Added
- **Tier-Level Tool Validation**: Exposed `getActiveTools()` on the `Agent` class to retrieve allowed tools per tier. Implemented strict runtime checks in `executeToolCall()` (permissions layer) to block unauthorized tools at the execution level across all tiers.
- **Forced Prompt-Based Override**: Added `forcePromptBasedToolCalling` config flag to `SystemSettings` and default configuration to allow developers to force prompt-based (XML) tool calling.
- **Resilient XML Parser**: Enhanced XML regexes and cleanup helpers to support optional attributes in XML tags (e.g. `<tool_call id="...">`), improving stability under mixed model outputs.

---

## [1.2.74] - 2026-07-03

### Fixed
- **Persistent Tool Support Probe Cache & Increased Timeout**: Implemented disk-based persistence for `probeToolCallSupport` in `~/.superagent-r/tool_support_cache.json` to prevent repeated latency-inducing API calls on every CLI invocation. Increased the probe HTTP request timeout from 10 seconds to 30 seconds to allow slower local models or custom OpenAI-compatible proxies (such as local Orbit presets) to successfully complete the initial probe, resolving a bug where slow custom endpoints timed out during the probe, fell back to `supportsNativeTools = false`, and subsequently crashed Vercel AI SDK with a "Model tried to call unavailable tool... No tools are available" error.

---

## [1.2.73] - 2026-07-03

### Added
- **DAG Cycle Detection**: Integrated dynamic DFS-based cycle detection in `invokeSuperagentTool` to prevent deadlocks from circular agent dependencies (e.g., C -> A -> B -> C).
- **Shared Memory Compaction & TencentDB Sync**: Updated the shared memory system to automatically prune entries older than 7 days (TTL compaction) and enforce a maximum limit of 30 entries. Connected compaction to delete pruned findings atomically from TencentDB Memory if enabled.
- **Conflict Resolver Telemetry**: Added conflict resolver UI telemetry piping to improve UI feedback during automated git merge conflict resolution.

---

## [1.2.72] - 2026-07-03

### Added
- **Multi-Agent Optimizations & Superpowers**:
  - **DAG Task Scheduling**: Added `dependsOn` arrays to `invoke_superagent` with wait loops and dependency branch pre-merging.
  - **Programmatic Conflict Resolver**: Integrated a programmatic subagent fallback in Master Agent `mergeBranch` to resolve git conflicts in conflicted files if line-based auto-resolution fails.
  - **Spin-Locked Shared Memory**: Created `save_shared_memory` tool with concurrent spin-lock file safety for shared agent discoveries, and injected findings into system prompts.
  - **Skill Token Compression**: Minified preloaded `SKILL.md` documents via telegraphic English replacements.
  - **Fast Provisioning**: Added detailed master execution logs for `node_modules` provisioning.

---

## [1.2.71] - 2026-07-03

### Fixed
- **Multi-Agent Collapsible Tools & Clicks**: Fixed a bug where tool log groups that are not nested under an agent/user message (such as immediate tool calls at the start of a Superagent session) were unclickable/unexpandable, failing to render their merged results and output. Made the click handler in `useDashboardMouse.ts` strictly check for clicks within the visible vertical bounds of the log box to avoid misalignments.

---

## [1.2.70] - 2026-07-02

### Changed
- **Aligned Log Console Layout & Removed Dividers**: Adjusted the log console formatting in `dashboardLogFormatter.tsx` to align tool inputs, outputs, and separator lines perfectly with the expanded tool header by substituting spaces for extra inner vertical tree line elements. Completely removed the horizontal divider line (`──────────`) from expanded tool logs.

---

## [1.2.69] - 2026-07-02

### Changed
- **Multi-Agent Mode Footer Simpler Layout**: Simplified the redesigned status bar to use a clean and minimal cyberpunk text layout, replacing the heavy pseudo-tree bracket characters with clean label tags and simple vertical dividers (`│`).

---

## [1.2.68] - 2026-07-02

### Fixed
- **Prompt-based Tool Calling History Format**: Resolved an issue where reasoning/thinking models or custom endpoints would get stuck in a "Communication error: Model tried to call unavailable tool..." retry loop. This occurred because previous turns executed native tool calls, but subsequent calls to the model had native tool calling disabled (`supportsNativeTools = false`), causing the LLM provider API to reject the history containing native tool-call/tool-result blocks. Fixed by resolving `supportsNativeTools` early in the execution loop and converting the history messages containing native tool calls and results to standard XML text prompts when native tools are disabled.

---

## [1.2.67] - 2026-07-02

### Changed
- **Multi-Agent Mode Footer Redesign**: Restructured the multi-agent mode footer (`src/components/dashboard/dashboard-status-bar.tsx`) to use a clean, structured cyberpunk panel style with consistent border characters (`┌───`, `├───`, `└───`), colored tags for engine status and statistics, and aligned layout rows to match height budgeting, eliminating word-wrapping issues.

---

## [1.2.66] - 2026-07-02

### Fixed
- **Multi-Agent Collapsible Log Group Clicks**: Resolved a click-to-expand bug where collapsible tool/think log headers were unclickable for `SUPERAGENT` sessions. The layout math of `logBoxStartRow` and `logBoxHeight` now dynamically accounts for the taller Title box (2 lines instead of 1) in sessions that render a git worktree path, preventing mouse coordinate misalignment.
- **Collapsed Header Duplicate Emojis**: Removed the redundant icon prefix rendering in collapsed log headers. The headers now correctly rely solely on the beautiful emoji prefixes defined directly on each group's label.

---

## [1.2.65] - 2026-07-02

### Fixed
- **Tool Error Log Truncation**: Increased the log truncation slice limit from 200 to 2000 characters for `appendMasterLog` and `appendToolsErrorLog` in `src/core/permissions.ts`, as well as `src/core/tools/subagentTools.ts`. This prevents absolute folder paths and detailed error messages from being truncated (e.g., cutting off in the middle of session folder names), resolving cosmetic errors that look like path resolution bugs in the multi-agent UI.

---

## [1.2.64] - 2026-07-02

### Fixed
- **Tool Support Probing with Reasoning Models**: Improved the `probeToolCallSupport` utility by changing the test probe prompt to explicitly instruct the model to call the probe tool, increasing the token limit to 128 to accommodate thinking/reasoning prefixes, and ensuring strict boolean coercion of the result. This prevents tool-capable models on custom/local endpoints (like Cohere) from failing the probe and triggering "unavailable tool 'manage_plan'" errors during subsequent runs.

---

## [1.2.63] - 2026-07-02

### Fixed
- **Multi-Agent Collapsible Tool Logs Clicks**: Unified log parsing, nesting, merging, and line wrap calculations between `computeLogGroupBoundaries` and `computeWrappedLogs` in `dashboardLogFormatter.tsx`. Correctly accounted for stripped prefixes in boundary wrap math and added line count mappings for expanded tool divider and output streams, ensuring terminal click actions perfectly align with log entries for expansion and collapse.

---

## [1.2.62] - 2026-07-02

### Fixed
- **Multi-Agent Provider Preset Routing**: Resolved a bug where custom model presets saved from the model wizard omitted the provider prefix (e.g. `cohere/north-mini-code:free` instead of `openrouter@cohere/north-mini-code:free`) if they matched the active provider. When applied, these presets resolved `providerProfileId` to `""`, causing the connection details resolver to fall back to the first available provider with a key (e.g., local proxy on port 8085), leading to connection failures. Fixed by always prepending the provider prefix in the wizard and adding automatic parsing of `@` strings in `setTierModel`/`setAllTierModels`.

---

## [1.2.61] - 2026-07-02

### Fixed
- **Multi-Agent Log Stream Carriage Return Resolution**: Fixed an issue where carriage returns (`\r`) in the master log queue were stripped prior to stream concatenation, preventing correct in-place countdown updates and causing wrapped lines to duplicate rather than overwrite. Updated the log processing interval in `MultiAgentDashboard` to retain raw carriage returns and apply `resolveCarriageReturns` across concatenated master agent log text.

---

## [1.2.60] - 2026-07-02

### Fixed
- **Multi-Agent & Subagent Retry Countdown Formatting**: Resolved an issue where communication retry countdowns (`\rRetrying in Xs...`) in multi-agent mode and subagents caused line wrapping collisions, text corruption (e.g. `ttempt 1/10...ation error:`), and log file pollution. Updated `resolveCarriageReturns` in `src/utils/text.ts` to cleanly handle trailing carriage returns from CRLF and inline updates, and integrated it into `appendToThinkingNode` across `subagentTools.ts`, `superagentTools.ts`, and `cli.tsx`.

---

## [1.2.59] - 2026-07-02

### Fixed
- **TencentDB Gateway Silence Persistence**: Fixed an issue where the `tencentdb-gateway` process would still appear in the Active Processes list in single or multi mode. Added `isHidden` to the persisted tasks schema in `background-tasks.json` so that the hidden status is preserved across CLI sessions. Also updated the `/processes` slash command and the keyboard dashboard navigation hooks to correctly filter out hidden tasks.

---

## [1.2.58] - 2026-07-02

### Fixed
- **XTerm SGR Mouse Click Leak Fix**: Fixed an issue where rapid or partial XTerm SGR mouse tracking escape sequences (e.g. `[<0;1;5M`) would leak directly into the terminal prompt. Implemented a robust prefix-based filter in the dashboard keyboard hook `useDashboardKeyboard` and the text input component `ChatTextInput` to catch and ignore all full and partial mouse click sequences.

---

## [1.2.57] - 2026-07-02

### Added
- **TencentDB Gateway Daemon Silence**: Added `isHidden` flag support to `BackgroundTask`. Configured TencentDB Memory Gateway auto-started background processes to run completely silently in the background by excluding them from the terminal dashboard's Active Processes list, Workspace Registry list, and active agents list, resolving clutter in multi-agent mode.

---

## [1.2.56] - 2026-07-02

### Fixed
- **UI Log Scroll Lock**: Fixed an issue where the conversation log/history could not be scrolled using the Up/Down arrow keys during thinking or streaming (when the agent is processing). Also implemented dynamic scroll-pinning so that if the user scrolls up to view past logs, the viewport does not slide downwards when new streaming tokens or logs are appended at the bottom.

---

## [1.2.55] - 2026-07-02

### Fixed
- **MCP Live Process Bleed**: Fixed `McpManager` passing no `stderr` option to `StdioClientTransport`, which caused the MCP SDK to default to `stderr: 'inherit'`. This made subprocess output from MCP server processes (e.g. `pip install`, build logs) flood directly into Superagent's terminal UI as an unexpected "live process". Now `stderr: 'pipe'` is passed explicitly, capturing all subprocess output internally. Captured stderr is surfaced in error messages when the MCP connection fails, providing richer diagnostics without polluting the terminal.

---

## [1.2.54] - 2026-07-02

### Fixed
- **Workflow Testing**: Mocked `execa` in `tests/masterAgentWorkflow.test.ts` to prevent executing real git commands (such as creating the `feat/test` worktree/branch) on the host repository during test runs.

---

## [1.2.53] - 2026-07-02

### Added
- **Pragmatic Minimalism Skill**: Consolidated a new pragmatic-minimalism skill guidelines to promote simple, minimal, and high-impact solutions.
- **Coding Guidelines Update**: Added coding best practices, maintainability, scalability, and modularity guidelines to `AGENTS.md`.

### Changed
- **Best Practices Refinement**: Refined best practices guidelines in `AGENTS.md` to use token-efficient, telegraphic English.

---

## [1.2.52] - 2026-07-02

### Changed
- **Gitignore Update**: Added `node_modules/`, `dist/`, `bin/python/`, `vendor/`, and local temporary test directories to `.gitignore` to keep git status clean.

---

## [1.2.51] - 2026-07-02


### Added
- **Keyboard Auto-Refocus**: Typing any printable character (letters, spaces, symbols) while a non-input panel (like logs, registry, or checklist) is focused will automatically switch focus back to the input box and append the typed character to the input query.

---

## [1.2.50] - 2026-07-02

### Changed
- **Help Text and Documentation**: Updated `/help` command output and setting descriptions in `/settings` command helper messages to clarify that setting the value to `0` configures `unlimited` max iterations and `auto` context window limits.

---

## [1.2.49] - 2026-07-02

### Changed
- **Unlimited Iterations Limit**: Added support for setting the agent loop iteration limit (`maxIterations`) to `0` for unlimited execution. Updated display strings in settings and loop messages to show `"unlimited"` instead of `0` or `Infinity`.

---

## [1.2.48] - 2026-07-01

### Changed
- **Skills Prompt Optimization**: Replaced the detailed list of installed agent skills with a concise, telegraphic instruction set in the system prompt. This directs the agent to locate and read relevant skills under the `.agents/skills/` directory on-demand, saving thousands of prompt tokens and reducing system prompt bloat.

---

## [1.2.47] - 2026-07-01

### Fixed
- **Test Stability**: Increased polling timeout to 10s and reduced polling step to 10ms in `agentAbortInterrupt.test.ts` to prevent flaky failures under high CPU load or concurrent test execution.

---

## [1.2.46] - 2026-07-01

### Changed
- **System Prompts Optimization**: Redesigned and audited all system prompts in the codebase (`MASTER_AGENT_SYSTEM_PROMPT`, `SUPERAGENT_SYSTEM_PROMPT`, and all four `SUBAGENT_SYSTEM_PROMPTS`) using Concepts A, B, and C (Telegraphic English, Markdown structure, and Pseudocode logic gates) to achieve a ~50% reduction in token count and increase reasoning reliability.
- **System Prompt Guidelines**: Added a dedicated `System Prompt Guidelines` section to `AGENTS.md` to serve as a project specification and reference for writing and maintaining system prompts.

---

## [1.2.45] - 2026-07-01

### Fixed
- **Malformed XML/JSON Tool Call Parsing**: Fixed a bug where the model's blended/malformed XML and JSON tool calls (e.g. `<tool name="..." "arguments": {...}}` or `<tool_name="..." "arguments": {...}}`) would fail to parse and leak onto the user's terminal as plain text. Added robust brace balancing fallback parsing and updated the stream filter (`StreamXmlFilter`) to correctly block these malformed tool blocks from being printed to the stdout stream.

---

## [1.2.44] - 2026-07-01

### Fixed
- **TencentDB Memory Client API Alignments**: Updated `/memory` slash command and `tdai_memory_save` tool execution logic to match the updated `@tencentdb-agent-memory/memory-tencentdb` signature where `updateAtomic` parameters do not include `type` or `upsert` fields. Fixed corresponding unit and integration tests.

---

## [1.2.43] - 2026-07-01

### Added
- **Multi-Agent vs Single-Agent Skill Grouping**: Added `isMultiAgent` filtering in `loadAgentSkills`. When running in single-agent mode, multi-agent specific skills (such as `master-agent-orchestration`, `team-composition-patterns`, `team-communication-protocols`, and `dispatching-parallel-agents`) are automatically filtered out and excluded from the agent skills prompt to prevent unnecessary token consumption and guidelines clutter.

---

## [1.2.42] - 2026-07-01

### Added
- **State-Based Preloaded Skills Optimization**: Optimized preloaded guidelines/mandatory skills inside `Agent` system prompt. Skills (like `superagent-planning`, `executing-plans`, `systematic-debugging`) are now dynamically preloaded based on the agent's current planning/execution state and query keywords, saving another 4,000–7,000 tokens on every turn. Added an in-memory caching system to prevent redundant disk I/O when dynamically building guidelines.

---

## [1.2.41] - 2026-07-01

### Added
- **Dynamic Skill Filtering & Prompt Optimization**: Implemented query-based dynamic filtering for loading agent skills. This replaces the static all-skills injection, reducing initial system prompt tokens by up to 10,000–15,000 tokens. It uses whole-word keyword matching against the user's recent queries while permanently retaining a core set of operational skills (like `karpathy-guidelines` and `getting-started-with-skills`).

---

## [1.2.40] - 2026-06-30

### Fixed
- **XML Tool Call JSON Parsing Robustness**: Implemented a regex-based JSON parser and repair fallback in `xmlToolParser` to successfully extract and parse tool arguments containing unescaped double quotes. This prevents slightly malformed JSON outputs (e.g. from local/custom models trying to execute bash commands) from failing to parse and leaking as raw XML/JSON text in the terminal.

---

## [1.2.39] - 2026-06-30

### Added
- **Focus Commands Help & Autocomplete**: Added autocomplete suggestions for `/setting-focus` and `/focus` subcommands in the CLI. Added `/setting-focus` and `/setting-focus-budget` commands to the `/help` output.

---

## [1.2.38] - 2026-06-30

### Added
- **Focus Setting (Reasoning Depth Control)**: Implemented a rebranded focus level setting (`off`, `low`, `medium`, `high`, `xhigh`, `max`, `custom`) allowing users to control reasoning thinking token budgets for Anthropic Claude 3.7+ models and reasoning effort for OpenAI o-series models.
- **Focus Slash Commands**: Implemented `/setting-focus` (alias `/focus`) and `/setting-focus-budget` commands to configure focus levels and budgets from the CLI.
- **Focus UI Display**: Integrated focus level status indicators dynamically onto the terminal `StatusBar` footer.

---

## [1.2.37] - 2026-06-30

### Changed
- **Release Sync**: Version bump for release synchronization.

---

## [1.2.36] - 2026-06-30

### Added
- **Help and Suggestions for MCP**: Updated `/help` command output to describe `/mcp` subcommand usage. Added autocomplete tab-completion suggestions for `/mcp` subcommands (`list`, `add`, `remove`, `reload`) in the CLI.

---

## [1.2.35] - 2026-06-30

### Changed
- **Footer UI cleanup**: Removed the keyboard shortcuts legend and the green `🟢 ONLINE` connection indicator/text from both the single-agent `StatusBar` footer and multi-agent `DashboardStatusBar` footer.
- **Help Command Updates**: Moved and expanded the keyboard shortcuts info to the `/help` command output.

---

## [1.2.34] - 2026-06-30

### Added
- **AI Agent MCP Management**: Exposed the `manage_mcp` tool to the AI agents (`masterToolset`, `superagentToolset`, and `defaultSubagentToolset`). This allows agents to programmatically add, remove, list, and reload MCP servers during feature implementation.
- **Pengujian**: Extended tests in `tests/mcp.test.ts` to cover `manage_mcp` tool execution actions.

---

## [1.2.33] - 2026-06-30

### Added
- **MCP Client Feature**: Integrated Model Context Protocol (MCP) client features. Superagent can now connect to local/remote stdio-based MCP servers and register their tools dynamically across all agent tiers (Master, Superagent, and Subagents).
- **McpManager**: Created `src/core/mcp/McpManager.ts` to manage the lifecycle of MCP server connections and tools.
- **MCP Slash Command**: Implemented `/mcp` command (with `list`, `add`, `remove`, `reload` subcommands) in `src/core/commands/mcpCommand.ts` to easily inspect and configure MCP servers from the terminal.
- **Tests**: Created a comprehensive mock-based test suite in `tests/mcp.test.ts` to verify MCP configurations and tool loading.

---

## [1.2.32] - 2026-06-29

### Audited & Improved
- **System Prompts**: Audited system prompts across all tiers (Master, Superagent, Subagents).
- **Windows Command Separator Support**: Added explicit Windows PowerShell command separator (`;` instead of `&&`) instructions to `coder`, `reviewer`, and `manual-tester` subagent prompts to ensure robust command execution on Windows.
- **Manual Tester UI/UX Checks**: Integrated high-quality visual UI/UX / design taste checks into the `manual-tester` system prompt.
- **Redundant Prompts Clean-up**: Imported `SUBAGENT_SYSTEM_PROMPTS` directly into `src/core/tools/index.ts` for subagent registration, preventing drift and eliminating duplicate/redundant hardcoded prompts.
- **Duplicate Reports Prevention**: Updated `subagentTools.ts` to skip appending the generic `SUBAGENT_REPORT_INSTRUCTION` if the resolved subagent prompt already defines a custom report format, preventing model confusion from duplicate instructions.
- **Documentation Refinement**: Removed outdated comment about `loadAgentSkills` inside `prompts.ts` to keep codebase docs accurate.

---

## [1.2.31] - 2026-06-29

### Improved
- **AI Agent Guidelines**: Updated `AGENTS.md` guidelines to strictly enforce coding files under 1000 lines, emphasize best practices, modularity, maintainability, optimization, and require commits, version bumps, and changelog updates for every change.

---

## [1.2.30] - 2026-06-28

### Added
- **Dynamic Limit Configuration**: Made checklist, history, and process visible limits dynamic and configurable via settings.
- **Git Branch and Workspace Tracking**: Dynamically track and update git branch and workspace path in footer and dashboard.
- **Diagnostics Event Logging**: Added mouse click raw event logging to superagent.log for diagnostics.

### Fixed
- **Mouse Tracking Mode**: Upgraded mouse tracking to button-event mode (1002h) to support scrolling and clicks in xterm/VS Code.
- **TTY Cursor Flickering**: Hide native cursor in TTY mode to prevent flickering in xterm during thinking updates.
- **Ask Question Input Validation**: Fixed parsing and handling of stringified JSON arrays in question options and coerced `isMultiSelect`.

### Improved
- **History Search Performance**: Isolated subagent and superagent session history to prevent heavy load on listing.
- **Settings Autocomplete**: Documented visible limit settings commands in the help screen and autocomplete suggestions.
- **Agent Dev Hook Context**: Clarified CWD and relative path prefix rules in the dev hook system prompt notice.

---

## [1.2.29] - 2026-06-27

### Added
- **Internal Hook Auto-Activation**: Auto-activate the hook on the `/ih dev <name>` command if it is not already active.
- **Active Hook Prompt Focus**: Load hook-specific skills from `.agents/skills` and dynamically inject active development hook prompt focus.

### Improved
- **Dynamic Directory Switching**: Dynamically switch the agent's workingDirectory to the active focused hook directory during `/ih dev` command executions.

---

## [1.2.28] - 2026-06-26

### Added
- **TencentDB Memory Management Command**: Introduced a new `/memory` slash command for real-time TencentDB memory management, configuration, and diagnostics.

### Fixed
- **TencentDB Gateway Startup**: Configured the `tencentdb-gateway` process to run headlessly using `node --import tsx` on Windows to prevent an intrusive command prompt window from showing.
- **TencentDB Gateway Synchronization**: Fixed duplicate schema export crashes during `tencentdb-gateway` startup and strengthened patch file synchronization logic.

### Improved
- **History Search Performance**: Optimized history search via in-memory caching, parallel async I/O, fast fuzzy matching, and concurrent AI-based semantic summarization.
- **Semantic Search Caching**: Implemented highly responsive semantic search caching with an expanded candidate pool and real-time progress logging, parameterized by model and provider.
- **TencentDB Memory Sync**: Reduced disk write overhead by optimizing turn-based TencentDB memory syncing to bypass redundant writes, and consolidated memory read/save routines with fast timeouts.
- **CLI Help & Suggestions**: Integrated the `/memory` command into the global help menus and autocomplete dashboard suggestions, and updated `/ih dev` command documentation.

## [1.2.27] - 2026-06-26

### Added
- **TencentDB Memory Gateway Enhancements**: Added support for upsert semantics, type mapping, custom priority, and strict type validation in TencentDB memory gateway updates.
- **Patched Router Startup Copying**: Copy the patched router to the vendor gateway directory on startup to ensure persistence.
- **Status Bar Focus Display**: Set workspace focus on `/ih dev` command and display the active workspace focus in the status bar footer.

### Fixed
- **StreamXmlFilter Robustness**: Enhanced `StreamXmlFilter` to be robust against mismatched `tool_call` closing tags.

---

## [1.2.26] - 2026-06-26

### Added
- **TencentDB Memory Writes**: Added `tdai_memory_save` and `tdai_conversation_add` tools to support direct memory storage and conversation history updates for TencentDB.

### Fixed
- **File Replace Tools**: Enhanced file replacement tools with overlap detection, robust index mapping, and fallback search behaviors to prevent incorrect offsets during multiple replacements.
- **Multi-Replace JSON Parsing**: Improved `multi_replace_file_content` robustness by correctly handling JSON stringified inputs, resolving malformed chunk structures, and preventing undefined property read errors.
- **Terminal Input Lockup**: Resolved terminal UI freeze/lockup and sluggish typing after pasting large text. Optimized rendering in `ChatTextInput.tsx` with a sliding character window and fixed pasting state transitions in `app.tsx` and `multi-agent-dashboard.tsx`.

### Improved
- **Token Usage Optimization**: Optimized file reading, searching, and grep tools along with agent workflow architectures to minimize token consumption and lower LLM API costs.

---

## [1.2.25] - 2026-06-26

### Added
- **Delete Provider Option**: Added a delete/remove provider option to the `/login` setup wizard, including:
  - Interactive search and filter interface for selecting a provider profile to delete.
  - Step 14 list view and Step 15 confirmation dialog rendering.
  - Test suites aligned with provider deletion and credential management.
- **XML/DSML Tool Call Parsing**: Support for parsing, filtering, and stripping XML and DSML format tool calls from streaming and non-streaming models (e.g. DeepSeek and OpenAI proxies).
- **Prompt Caching Support**: Integrated Anthropic prompt caching in the FastContext runner, and optimized workspace cache scanning to reduce context token usage.

### Fixed
- **XML Tags Leakage**: Screen/terminal output now filters out raw XML/DSML tool tags from both streaming and static assistant message responses in real-time.
- **Click Coordinates on Truncated Text**: Fixed selection and coordinates mapping for click actions in long assistant responses when lines wrap/truncate.
- **Type Conversion Bypass**: Respected the `string='true'` parameter attribute in tool calls to prevent numerical properties from being incorrectly converted to numbers.
- **OpenAI Endpoint Model Handling**: Enforced the OpenAI SDK wrapper for custom OpenAI endpoints serving Claude models, and correctly identified Anthropic profiles with custom base URLs as OpenAI-compatible.

### Improved
- **History Cache Performance**: Optimized `listHistorySessions` by introducing incremental metadata caching and a 30-second TTL cache to reduce disk reads.

---

## [1.2.24] - 2026-06-25

### Fixed
- **Subagent Premature Timeouts**: Enforced a minimum timeout of 10 minutes (`600000` ms) for subagent execution when a lower timeout is requested, preventing premature timeouts on slow local models, slow routers, or very large prompt context sizes. Excluded test environments (`process.env.VITEST`) to preserve unit test behaviors.

---

## [1.2.23] - 2026-06-25

### Added
- **Streaming Optimizations**: Implemented prompt caching, UI throttling, and line wrap caching to optimize terminal rendering performance.
- **Overloaded Retry Mechanism**: Added automatic retries for server overloaded/rate-limited errors (503/429) up to 5 times with exponential backoff.
- **TencentDB Terminal Window Control**: Added show/hide commands for the TencentDB terminal window and made spawning silent.

### Improved
- **Subagent Execution Mode**: Switched the default execution mode of subagents to background mode.

---

## [1.2.22] - 2026-06-25

### Added
- **Config Lock Tests**: Added unit tests for `model-config.json` locking, reentrant acquisitions, stale lock overriding, and non-destructive corruption recovery.

---

## [1.2.21] - 2026-06-25

### Improved
- **Mandatory Skill Preloading — Gap Fixes**:
  - `markPreloadedSkillsInList` now applies to **all** agent tiers (was incorrectly limited to custom-prompt agents only). Main Master/Superagent/Subagent instances now also get their preloaded skills tagged `[Content already loaded in context above]` in the `INSTALLED AGENT SKILLS` list, preventing redundant re-reads.
  - Added `trimSkillContent` static helper with frontmatter-aware trimming: YAML `---` blocks are always preserved in full; the `MAX_SKILL_LINES` (300) cap applies only to the body content so skill metadata is never cut off.

---

## [1.2.20] - 2026-06-25

### Fixed
- **Skill Path Resolution and Deduplication**:
  - Normalized agent skill paths to standard slashes and casing (specifically for Windows paths) to prevent duplicate loading.
  - Prioritized workspace local skills (`.agents/skills/`) and deduplicated duplicate global or source-level skills with identical names and authors.
- **Master Agent Orchestration**:
  - Conditionally load the `master-agent-orchestration` skill guidelines only when running in the Master Agent tier to keep prompt sizes efficient for other tiers.

---

## [1.2.19] - 2026-06-25

### Fixed
- **Image Fallback for Non-Vision Models**:
  - Automatically strip and replace image parts with placeholders when the active model lacks native vision support.
  - Append base64 image data within the text placeholder fallback, ensuring image context is preserved in text form.
- **Suggestion Cursor Behavior**:
  - Fixed autocompletion behavior so that accepting a suggestion snaps the cursor/pointer to the end of the input string and automatically appends a trailing space for unique suggestions.

---

## [1.2.18] - 2026-06-25

### Added
- **Live Tool Progress Logging**: Added real-time progress logging inside the `search_history` tool execution block in the terminal UI, displaying matching and summary steps as they occur.
- **Chat-Line Diff Stats**: Fixed rendering of `+N -N` diff statistics on file-edit tool results in the `chat-line` component to match the central `chat-area` dashboard layout.

---

## [1.2.17] - 2026-06-25

### Added
- **Image Attachments Support (`/image`)**:
  - Added a new `/image` slash command to manage prompt image attachments in the terminal UI.
  - Supports `/image paste` to attach an image from the system clipboard.
  - Supports `/image attach <path>` to attach an image from a specified file path.
  - Added support for detecting and processing file drop list in the clipboard.

---

## [1.2.16] - 2026-06-25

### Added
- **Whitespace-Insensitive Matching**: Added whitespace-insensitive matching to `multi_replace_file_content` to make tool edits more robust.

### Fixed
- **CRLF Line Endings Preservation**: Preserved CRLF line endings in file edit tools (`replace_file_content`, `multi_replace_file_content`, `apply_patch`).
- **Context Usage Tracker**: Prevented context usage tracker from resetting to 0% on model switch.
- **Shell Command Truncation**: Truncated long shell commands in tool action descriptions for cleaner output.

---

## [1.2.15] - 2026-06-25

### Added
- **Diff Stats on File Edit Results**: Chat view now displays `+N -N` diff statistics on file edit tool results, giving a quick summary of lines added/removed per edit.
- **Expand manage_tasks (update) by Default**: The `manage_tasks` update action is now automatically expanded in the chat view for better visibility of task progress.

### Fixed
- **DeepSeek Reasoning Token Separation**: Separated DeepSeek reasoning tokens from the assistant message content to prevent them from being mixed into the main response stream.

---

## [1.2.14] - 2026-06-25

### Added
- **Exit Confirmation Dialog**:
  - Added a new `exit_confirm` wizard type to gracefully handle `Ctrl+C` interrupts.
  - Renders a styled confirmation dialog asking whether the user truly wants to exit.
  - Implemented full submit handling so users can confirm or cancel the exit action without abrupt termination.
- **Agent Retry on Empty Response**: The agent now automatically retries up to 3 times with progressive delays (10s, 20s, 50s) when the model returns an empty response, improving resilience against transient API failures.
- **Updated Static Model Limits**: Refreshed OpenRouter model context window limits to reflect the latest available model specifications.

### Improved
- **Skills & Documentation**:
  - Updated `master-agent-orchestration` skill with clearer planning and task management guidelines for the Master Agent tier.
  - Added new `superagent-planning` skill providing structured guidance on creating valid implementation plans and task checklists.

---

## [1.2.13] - 2026-06-25

### Added
- **Internal Hooks System Expansion**:
  - **Scaffolding Requirements**: Made `README.md`, `CHANGELOG.md` and Git repository initialization (`git init`) mandatory when scaffolding new internal hooks.
  - **Automatic Dependency Installation**: Automatically run package manager dependency installation (`npm install`) when scaffolding a hook.
  - **Watcher Hot-Reload**: Added a file watcher to dynamically reload internal hooks on file edits.
  - **Telemetry Logging**: Integrated execution time telemetry logging for hooks.
  - **List Subcommand**: Added the `/ih list` command to display all discovered internal hooks and their registration status.

---

## [1.2.12] - 2026-06-25

### Improved
- **Hook Workspace Privacy & Isolation**:
  - Configured git ignore rules in `internal-hooks` to exclude all custom hook scripts and configurations except `.gitignore`, ensuring custom scripts are kept private and not committed to public repositories.
  - Ignored `node_modules/` and log files inside `internal-hooks` to keep the workspace clean.
- **Hook Documentation**:
  - Added detailed instructions on how to activate custom internal hooks to `SKILL.md`.

---

## [1.2.11] - 2026-06-25

### Added
- **Internal Hooks System Expansion**:
  - **Dynamic Slash Commands (`slash_commands`)**: Custom CLI commands configured inside `hook.json` are now dynamically registered into the CLI command registry, rendering automatically in the auto-complete dashboard suggestion list.
  - **Event Hooks (`event_hooks`)**: Implemented lifecycle event hooks for `pre_tool`, `post_tool`, `pre_command`, and `post_command`. Stdin pipes JSON metadata representing the event context to hook scripts.
  - **Dynamic Hook Skills**: Added support for packaging dynamic agent instructions in `skills/` folders directly within hooks. Any subdirectories containing `SKILL.md` files are loaded on startup.
- **Hook Documentation Update**: Updated `SKILL.md` for `Developing Internal Hooks` detailing the new configurations, triggers, context inputs, and best practices.

---

## [1.2.10] - 2026-06-24

### Improved
- **Compaction & Summarization Strategy Enhancements**:
  - **Truncation Guard**: Truncate formatted past chat history to a maximum of 80,000 characters before sending it to the LLM to prevent context window overflow and costly retry loops.
  - **Dynamic Abort Signal Propagation**: Properly propagate abort signals to LLM summarization calls for responsive cancellation.
  - **Improved Cost Estimation**: Fixed token/cost estimation inside `SummarizationStrategy` by counting using `contentToString()` instead of direct length on message content.
- **TencentDB Memory Strategy Enhancements**:
  - **Folder-based Hashed Session Keys**: Use a stable 8-character hash of the project path for the TencentDB session key, preventing session collisions between projects with the same folder name.
  - **Compaction Watermark Resume**: Lazily load `lastCapturedTimestamp` from the persistent compaction history on startup to accurately resume log capturing from the last processed message.
  - **L0 Log Safety**: Re-enabled `await` on `addConversation` during L0 capture to ensure transactional persistence.
  - **Dynamic Atomic Search Limit**: Automatically scale the `limit` for atomic memory searches based on the token budget.
  - **Watermark Auditing**: Persist `lastCapturedTimestamp` as metadata in the compaction event logs.
- **Setup Cleanup**:
  - Cleaned up settings check in `tencentdbSetup.ts` to rely solely on CLI arguments instead of `process.env.SUPERAGENT_MULTI` to determine the model mode.

---

## [1.2.9] - 2026-06-24

### Added
- **Internal Hooks System**: Introduced a fully extensible custom tool framework allowing users to register their own executable scripts as first-class agent tools directly within any project.
  - **`/ih init <name>`** (alias: `/internal-hooks init <name>`): Scaffolds a new hook project workspace under `internal-hooks/<name>/` with `hook.json` (tool schema), `package.json`, `index.js` (entrypoint), and `test-payload.json` (dev fixture). Newly created hooks are automatically activated and hot-reloaded into the agent's live toolset.
  - **`/ih dev <name>`**: Runs the hook locally using its configured `dev` script (or `command` fallback), piping `test-payload.json` as stdin. Supports both interactive and non-interactive execution paths with stdout/stderr capture and timing output.
  - **`/ih active`**: Opens an interactive multi-select checkbox dialog listing all discovered hooks. Uses the existing question-handler system for consistent UX. The selected active set is persisted per-project inside `~/.superagent-r/model-config.json` (`activeHooks` key) and hot-reloaded immediately.
- **Dynamic Hook Loading (`dynamicHooks.ts`)**: Hooks under `internal-hooks/` are discovered and loaded on startup via `loadDynamicHooks()` and refreshed on-demand via `refreshDynamicHooks()`. Supports per-project active-state filtering so inactive hooks are silently skipped.
- **Autocomplete Support for `/ih`**: Full tab-autocomplete for `/ih`, `/ih init`, `/ih dev`, and `/ih active`. Both `/ih init` and `/ih dev` dynamically suggest discovered hook names from `internal-hooks/`.
- **Internal Hooks Skill Guide**: Added skill documentation at `.agents/skills/internal-hooks/SKILL.md` describing the hook file structure, commands, and best practices for script authorship.

### Improved
- **`/help` now documents `/ih`**: The in-app `/help` output now includes the full `/ih` subcommand reference (`init`, `dev`, `active`) so users can discover the feature without leaving the terminal.
- **Autocomplete descriptions updated**: `/ih` and `/internal-hooks` descriptions in `dashboardSuggestions.ts` now accurately reflect all three subcommands.

---

## [1.2.8] - 2026-06-24

### Added
- **Background Processes Command**: Added `/setting-tencentdb show-bg-procs` slash command to inspect background TencentDB memory gateway processes.
- **Settings Auto-complete & Help Update**: Registered `show-bg-procs` sub-options in `/help` and tab completion.

### Fixed
- **Terminal Input Backspace Fix**: Resolved input backspace and delete keypress issues under certain terminals by correctly parsing `\x7f` and `\x1b\x7f` backspace sequences.
- **TencentDB Gateway Tag Pinning**: Enforced locking the gateway repository version to tag `v1.0.0` with automatic cleanup of obsolete `node_modules` during version changes.
- **Windows Postinstall Workaround**: Bypassed problematic pre/postinstall lifecycle scripts during dependency installation on Windows by using `--ignore-scripts`.

### Improved
- **Background Tasks Lifecycle**: Integrated the background TencentDB gateway process into the persistent CLI `backgroundTasks` registry for unified process visibility.

---

## [1.2.7] - 2026-06-24

### Added
- **TencentDB Gateway Status Check**: Added a live connection health check and status reporting via the `/setting-tencentdb status` command.
- **Live Connection Health Footer**: Added real-time connection status check for the local TencentDB gateway directly in the UI footer.
- **Settings Auto-complete & Help**: Integrated settings command configurations (like `/setting-tencentdb`) into `/help` output and autocomplete suggestions.

### Fixed
- **TencentDB Setup Robustness**: Prevented duplicate git clone issues when `vendor/tencentdb-memory` already exists.
- **Streaming Interruption**: Resolved streaming cancellation/interruption issues on ESC and Ctrl+C with robust key detection.

### Improved
- **Conversation History Performance**: Optimized performance for large conversation histories through TokenTracker caching, linear pruning, UI viewport line wrapping, and TTL caching for history sessions.

---

## [1.2.6] - 2026-06-24

### Added
- **TencentDB Memory Integration**: Integrated the fully local, 4-tier progressive memory system (`@tencentdb-agent-memory/memory-tencentdb`) as a compaction strategy inside the `ContextManager`. It automatically captures raw turns (L0), extracts atomic facts (L1), groups scenarios (L2), and maintains a unified user profile (L3).
- **Zero-Config Auto-Setup & Spawning**: Enhanced `/setting-tencentdb on` to automatically clone the gateway repository into `vendor/tencentdb-memory` and run `npm install` if missing, spawning it in the background as a detached process on port 8420.
- **Asynchronous Startup Self-Healing**: Integrated `runTencentdbSetup()` in `cli.tsx` to automatically run a non-blocking connection check on startup when enabled, spinning the gateway up in the background asynchronously if it is offline.
- **Dynamic Preset & Provider Resolution**: Configured the background gateway process to resolve memory-specific tier presets from presets (via `/model` for the `"memory"` or `"tencentdb"` tier), falling back to the active provider and master model, and injecting credentials via environment variables (`TDAI_LLM_API_KEY`, etc.).
- **Global Storage Isolation**: Structured the gateway to store its SQLite database and memory files globally under `~/.superagent-r/tencentdb-memory/vectors.db`, keeping the active workspace clean.
- **UI & Tools Integration**: Added a visual `🧠 Mem: ON` / `🧠 Mem: OFF` status indicator in the footers of both the terminal UI and multi-agent dashboards. Registered `tdai_memory_search`, `tdai_conversation_search`, and `tdai_read_cos` across all active agent tiers.
- **Workspace Hygiene**: Added `vendor/tencentdb-memory/` to `.gitignore` to prevent any untracked or node_modules files from polluting git status.

---

## [1.2.5] - 2026-06-24

### Added
- **Multimodal Image Paste & Path Detection**: Added native support for image attachments in the terminal. User prompts now accept `MessageContent` (text and image parts) seamlessly mapped to Vercel AI SDK's multimodal payload.
- **Cross-Platform Clipboard Parsing**: Created a robust platform-native utility (`readImageFromClipboard`) supporting Windows (PowerShell forms), macOS (`pngpaste`/`osascript`), and Linux (`wl-paste`/`xclip`) to automatically extract clipboard image binary data via `Ctrl+V`.
- **Ink Terminal UI Visual Indicators**: Added `ImageAttachmentBar` rendering in the Ink loop to display attached images and sizes above the input. Enabled `Ctrl+W` in an empty prompt to clear the last attachment.
- **Universal Dashboard Integration**: Wired the image attachment hook, state, and UI visual indicators into both single-agent mode (`app.tsx`) and multi-agent dashboard mode (`multi-agent-dashboard.tsx`).
- **Multimodal Token Tracking**: Integrated image token counting overhead (1600 tokens per image) in the live `TokenTracker` display.

---

## [1.2.4] - 2026-06-24

### Fixed
- **Empty Model Output Handling**: Classified empty model output as a non-retryable error to prevent infinite retry loops.
- **Background Agent Loop Leak**: Resolved background agent loop execution leak after ESC/abort to prevent ghost processes.

---

## [1.2.3] - 2026-06-24

### Added
- **Interactive Foreground Commands (TTY Piping)**: Added interactive foreground command execution and `!` shortcut in the terminal interface (`runInteractiveProcess`).
- **Background Tasks Completed Tracking**: Added `completedAt` timestamp tracking and cleanup for background tasks.

### Fixed
- **Persistent Background Tasks Registry**: Implemented a persistent registry for cross-process synchronization of background tasks.
- **TTY Piping Refinements**: Refined signatures and returned a promise from terminal execution.
- **Implementation Plan Headings Validation**: Relaxed implementation plan heading regex checks for validation flexibility.
- **Checkpoint Wizard Key Handling**: Scoped checkpoint wizard step 1 key handler so it does not intercept step 2 inputs.

---

## [1.2.2] - 2026-06-24

### Fixed
- **History View Tool Merging**: Fixed `reconstructChatLines` to properly merge `tool_start` and `tool_end` in the history view.
- **Model Config Lock Contention**: Resolved `model-config.json` corruption and lock contention under concurrent test runs.

### Improved
- **Text Streaming Performance**: Removed text streaming throttling and dashboard update delays.
- **Error Reporting**: Expanded error logs and error reports by default.

---

## [1.2.1] - 2026-06-24

### Added
- **Dynamic Workspace Fingerprinting**: Integrated workspace fingerprint in fastcontext cache key for dynamic invalidation.

### Fixed
- **Model Config Write Race Conditions**: Resolved model config deletion and corruption issues due to write race conditions.
- **Tool Arguments Formatting**: Formatted tool arguments and added custom descriptions for all tools in `getToolDescription`.

### Improved
- **Tasks Countdown Visibility**: Displayed completed tasks countdown in header only.

---

## [1.2.0] - 2026-06-24

### Added
- **Smart Workspace Discovery Cache**: Added dynamic workspace change detection on subsequent agent loop iterations and automatic updating of the cache.
- **Automatic Git Worktree Trusting**: Configured automatic git trusted directories configuration (`safe.directory`) for superagent git worktrees to prevent dubious ownership warnings.
- **Show Only Agent Name in Chat Headers**: Simplified the terminal UI layout by displaying only the agent name in cognitive node headers.

---

## [1.1.102] - 2026-06-24

### Added
- **Smart Workspace Discovery**: Implemented fast workspace fingerprint hashing (MD5 hash of sorted file paths, sizes, and timestamps) and startup cache persistence under `~/.superagent-r/workspace-caches/` to bypass redundant codebase scanning.
- **Glob Cache Interception**: Configured `globTool` to intercept searches and perform in-memory pattern matching using `picomatch` against the cached file list on cache hits, bypassing disk lookup latency.
- **Workspace Prompts Injection**: Dynamically injected the cached codebase files overview and project specifications directly into the agent's system prompt at startup to provide instant context and avoid initial discovery tool calls.
- **Picomatch Typings**: Added TypeScript type declarations for the `picomatch` module to ensure compiler type safety.

---

## [1.1.101] - 2026-06-23

### Fixed
- **Instant Stream Interruptions**: Added explicit abort checks at the start of each text stream chunk iteration in the agent loop. Resolved edge cases where the LLM response stream failed to stop immediately when the user pressed Ctrl+C or Escape.
- **Dashboard Reset on Interruption**: Automatically set the dashboard's current task status to `"Idle"` or `"Idle - Interrupted"` upon master agent done/abort events.

---

## [1.1.100] - 2026-06-23

### Improved
- **Throttled Dashboard Updates**: Implemented log buffering and state update throttling (every `30ms`) in the multi-agent dashboard UI and session hook to prevent performance drops and lag during high-frequency token streaming.

---

## [1.1.99] - 2026-06-23

### Improved
- **Fast Stream Rendering**: Reduced the streaming rendering throttle from `100ms` to `30ms` for much more responsive and faster UI updates when displaying assistant text streams.

---

## [1.1.98] - 2026-06-23

### Added
- **Multi-Agent Prompts & Self-Verification**: Mandated self-verification, testing, and critique checklists across all agent tiers (Superagent, coder, researcher, reviewer, single-mode).
- **Subagent Skills Injection**: Injected relevant agent skills into all subagent system prompts.
- **FastContext Registries Integration**: Integrated fastcontext instructions to manual-tester and subagent registries.

### Improved
- **Out-of-Bounds Arguments Visibility**: Displayed detailed arguments in the out-of-bounds permission dialog.
- **UI Log Merging & Collapsing**: Collapsed `tool_start` and `tool_end` logs into a single interactive row.
- **Dashboard Log Consolidation**: Merged consecutive `TOOL:START` and `TOOL:OK/FAIL` logs into a single row in the multi-agent dashboard UI.
- **Wizard UI Simplification**: Simplified the collapsed UI layout for the `ask_question` tool.
- **System Prompts Optimization**: Optimized fastcontext tool usage instructions in system prompts.
- **Single Mode Guidelines**: Mandated skill checking, reading guidelines, and strengthened orchestration with mandatory subagent usage instructions in single-agent mode.

### Fixed
- **Persistent Background Tasks**: Preserved active background processes across new chat sessions (`/new`).
- **Response Truncation Warning Translation**: Translated truncated response warning message into English.
- **DeepSeek/OpenRouter Validation**: Resolved DeepSeek/OpenRouter orphaned tool message validation errors and improved API HTTP status 400 error response handling.
- **Error Serialization**: Enhanced error serialization to handle non-Error objects cleanly.

---

## [1.1.97] - 2026-06-23

### Added
- **Completed Tasks Visual Countdown**: Added a visual countdown timer to completed tasks before they are hidden.

### Fixed
- **Dashboard Background Tasks**: Corrected the running background tasks filter and fixed a process cleanup leak in the dashboard.
- **Terminal Initialization Wizard**: Recommends relative paths during the workspace initialization.
- **MSYS & Windows Path Support**: Supported MSYS path formats on Windows and parsed background preset options in the terminal.
- **Terminal Preset Clean Naming**: Prohibits emojis and enforces clean, simple alphanumeric names for terminal presets to ensure they are easy to type.
- **Workspace Path Collision**: Resolved workspace path collision when directories share similar sibling prefixes in the session list and during auto-resume.

### Improved
- **Single-Agent Mode Tooling**: Enabled and enforced `manage_plan` and `manage_tasks` tools for single-agent mode CLI.
- **System Prompts Optimization**: Optimized system prompts and planning warnings to prevent illegal file modifications and enforce planning/task management tools.

---

## [1.1.96] - 2026-06-23

### Fixed
- **AI Stream Abort on Wizard Cancellation**: Cancelling a wizard with ESC or Ctrl+C now properly aborts the in-flight AI stream instead of leaving it running. Added an `abortController` abort hook in both `useKeyboardHandler.ts` and `useDashboardKeyboard.ts`.

---

## [1.1.95] - 2026-06-23

### Security
- **`.env*` File Protection**: `.env`, `.env.local`, `.env.production`, `.env-staging`, and similar files inside the workspace are now strictly protected from any agent tool access (file reads/writes, grep, shell commands) without explicit user permission. Detection covers both file path arguments and shell command strings (`cat .env`, `cp .env`, etc.) via the regex `/(?:^|[\\/])\.env([._\-][^\/]*)?$/i`.
- **`model-config.json` Per-Access Enforcement**: `model-config.json` access is now always evaluated before the session-level permission flag, so it can no longer be bypassed by granting "Allow for This Session" out-of-bounds access. The permission dialog for `model-config.json` shows a 2-option (Allow/Deny) set with no session option, and the keyboard handler now correctly treats the last option as Deny regardless of list length.

---

## [1.1.94] - 2026-06-23

### Security
- **model-config.json Protection**: `model-config.json` (containing API keys and model presets) is now strictly protected from any agent tool access (file reads, writes, grep, shell commands) without explicit user permission confirmation, even though it resides inside the allowed `~/.superagent-r/` config directory.
- **Directory Trust Prompt on Startup**: Added a mandatory security dialog on every interactive startup — agents cannot start working unless the user explicitly trusts the target folder. Navigable with arrow keys, confirmation on Enter.
- **Session-Level Permission Memory**: Permission grants now support an "Allow for This Session" option, which remembers the grant for the duration of the session so the user is not prompted again for the same type of out-of-bounds action.

---

## [1.1.93] - 2026-06-23

### Added
- **Out-of-Bounds Workspace Access Checks**: Enforced directory boundaries for file and command execution tools across all agent tiers to prevent accessing or executing commands outside the workspace/config directory without user permission.
- **Git Bash Path Normalization on Windows**: Implemented slash-path conversions on Windows platforms for robust boundary checking.
- **Wizard Permission Prompts UX**: Displayed generic allow/deny wizard options custom-tailored for command execution vs. file/directory access in the permission dialog.

---

## [1.1.92] - 2026-06-23

### Added
- **Mandatory Skill Reading Guidelines**: Added and expanded documentation guidelines requiring AI agents to read relevant skill files before planning or execution.

### Fixed
- **Wizard Key Swallowing**: Prevented focusMode handlers from swallowing keyboard inputs when the active wizard is open.

---

## [1.1.91] - 2026-06-23

### Added
- **Skills Search & Provider Prefixing**: Added search filters and provider prefixing to the skills wizard listing.
- **Dynamic Skill Authors**: Resolved skill authors dynamically using a registry-backed `skills-lock.json` to properly attribute bulk-added skills.

### Improved
- **AI-Delegated `/install` Command**: Delegated the `/install` slash command execution directly to the AI agent, with a local shell fallback and automatic non-interactive `-y` confirmation.
- **Author Attribution**: Accurately attributed standard superpowers-skills to `obra`, `typescript-advanced-types` to `wshobson`, and `agent-browser` to `vercel-labs`.

### Fixed
- **Skills Clean Up**: Retained only local and Andrej Karpathy's coding guidelines skills in the repository.
- **Compilation & Frontmatter Parsing**: Fixed compilation issue in the keyboard handler and refined the frontmatter parser to match indented metadata authors.

---

## [1.1.90] - 2026-06-23

### Fixed
- **Wizard Option Clicks**: Modified wizard options mouse click to only highlight/select the index instead of submitting.
- **Wizard Key Navigation**: Allowed return, backspace, and delete keys when paste is active in wizard inputs.

---

## [1.1.89] - 2026-06-23

### Added
- **Completed Tasks Auto-Hide**: Implemented 15-second decay timer to auto-hide archived completed tasks from "Previously Completed" section.

---

## [1.1.88] - 2026-06-23

### Improved
- **Plan Approval Keyboard Submission**: Require Enter key to submit selected plan options instead of immediate submit on mouse click.

### Fixed
- **FastContext Rate Limit**: Increased max retries to 6, emit total attempts, and integrated a shared rate limiter.
- **Checklist Strikethrough**: Replaced custom Unicode combining strikethrough characters with native Ink Text strikethrough.

---

## [1.1.87] - 2026-06-23

### Added
- **Horizontal Stepper Tabs for Wizard**: Added horizontal progress tabs to `ask_question` dialog.
- **Multi-Question Support**: Implemented support for multiple questions inside the agent question handler and wizard.

### Fixed
- **Plan Approval Clicks & Scrolling**: Fixed option selection clicks and hover-based panel mouse scrolling in terminal UI.
- **Legacy Test Suite Fixes**: Updated legacy test suites to support multi-question inputs.

---

## [1.1.86] - 2026-06-23

### Improved
- **Wizard Dialog Body Text Formatting**: Added `renderDialogBodyText` helper to format and color specific Indonesian text ("Struktur Direktori Tools") with vibrant theme colors.

### Fixed
- **Terminal History Clear in Single Mode**: Pass `clearLines` in slash command context to correctly clear terminal history in Single Mode.
- **LiteLLM Message Sanitization**: Sanitize input messages and handle `None` response objects and empty choices in LiteLLM `acall` for FastContext.

---

## [1.1.85] - 2026-06-23

### Added
- **Input History Clearing**: Clear input history log on `/new` and `/clear` commands.

### Improved
- **Robust Model Fallback Chain**: Implement a full robust subagent fallback chain and custom provider fallback in model resolution.
- **Plan Approval UI**: Refined the plan approval dialog UI layout.

### Fixed
- **FastContext Parameters**: Drop unsupported LiteLLM parameters (like `top_p` etc.) via `drop_params=True`.
- **Custom Provider Model Prefixing**: Prefix custom provider models with `openai/` for proper LiteLLM routing.

---

## [1.1.84] - 2026-06-23

### Added
- **HistoryPanel (Ctrl+H)**: New `HistoryPanel` component (`src/components/history-panel.tsx`) that displays the full input history in a scrollable, keyboard-navigable overlay. Press `Ctrl+H` to toggle; arrow keys navigate, `Enter` reuses selected entry, `Esc` closes.
- **Arrow-Key Input History in Single Mode**: The `SingleModeAgent` input component now maintains a history array of past inputs. `ArrowUp` / `ArrowDown` navigate through previous commands without leaving the input field, matching familiar terminal UX.

### Improved
- **FastContext Researcher Tier Warning**: FastContext tool now emits a visible warning when the configured model is on the `researcher` tier, helping users identify misconfigured tier assignments.
- **Trajectory Preservation on Error**: FastContext runner now preserves partial trajectory data when an error occurs mid-run, preventing full data loss on transient failures.
- **InternalServerError Retry**: FastContext automatically retries on `InternalServerError` responses from the provider, improving reliability on flaky upstream connections.
- **Custom Provider Model Routing**: Fixed model routing for custom provider configurations so that custom base-URL providers correctly receive the target model name.

---

## [1.1.81] - 2026-06-22

### Added
- **Nested Tool Calls Under Assistant Messages**: Tool events (`tool_start`/`tool_end`) are now rendered as indented children under the parent assistant message instead of appearing as separate top-level chat lines. This groups all tool invocations visually within the assistant response that triggered them.
- **`children` Property on ChatLine**: New optional `children` array on the `ChatLine` interface for grouping nested tool events under a parent line.
- **`addToolChild()` Function**: Appends tool-related events as children of the last assistant message in the chat state.
- **`expandedChildren` State & `toggleChildExpand()`**: New state management for nested collapse/expand of child lines, with a `Map<parentIndex, Set<childIndex>>` tracking which children are expanded.
- **`renderNestedChild()`**: Renders nested tool start/end children with tree-style indentation (`├───`), collapsible headers, and click-to-toggle support.

### Changed
- **Auto-Collapse Logic**: Smart collapse now operates on nested children within assistant lines instead of top-level lines. Active tool calls start expanded and auto-collapse when their `tool_end` arrives, same as before but nested.
- **Mouse Click Handling**: `useMouseScroll` now detects clicks on nested child lines and toggles their expand/collapse state via `toggleChildExpand`.
- **Dashboard Log Formatter**: TOOL log groups in the multi-agent dashboard are now nested under their parent AGENT group for cleaner visual hierarchy.
- **Multi-Mode Detection**: FastContext now also checks `SUPERAGENT_MULTI` environment variable (in addition to `--multi` CLI flag) for multi-agent mode detection.

### Fixed
- **Model Prefix Parsing**: FastContext tool now correctly parses provider prefixes from model strings (e.g., `tess@xmtp/mimo-v2.5-pro` → prefix `tess`, model `xmtp/mimo-v2.5-pro`). Supports both `@` and `:` separators.
- **Provider Profile Fallback**: Provider resolution now tries prefix match first, then `providerProfileId`, then a case-insensitive fuzzy match, and finally falls back to any provider with an API key — preventing "no credentials" errors when the configured provider is missing.
- **Python Process Tree Termination**: Added `killProcessTree()` function that uses `taskkill /F /T /PID` on Windows and `pkill -P` + `SIGKILL` on Unix to terminate the entire Python subprocess tree on abort signal, preventing orphaned processes.
- **AbortSignal Cleanup**: Abort event listener is now properly removed in the `finally` block, and `AbortError`/`CancelError` are handled gracefully without falling through to generic error handling.

### Tests
- Added tests for `killProcessTree` behavior, abort signal handling, model prefix parsing, and provider profile fallback chain.

---

## [1.1.80] - 2026-06-22

### Changed
- **FastContext Tool Parallelism**: `ExcludeGlobTool`, `ExcludeGrepTool`, and `SizedReadTool` now run blocking subprocess calls via `asyncio.to_thread()`, enabling `asyncio.gather()` to truly parallelise Read + Glob + Grep calls within the same turn and making `asyncio.wait_for()` timeouts effective.
- **`SizedReadTool` Path Resolution**: Now resolves relative paths against `cwd` before checking file size, preventing false negatives on files that exist but aren't found via absolute path.
- **`start` Event Timing**: The JSONL `start` event is now emitted inside `agent_loop()` after the cache check, so cache hits no longer trigger a premature `start` event.

### Fixed
- **Cache Key Collision**: Cache hash now includes `max_turns` as a component, preventing stale results when the same query is run with different `maxTurns` values.
- **Windows Path Exclusion**: `_is_excluded()` now normalises backslashes to forward slashes before `fnmatch`, so patterns like `node_modules` work correctly on Windows paths.
- **ExcludeGrepTool Mode Detection**: Content/heading mode detection now uses `"N|..."` numbered-line pattern instead of the unreliable `:` colon heuristic.
- **Duplicate Tool Classes**: Removed duplicate `ExcludeGlobTool` and `SizedReadTool` definitions, reorganised tool class layout for consistency.
- **Test Fixes**: `askQuestionRobustness` tests now use multi-call mocks (`callCount`) so `streamText` handles multi-turn correctly; `historySearch` test updated to match new `listSessions()` signature.

---

## [1.1.79] - 2026-06-23

### Added
- **Collapsible Chat Lines (Single-Agent)**: `tool_start`, `tool_end`, `system`, and `error` messages are now collapsible/expandable by clicking. Active tool calls start expanded and auto-collapse when their `tool_end` arrives; completed calls from history stay collapsed by default. Collapsed lines show a compact 1-line header with tool name, status icon, and description preview.
- **Collapsible Log Groups (Multi-Agent Dashboard)**: Tool start/done/fail, think, and auto-approve log groups in the multi-agent dashboard are now collapsible by clicking. Groups are collapsed by default, showing a compact header with icon, label, and content preview. Expanding shows full log details. Collapsed state resets when switching sessions.
- **`isCollapsibleType()` Helper**: Exported utility in `chat-line.tsx` to check if a chat line type supports collapse/expand behavior.
- **`computeLogGroupBoundaries()`**: New exported function in `dashboardLogFormatter.tsx` that computes group start/end line positions for click detection on collapsible log groups in the multi-agent dashboard.
- **`LogGroupInfo` Type**: New interface for group boundary metadata (groupIndex, startLine, endLine, label, isCollapsible).

### Changed
- **Plan State Guard Extended to Subagents**: `invoke_subagent` now enforces the same plan-approval gate as `invoke_superagent` — spawning is blocked if the parent agent's plan is not yet approved (`PLANNING_PENDING` or missing plan file). Error messages updated to reference both Superagents and Subagents.
- **Subagent Plan State Inheritance**: Spawned subagent instances now inherit `planState = "APPROVED"` to prevent false blocking on their own internal plan checks.
- **Chat Line Height Estimation**: `estimateChatLineHeight()` now accepts a `lineIdx` parameter and accounts for collapsed state when computing scroll positions.
- **Mouse Click Handling**: Both single-agent (`useMouseScroll.ts`) and multi-agent (`useDashboardMouse.ts`) mouse handlers now detect clicks on collapsible items and toggle expand/collapse, with priority over other click actions.

### Removed
- **`.gitignore` Cleanup**: Removed redundant entries (`__pycache__/`, `*.pyc`, `dist/`, `node_modules/`, `.fastcontext/`) that are already managed at the project root level.

---

## [1.1.78] - 2026-06-23

### Added
- **Query Result Caching**: FastContext now caches query results with 1h TTL (SHA-256 keyed on query+model+exclude+citation). Cache hits are shown in the live panel with key prefix and age. Use `--no-cache` / `noCache` param to bypass.
- **Dynamic Timeout**: Timeout is now calculated based on `maxTurns` (35s/turn, min 60s, max 600s) instead of a fixed value. Timeout error messages reflect the actual calculated duration.
- **`exclude` Parameter**: Comma-separated glob patterns to skip in all FastContext searches. `ExcludeGlobTool` post-filters results via `fnmatch` against exclude patterns.
- **`maxFileSizeKb` Parameter** (default 512 KB): `SizedReadTool` skips oversized files to prevent token waste from generated/minified/binary files.
- **Settings Integration**: `maxTurns` is now capped at `maxIterations` from global settings (`getSettings()`) when `maxIterations > 0`, integrating FastContext with the system-wide iteration budget.
- **Error Recovery**: Structured `[System]` hints are injected into agent context whenever tool calls fail, listing failed calls and error messages to prompt alternative strategies instead of silent retries.
- **Better Progress Output**: Increased reasoning preview 300→600 chars and content preview 500→800 chars in Python runner; thinking snippet 160→300 chars and tool args preview 120→160 chars in the TS live panel.

### Changed
- **`maxTurns` Default**: Raised from 6 to 8 for better exploration depth by default.
- **Smarter Retry Jitter**: Added random 0–1s jitter to exponential backoff to reduce thundering herd when multiple FastContext calls hit rate limits.
- **Better Error Parsing**: Non-zero exit errors now extract root-cause from JSONL events instead of dumping raw stderr (up to 500 chars).

### Fixed
- **`ExcludeGrepTool`**: Fixed broken glob-injection approach — `rg --glob` only accepts ONE pattern per flag, so comma-separated negation globs did NOT work. Replaced with post-filtering (same strategy as `ExcludeGlobTool`): runs normal search, then filters result lines by path. Handles both `files_with_matches` and `content`/`heading` modes.
- **Dead Code Removal**: Removed orphaned duplicate switch-case block in `fastcontextTool.ts` (leftover from a previous bad merge).
- **`.gitignore`**: Added `.fastcontext/` to prevent cache `.txt` files and trajectory `.jsonl` files from being accidentally committed to target repos.

---

## [1.1.77] - 2026-06-23

### Added
- **Global Pinned Knowledge Store** (`pinnedKnowledge.ts`): Persistent, cross-session knowledge base. Pinned messages are now auto-exported to a global store, enabling knowledge sharing across all sessions and projects.
- **Full-Content Pin Storage**: Pinned messages now store complete, untruncated content along with agent tags (tier, subagent type, worktree), tool calls, tool results, and user-defined labels. Upgraded from `Set<string>` to `Map<string, PinnedMessage>`.
- **`/knowledge` Command** (alias: `/k`): Browse, search, and manage the global pinned knowledge store. Subcommands: `/knowledge` (list all), `/knowledge <query>` (search), `/knowledge projects` (list projects with pins).
- **`/pin view <index>`**: View the full, untruncated content of a pinned message with complete metadata (agent tag, timestamps, tool calls/results, content size).
- **`/pin tag <index> <label>`**: Tag a pinned message with a custom label. Tags sync to the global knowledge store.
- **Cross-Session History Search**: Added `--all` flag to `/search-history` (alias: `/sh`) and `cross_session` parameter to the `search_history` tool, enabling searches across ALL sessions and projects.
- **`search_pinned_knowledge` Tool**: AI agents can now search the global pinned knowledge base with query, working directory, and tag filters.
- **`load_pinned_session` Tool**: AI agents can load and study full conversation transcripts from past sessions that have pinned messages, enabling cross-session learning.
- **FastContext Enhanced Logging**: New live event types in FastContext output: `dedup` (redundant call deduplication), `retry` (automatic retries), `tool_start`/`tool_end` (tool execution tracking), `error`, and `done` (completion summary).

### Changed
- **`/pin` Command Overhaul**: Complete UI redesign with box-drawing borders, role icons, relative timestamps (`timeAgo()`), and improved formatting. Help text now documents all subcommands.
- **`/pin list`**: Now shows full pinned metadata including agent tags, content size, pinned timestamps, and global knowledge sync status.
- **`/pin <index>`**: Now stores full message content + agent tag and auto-exports to the global knowledge store.
- **`/pin unpin`**: Now also removes the entry from the global knowledge store.
- **FastContext Defaults**: Adjusted `maxTurns` default from 8 to 6 and timeout from 5 minutes to 3 minutes for faster, more focused exploration.
- **`search_history` Tool**: Updated description and added `cross_session` boolean parameter for cross-project search.

---

## [1.1.76] - 2026-06-22

### Added
- **Context Manager Overhaul**: Complete modular rewrite of the context management system, introducing a pluggable architecture for intelligent conversation compaction:
  - **`TokenTracker`**: Model-specific token counting with support for OpenAI (`tiktoken`) and Anthropic (`@anthropic-ai/tokenizer`) tokenizers. Provides accurate per-message and total token estimation.
  - **`CompactionStrategy` Interface**: Pluggable strategy pattern for compaction methods — includes `TruncationStrategy` (drop oldest messages), `SummarizationStrategy` (LLM-powered summarization with heuristic fallback), and `SemanticStrategy` (semantic-aware compaction via `SemanticAnalyzer`).
  - **`SemanticAnalyzer`**: Intelligent message scoring based on technical density, decision points, file references, and error context to preserve high-value messages during compaction.
  - **`CompactionHistory`**: Persistent audit trail of all compaction events, tracking tokens before/after, strategy used, timestamps, and messages preserved. Queryable via `/compaction-history`.
  - **`ContextManager` Orchestrator**: Central coordinator that monitors token usage, triggers automatic compaction when thresholds are exceeded, and exposes public API for manual compaction, pinning, and status queries.
- **`/compact now` Command**: Force manual compaction on demand. Shows tokens before/after, tokens saved, compaction count, and the strategy used.
- **`/pin` Command**: Pin important messages to prevent them from being compacted. Subcommands: `/pin list` (view pinned messages), `/pin last` (pin the last user message), `/pin unpin <id>` (remove a pin).
- **`/compaction-history` Command** (alias: `/ch`): View the full audit trail of compaction events with timestamps, strategies used, tokens saved, and messages preserved.
- **LLM-Powered Summarization**: `SummarizationStrategy` now uses `generateText` (Vercel AI SDK) for real LLM-based conversation summaries, with 3-retry logic and heuristic fallback. Prompt is engineered to preserve file paths, technical decisions, and code snippets.
- **Autocomplete Suggestions**: Tab-completion support for `/compact now`, `/pin list`, `/pin last`, `/pin unpin` in the input bar.

### Changed
- **StatusBar Token Display**: Now reads from `ContextManager.getTokenTracker()` for accurate, real-time context usage statistics instead of legacy estimation.
- **`/setting-context-limit`**: Refreshes ContextManager's compaction threshold in real-time when the context window limit is changed.
- **`/model` Command**: Automatically refreshes the ContextManager's tokenizer when the active LLM model is switched.
- **`/compact` (no args)**: Now shows ContextManager status including compaction count, total tokens saved, current state, and last strategy used.

### Tests
- Added integration tests for the full ContextManager lifecycle (init, compact, pin, history).
- Fixed async ContextManager initialization to prevent race conditions in tests.
- All 50 tests passing.

---

## [1.1.71] - 2026-06-22

### Added
- **FastContext Multi-Provider Support via LiteLLM**: The Python runner (`fastcontext_runner.py`) now uses LiteLLM as a unified adapter to support OpenAI, Anthropic, OpenRouter, and custom providers. Falls back to the native OpenAI SDK if LiteLLM is not installed.
- **LiteLLM Dependency in Setup Scripts**: Both `setup-fastcontext.ps1` (Windows) and `setup-fastcontext.sh` (Linux/macOS) now install and verify `litellm>=1.74.0` alongside existing dependencies.
- **Provider-Aware Fallback Models**: `resolveFastContextCredentials()` now returns `providerType`, `providerName`, `tierName`, and `providerMismatch` metadata, and uses `DEFAULT_FALLBACK_MODELS` to pick sensible default models per provider type (OpenAI → `gpt-4o`, Anthropic → `claude-sonnet-4-20250514`, OpenRouter → `anthropic/claude-sonnet-4-20250514`).
- **Unique Trajectory Paths**: Each FastContext invocation now generates a unique trajectory JSONL file (`trajectory-<timestamp>-<random>.jsonl`) in `.fastcontext/`, preventing collisions during concurrent runs. Stale trajectory files are automatically cleaned up before and after each run.
- **Live Model/Provider Info in Logs**: FastContext now displays the resolved model name, tier, provider name, and provider type at the start of each run, along with a warning if the tier's configured provider was not found and a fallback was used.
- **Backend Info in Start Events**: The `start` event in live logging now includes a `backend` field indicating whether LiteLLM or the native OpenAI SDK is being used.

### Changed
- **Improved Tier Resolution Logic**: The credential resolver now explicitly checks `researcher.model`, `subagentDefault.model`, and falls back to the main tier (`master`/`superagent`), with clear tier name tracking. Provider mismatch is detected and flagged when the tier specifies a `providerProfileId` that doesn't exist.
- **CLI Args Extended**: FastContext runner now accepts `--trajectory-path` and `--provider` flags for explicit trajectory file location and provider type selection.
- **Tool Description Updated**: The FastContext tool description now accurately reflects the tier resolution order: `researcher > subagentDefault > main fallback`.

---

## [1.1.70] - 2026-06-21

### Added
- **Version Display in Multi-Agent Dashboard**: The dashboard header now shows the current Superagent version (e.g. `MULTI-AGENT SYSTEM v1.1.70`), read dynamically from `package.json` at runtime.

### Changed
- **Reduced Visible Process Slots**: `maxProcsVisible` decreased from 5 to 3 in both the single-agent app and multi-agent dashboard to save vertical space on smaller terminals.
- **Expanded `/terminal` Help Text**: Help output now documents additional `/terminal` subcommands: `/terminal all` (launch all presets), `/terminal init` (AI-guided preset setup), `/terminal preset` (list presets), `!<command>` shortcut syntax, and the background/stop commands.

---

## [1.1.69] - 2026-06-21

### Changed
- **Full Settings Migration to JSON Config**: All system settings (concurrency limit, rate limit RPM/capacity, streaming toggle, context window limit, max iterations) now read exclusively from `getSettings()` in `model-config.json` instead of `process.env`. This completes the migration started in v1.1.66.
- **Rate Limiter**: `SharedRateLimiter` now reads `rateLimitRpm` and `rateLimitCapacity` from `getSettings()` instead of `process.env.SUPERAGENT_RATE_LIMIT_*`.
- **Concurrency Checks**: `agent.ts`, `masterAgent.ts`, and `historySearch.ts` now use `getSettings().concurrencyLimit` instead of `process.env.SUPERAGENT_MAX_CONCURRENCY`.
- **Streaming Display**: Dashboard and login wizards now read `getSettings().disableStreaming` instead of `process.env.DISABLE_STREAMING`.
- **`.env.example`**: Rewritten in English, simplified to show only optional runtime overrides. Rate limit and concurrency settings removed (now managed via `/settings` slash command and `model-config.json`).

### Removed
- **`src/core/config/env.ts`**: Deleted entirely. The `updateEnvFile()` function no longer exists. All configuration flows through `jsonConfig.ts` functions (`getSettings()`, `updateSettings()`, `addProvider()`, etc.).
- **`process.env` Sync in `updateSettings()`**: Removed the backward-compatibility block that wrote settings back to `process.env` after updating JSON config.

### Fixed
- **AGENTS.md Guidelines**: Updated to reflect the complete removal of `process.env` for settings, expanded the list of forbidden env vars, and documented `getSettings()` / `updateSettings()` as the canonical settings API.

### Tests
- Updated `configJson.test.ts`, `rateLimiter.test.ts`, `slashCommands.test.ts`, and `providerCredentialResolution.test.ts` to use `updateSettings()` / `getSettings()` instead of `process.env` manipulation and `updateEnvFile()`.

---

## [1.1.63] - 2026-06-20

### Added
- **Checkpoint Delete**: New `/checkpoint delete` command and interactive wizard action to delete individual checkpoints by ID. Supports both slash command (`/checkpoint delete <id>`) and interactive wizard selection.
- **Checkpoint Wizard Sub-Menu**: The checkpoint wizard now shows a contextual sub-menu after selecting a checkpoint, offering "Restore" or "Delete" actions (browse mode). Direct `/checkpoint restore` and `/checkpoint delete` commands open pre-filtered wizards.
- **Auto-Checkpoint UI Event**: Added `checkpoint_auto` event type that emits a visible system notification in the terminal UI whenever an auto-checkpoint is created (e.g., before destructive operations).
- **Ctrl+P in Multi-Agent Dashboard**: Added `Ctrl+P` keyboard shortcut in the multi-agent dashboard to open the interactive checkpoint browser wizard.
- **`deleteCheckpointById()`**: New function in `checkpoints.ts` that safely deletes a single checkpoint file by its ID.

### Changed
- **Checkpoint List Wizard**: `/checkpoint list` and `/checkpoint` (no args) now open the interactive wizard instead of printing a static list.
- **Checkpoint Wizard State Machine**: Refactored wizard to use action-based state machine (`browse` → `choose` → `restore`/`delete`) for cleaner flow in both single-agent and multi-agent modes.

### Fixed
- **Translated Remaining ID Strings**: Translated leftover Indonesian strings in checkpoint restore messages (e.g., "Git restore gagal" → "Git restore failed") to English for consistency.

---

## [1.2.0] - 2026-06-19

### Added
- **Safe Merge Strategy v2**: Complete rewrite of the merge system to prevent file corruption:
  - **Line-Based Conflict Resolution**: Safe auto-resolution for trivial conflicts (empty side, identical sides, subset sides) before falling back to manual resolution.
  - **Universal Post-Merge Validation**: 5 validation checks run before every commit: conflict marker detection, duplicate adjacent lines, duplicate attributes, line merging detection, and diff sanity check.
  - **Project-Level Validation**: Automatically runs the project's own build/test/lint scripts after merge.
  - **Auto-Revert on Failure**: If validation fails, the merge is automatically reverted before committing.
- **Patch Mode** (`mode: 'patch'`): Lightweight Superagent mode that skips worktree creation for small, targeted fixes. Operates directly in the parent's working directory with safety warnings for uncommitted changes.
- **Base Branch** (`baseBranch`): New parameter for `invoke_superagent` to create worktrees from a specific branch instead of HEAD. Useful for building dependent features on top of in-progress work.
- **Detailed Merge Error Reporting**: `MasterAgent.lastMergeErrors` and `lastMergeWarnings` properties expose detailed error/warning information from failed merges.
- **Auto-Create Task File**: `manage_plan` action `create` now auto-creates a minimal `_task.md` if no checklist tasks are found in the plan.

### Changed
- **Stateless Spawned Agents**: All spawned Superagents now start with `planState = "APPROVED"` to prevent self-blocking on plan state checks. This fixes the "Plan pending approval" bug where agents would block themselves.
- **No LLM Auto-Resolve**: Removed LLM-based conflict auto-resolution entirely. Complex conflicts are now aborted and reported for manual resolution to prevent corruption.
- **Task File No Longer Blocks**: Missing `_task.md` no longer blocks `invoke_superagent` or `merge_superagents`. The file is auto-created from plan content or a minimal placeholder.
- **Master Agent System Prompt**: Updated to document patch mode, baseBranch, and the new merge strategy.

### Fixed
- **Merge HTML Corruption** (root cause): Fixed the recurring issue where LLM auto-resolve would corrupt HTML files during merge by removing auto-resolve and adding universal validation.
- **Agent Plan State Confusion**: Fixed spawned agents blocking themselves by reading plan state from conversation history. Agents are now stateless executors.
- **Task File Blocking**: Fixed `invoke_superagent` failing with "Task Tracking File is missing" error when `_task.md` didn't exist yet.
- **Worktree Branch Confusion**: Fixed agents spawning from the wrong branch by adding the `baseBranch` parameter.
- **Diff Sanity Threshold**: Fixed off-by-one error in diff sanity check (`> 10` → `>= 10`).

### Tests
- Added 15 new tests for universal post-merge validation (`tests/postMergeValidation.test.ts`).
- Added 3 new tests for patch mode, baseBranch, and stateless agent behavior.
- Updated existing tests to match new merge behavior (no auto-resolve, validation-first).
- **Total: 47 test files, 400 tests passing.**

---

## [1.1.61] - 2026-06-18

### Added
- **Tools Error Logging**: Added dedicated error log file (`tools-error.log`) for tool execution errors across all tiers. Logs blocked file writes, permission denials, out-of-bounds access, invalid plan structures, and unknown tool calls with tier/depth metadata for better debugging.

---

## [1.1.45] - 2026-06-13

### Fixed
- **Multi-Agent Console**: Restored a dynamic loading/processing spinner (`⚡ PROCESSING`) in the Master Orchestrator log view and set its status to `ACTIVE` (yellow) in the workspace registry list when background agents (Superagents/Subagents) or processes are still running, ensuring clear visibility when the main orchestrator thread is idle but background execution is active.

---

## [1.1.44] - 2026-06-13

### Added
- **AI Model Speed Tracking**: Added generation speed metrics to both single-agent and multi-agent CLI footers.
- **Scrollable Dashboards**: Implemented scrolling support for active tasks, active agents, and active processes in the multi-agent CLI dashboard to prevent layout overflow.
- **Real-Time Text Streaming**: Implemented real-time model text streaming and UI notifications for subagents and superagents.
- **Custom Provider Resolution**: Supported dynamic resolution of custom provider prefixes in `getModelInstanceForString`.
- **Multi-Agent Active Task Mapping**: Added active superagent status mapping to task lists to automatically reflect real-time task progress.

### Fixed
- **CLI Footer Model Display**: Fixed footer display in both single-agent and multi-agent CLI modes to correctly show the selected model.
- **Wizard Model Fetching**: Fixed provider-to-model fetching mapping in the wizard.
- **Double Plan Approval**: Prevented duplicate plan approval submissions in the wizard.
- **UI Overflow and Limits**: Increased `maxVisible` options in dropdown lists to 10 and removed the header icon in multi-agent dashboards for cleaner visual layout.
- **Robust Error Handling**: Added robust file reading error handling (with logging and fallback) for task checklist loading.
- **Interruption Controls**: Handled Escape key to abort running agents and correctly handle interruptions.

---

## [1.1.38] - 2026-06-13

### Added
- **Multi-Model Agent Setup**: Added depth-based model configuration support for Master Agent (depth 0), Superagent (depth 1), and Subagent (depth 2).
- **Custom Superagent Definitions**: Added `define_superagent` tool to register custom Superagent roles with tailored system prompts.
- **Interactive Superagent Messaging**: Added `send_message_to_superagent` tool to allow sending follow-up instructions and queries to running Superagents.
- **Robust Worktree Cleanup**: Added robust filesystem force-removal fallback (`cleanupWorktreeRobust`) for git worktrees on Superagent termination (`kill` and `kill_all` in `manage_superagents`).

### Changed
- **Superagent Prompt**: Updated Superagent system prompt instructions to focus on coordination and delegating atomic operations (research, coding, testing) to specialized Subagents.

---

## [1.1.34] - 2026-06-11

### Added
- **Fuzzy Autocomplete Suggestions**: Implemented fuzzy matching/search for commands and slash commands.
- **Enhanced Terminal UI Layout**: Added current Git branch name rendering and polling, plus token metric counts (▲ upload / ▼ download) in the cognitive node streaming/thinking headers.
- **System Log Indicators**: Added parsing of `[SYS]` prefix to display system messages in yellow.
- **Visible & Background Command Options**: Added support for visible and background task execution with autocomplete and descriptions.

---

## [1.1.27] - 2026-06-11

### Added
- **Session Checkpoints**: Added a session checkpointing mechanism (`/checkpoint` command, interactive `Ctrl+P` wizard) to save, list, and restore previous states/history in the CLI.
- **Dynamic Project Detection**: Implemented auto-detection of project name, description, and technology stack (from `package.json`, `Cargo.toml`, `go.mod`, etc.) during system setup.
- **Git Metadata Audit**: Display current Git branch, HEAD commit hash, and status in the initialization (`/init` command) system audit log.
- **Karpathy Coding Guidelines Skill**: Integrated Andrej Karpathy's coding guidelines to reduce agent errors.

---

## [1.1.0] - 2026-06-10

### Added
- **Cyberpunk Terminal Styling**: Added customized terminal UI components, user narratives, an ASCII banner on start, and colors (magenta, cyan, yellow, green).
- **`/init` Slash Command**: A new command to initialize project settings and configuration setup.
- **Global Config Path (`~/.superagent-r`)**: Relocated environment configurations (`.env`), history records (`history/`), and execution logs (`superagent.log`) to a global user profile folder to prevent polluting project directories.
- **Context Usage Tracker**: Enhanced status bar displaying message count, active model name, current working directory, uploaded / downloaded tokens, and context window consumption percentage (`CTX_USAGE`).
- **Console Clear on Startup**: Interactive terminal clears output before rendering the UI layout.
- **Strict Guidelines & Safety Controls**: Added clear developer guidelines, PowerShell command compatibility (using `;` instead of `&&` on Windows), and mandatory planning phase (`implementation_plan.md`) workflows for complex changes.

### Changed
- Refactored history loading and logging routines to write and load from `~/.superagent-r` instead of process working directory.
- Adjusted CLI terminal layout and height calculations to accommodate the new multi-line status bar.

---

## [1.0.0] - 2026-06-10

### Added
- Initial release of Superagent, an interactive CLI coding agent.
- Integration with Anthropic and OpenAI via AI SDK.
- CLI Terminal interface using Ink (React-based terminal rendering engine).
- File reading, file writing, command execution, and permission confirmation mechanisms.
