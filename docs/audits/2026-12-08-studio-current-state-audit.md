# Audit — Studio Desktop Editor, Current State

**Date:** 2026-12-08
**Repository:** T-Line desktop (`t-line`) + canonical SuperAgent Core
**Baseline:** `3e2f7dc` (`1.3.821`) plus uncommitted working-tree changes from a concurrent agent
**Scope:** Studio tab UI, Studio services, Studio proxy, Core Studio/automation contract
**Type:** Read-only code audit + targeted automated tests + isolated runtime probes. **Not** an installed-desktop certification.
**Reference documents:** `docs/plans/2026-10-27-studio-desktop-editor-agent-control-master-plan.md`, `docs/audits/2026-10-27-studio-desktop-editor-agent-control-implementation-audit.md`

## 1. Verdict

The 2026-10-27 remediation audit records **P0–P7 as DONE**. Against the current tree that conclusion does not hold:

| Master-plan gate | Recorded | Observed on this snapshot |
|---|---|---|
| P2 typed desktop focus + assistant control | DONE | `select_panel` is dispatched by Core and ignored by the desktop; no delivery acknowledgement exists; UI prints "Auto-applied" from an unverified flag |
| P3 realtime events, conflict, idempotency | DONE | No desktop subscriber for the Core SSE stream; the channel is frontend-local only |
| P4 clip NLE parity | DONE | Deleting a clip makes its layer render for the **whole** composition; audio removed from the timeline stays in the MP4 mix; media bin cannot import video |
| P5 real-media E2E | DONE | Core E2E test does pass (verified below) but its contract coverage does not match the desktop editing surface |
| P6 "all files < 1000 LOC" | DONE | `StudioTab.tsx` is 1241 lines and is accepted by a raised ratchet baseline |
| P7 rollout/migration | DONE | Orphaned second-Director components and their tests are still in the tree |

**Status: NOT COMPLETE / NOT CERTIFIABLE.** Several gates are real (see §4), but the persistence, realtime, and desktop-control gates are not.

## 2. Method

- Static review of the Studio UI (`frontend/src/components/Studio*.tsx`, `frontend/src/components/studio/*`), Studio services (`frontend/src/services/studio*.ts`), Studio proxy (`backend/src/studioProxy.ts`, `backend/src/studioWorkspaceAccess.ts`).
- Cross-repo review of the Core Studio contract (`superagent/src/core/motion/**`, `superagent/src/core/tools/motionAgentTools.ts`).
- Targeted test runs (Studio UI suite, Core multi-track suite, Core real-media E2E).
- Two isolated runtime probes against the pure functions involved in the data-integrity findings; probe files were created in the repo root and deleted immediately.

No live GUI was driven: T-Line dev ports 5773/5779 were not listening and the audit was scoped to code + automated evidence. No commit, version bump, or changelog change was made — the working tree is owned by a concurrent agent.

## 3. Findings

Severity: **BLOCKER** = wrong output or data loss, **HIGH** = feature claim not delivered, **MEDIUM** = correctness/quality debt, **LOW** = hygiene.

| ID | Severity | Finding | Anchor |
|---|---|---|---|
| STU-01 | BLOCKER | Deleting every clip of a layer makes that layer visible for the full composition | `superagent/src/core/motion/timeline/evaluateFrame.ts:77` |
| STU-02 | BLOCKER | Removing audio from the timeline does not clear `audioTracks`; the export still mixes the deleted audio | `frontend/src/services/studioClipEdits.ts:307` |
| STU-03 | HIGH | Core Studio events never reach the desktop; edits from the assistant are only reconciled on window focus/manual refresh | `frontend/src/components/studio/useStudioLifecycle.ts:190` |
| STU-04 | HIGH | Dragging an audio item from the Media Bin posts an invalid audio asset id; dragging an image creates a phantom clip with a non-existent `layerId` | `frontend/src/components/studio/StudioMediaBin.tsx:257` |
| STU-05 | HIGH | Desktop-control contract is one-way: `select_panel` unhandled, no ack/timeout, "Auto-applied" badge is not evidence | `frontend/src/components/StudioTab.tsx:415`, `frontend/src/components/SuperAgentToolItem.tsx:396` |
| STU-06 | MEDIUM | Clip muting/locking performs a network mutation inside a `setState` updater → duplicate edits under StrictMode | `frontend/src/components/studio/StudioMultiTrackTimeline.tsx:320` |
| STU-07 | MEDIUM | Undo/redo is a local snapshot stack, not Core history; it can silently revert an agent edit and carries no actor attribution | `frontend/src/components/studio/useStudioState.ts:364` |
| STU-08 | MEDIUM | No risk/approval classification on Studio mutation tools; `replace-composition` is as cheap to call as a rename | `superagent/src/core/tools/motionAgentTools.ts:263` |
| STU-09 | MEDIUM | Core clip invariants are weaker than the UI: cross-kind/locked moves, negative trims, split without `trimOutFrames`, unbounded clip end, no layer-existence check | `superagent/src/core/motion/project/revisions.ts:54`, `superagent/src/core/motion/schema/validation.ts:132` |
| STU-10 | MEDIUM | The timeline is a layer-visibility editor, not a media clip editor: no video import, no thumbnails/waveforms, source trims are never consumed by the renderer | `frontend/src/components/studio/StudioMediaBin.tsx:174`, `frontend/src/services/studioClipEdits.ts:64` |
| STU-11 | MEDIUM | Repo and design-system rules violated in the Studio surface: 1241-line module, 29 native selects, 228 hardcoded hex values, 3.93:1 small text | `frontend/src/components/StudioTab.tsx`, `frontend/src/components/studio/*` |
| STU-12 | MEDIUM | Dead second-Director surface and unused contracts still shipped and still tested | `frontend/src/components/studio/StudioDirectorSection.tsx`, `frontend/src/components/studio/StudioQuickDirectPanel.tsx` |
| STU-13 | LOW | Misleading refresh no-ops, inverted `versionMatch`, `any` leaks, advertised shortcuts that do not exist, handoff actions untested | `frontend/src/components/StudioTab.tsx:501` |

### STU-01 — Deleted clip ⇒ layer visible everywhere (BLOCKER)

`evaluateFrame` gates a layer only when at least one multi-track clip references it:

```ts
const associatedTracks = project.composition.tracks.filter(t =>
  t.clips.some(c => c.layerId === layer.id)
);
if (associatedTracks.length > 0) {
  ...
  if (!hasActiveClip) values.opacity = 0;
}
```

Once the last clip referencing a layer is lifted/ripple-deleted, `associatedTracks.length === 0`, the gate is skipped, and the layer renders for the entire duration. Probe output (isolated script, deleted afterwards):

```
opacity @f50, no tracks field: 1
opacity @f50, empty video track (clip deleted): 1
```

Expected: `0`. This inverts the meaning of "Delete Clip" / "Lift Del" / "Ripple Delete" and also affects `delete-clip` issued by the assistant.

**Required fix:** decide canonical semantics (a track carrying an empty clip list must hide layers that were previously clipped), then test exactly this transition in Core, not only in the React timeline.

### STU-02 — Deleted audio survives in the MP4 mix (BLOCKER)

`syncClipsToComposition` writes `composition.audioTracks` only when the audio lane still has clips:

```ts
const audioTrack = tracks.find(t => t.kind === 'audio');
if (audioTrack && audioTrack.clips.length > 0) {
  comp.audioTracks = audioTrack.clips.map(...);
}
```

There is no `else` branch, so deleting the last audio clip leaves the old `audioTracks` in place. The encoder mixes from `audioTracks`, not from `composition.tracks` (`superagent/src/core/motion/assets/motionAudio.ts:139`, `superagent/src/core/motion/render/ffmpegEncoder.ts:105`). Probe output:

```
audioTracks after deleting all audio clips:
[{"assetId":"audio-aaaa…","startFrame":0,"volume":1}]
```

The clip disappears from the timeline while the audio remains in the export — silent, user-invisible divergence between project and artifact. Track `muted` is also not projected into `audioTracks`, so muting the audio lane never mutes the render.

### STU-03 — Realtime is local-only (HIGH)

- Core exposes `/api/motion/events` SSE and T-Line's proxy allowlists `/events` (`backend/src/studioProxy.ts:31`).
- The desktop never opens that stream: `frontend/src/services/studioApi.ts` contains no `EventSource`/stream helper.
- `studioControlChannel` is an in-memory `EventEmitter`; the only `emitEvent` caller is `StudioTab` itself, broadcasting its own local revision (`frontend/src/components/StudioTab.tsx:448`).
- Reconciliation happens on `window` `focus` and only when `latest.revision > project.revision` (`useStudioLifecycle.ts:209`).

Consequence: when the assistant edits a project while the Studio tab is open and the window is already focused, nothing refreshes until the user refocuses the window or manually refreshes. The events are not sequenced for replay either, so a reconnect cannot catch up incrementally.

### STU-04 — Media Bin drag payload is wrong (HIGH)

The bin builds item ids that are **not** asset ids, then sends the item id as the asset id:

```ts
// audio item
id: `audio-${idx}-${track.assetId}`
...
e.dataTransfer.setData('application/json', JSON.stringify({
  assetId: item.id, name: item.name, kind: item.kind, durationFrames: 90,
}));
```

On drop the timeline stores `clip.assetId = "audio-0-audio-<hash>"`; `syncClipsToComposition` copies it into `audioTracks`, and Core rejects it (`validateMotionAudio` requires `/^audio-[a-f0-9]{64}$/`). Result: a failed save with a schema error after a normal drag.

For images the same payload sets `assetId = layer.id`, and the drop path skips the "existing clip" merge because the payload has no `layerId`; a second clip is created with `layerId: layer-image-<timestamp>`, a layer that does not exist, so selecting it drives the inspector to nothing.

### STU-05 — Desktop control is one-way (HIGH)

Core now emits a coherent typed action (`superagent/src/core/tools/motionAgentTools.ts:460`), and the console auto-dispatches it (`frontend/src/components/SuperAgentConsoleUtils.ts:340`). But:

- `StudioTab`'s handler covers only `open_project`, `seek_timecode`, `select_clip`; **`select_panel` is silently dropped** (`StudioTab.tsx:415-443`), although `StudioControlAction` declares it.
- `select_clip` highlights and selects, but does not scroll the lane into view.
- `getRecentReceipts()` exists but has no production consumer, so "delivered/refused" is never computed.
- The chat card prints **"Auto-applied to Studio"** from `result.delivery === 'dispatched'` (`SuperAgentToolItem.tsx:396-402`), i.e. from a constant the Core returns before any desktop handler ran.
- `pendingAction` replay is capped at 5 seconds and keeps only the latest action, so a slow tab mount or two rapid focus commands lose intents.

### STU-06 — Side effects inside state updaters (MEDIUM)

`toggleMute`/`toggleLock` call `onCompositionChange(...)` inside `setTracks(prev => …)`. React StrictMode (enabled in `frontend/src/main.tsx`) double-invokes updater functions in development, so one click can issue two revisioned writes; in concurrent rendering an updater may also run for a render that never commits. The write belongs in the event handler, after computing the next tracks.

### STU-07 — Undo stack is independent of Core history (MEDIUM)

`restoreHistory` replays a React-local composition snapshot with `replace-composition` at the **current** revision. Two consequences:

- An agent edit made after the snapshot was recorded is not in the stack but is silently overwritten by "Undo" (the revision guard passes because the caller pins the latest revision).
- No actor/provenance is stored per entry, so the UI cannot say "undo the assistant's trim" vs "undo my move".

Master plan §7 requires undo/redo and project history to work "across both human and agent edit operations".

### STU-08 — No approval/risk layer for Studio mutations (MEDIUM)

`studio_edit_project` and `studio_clip_edit` accept `edits`/`operation` with no destructive classification, no approval binding, and no receipt field naming the approving policy. A bulk `replace-composition` is authorized exactly like a text rename. This matters most under permissive execution policies; note that a separate, uncommitted execution-policy panel is being written in this same working tree, which may address part of this once it lands.

Idempotency itself is implemented in-process (10-minute `Map`, success-only) and revision conflicts return a structured `{ conflict: true }` — that part is genuinely present.

### STU-09 — Core accepts states the UI forbids (MEDIUM)

- `move-clip` does not check `fromTrack.kind === toTrack.kind` nor `track.locked` (`revisions.ts:96`), so an agent can move a video clip into the audio lane or edit a locked track.
- `trim-clip` permits `startFrame` to go negative and does not keep `trimIn/trimOut` consistent with the resulting duration (`revisions.ts:82`).
- `split-clip` does not update the first clip's `trimOutFrames` (`revisions.ts:67`) while the frontend splitter does (`studioClipEdits.ts:37`).
- Validation checks id/type/range, but not that `clip.layerId` exists, that `startFrame + durationFrames <= durationFrames`, or that `clip.kind` matches the enclosing track kind (`validation.ts:162-195`).

Divergent rules on the two sides of the boundary are how the two editors drift apart.

### STU-10 — The "NLE" has no media clips (MEDIUM)

- The bin derives its "assets" from layers and `audioTracks`; it imports PNG/JPEG/WebP and WAV only (`StudioMediaBin.tsx:174-202`). There is no video upload path in `studioApi`.
- "Thumbnails" are Lucide icons; no duration/fps/resolution probe, no waveform in the bin, no asset index call.
- `trimInFrames`/`trimOutFrames` are persisted and edited but are not read by `evaluateFrame` or the encoder. Trimming a clip changes when a layer appears, never which source frames are shown, because there is no source media behind a clip.
- One audio lane is derived for all audio tracks, so the promised "2+ audio tracks" is one lane with several clips.

This is defensible as a first slice, but the master plan's P4/P5 wording ("clip-based multi-track editor", "media import, waveforms, proxies") is not what exists.

### STU-11 — Repo/design rules violated (MEDIUM)

- `frontend/src/components/StudioTab.tsx` = **1241** lines. `bun scripts/ratchet-file-length.cjs --check` exits 0 only because `frontend/src/components/__tests__/fileLengthBaselines.json` lists it at 1241; the hard limit in `AGENTS.md` is 1000.
- **29** native `<select>` elements across Studio components (27 excluding the two orphaned Director files); r-ui Law 9 bans them.
- **228** hardcoded hex colors in the Studio surface, against a token system that already exposes `--bg-main`, `--bg-card`, `--border-color`, `--text-main`, `--color-primary` and `data-r-ui-theme`/`data-r-ui-accent`. The Studio stays black/cyan when the user selects a light, Dracula, Nord, or emerald-accent theme.
- Small tertiary text uses `text-zinc-500` on `#0e1017` ≈ **3.93:1**, below WCAG AA 4.5:1 (many 9–10 px labels: timecodes, hints, metadata).

### STU-12 — Removed Director still shipped (MEDIUM)

`StudioDirectorSection.tsx` (544 lines) and `StudioQuickDirectPanel.tsx` (440 lines) have no production importer; only `StudioQuickDirectPanel.test.tsx` (6 tests) renders them. `useStudioState.ts` still carries the Director state and handlers (`motionPrompt`, `promptImages`, `attachDirectorImages`, `attachDirectorFile`, `submitStudioPrompt`, `loadDirectorSnapshots`, ~230 lines) that no component uses. `StudioEditIntent` and `StudioOperationReceipt` are declared but never consumed; so is `getRecentReceipts()`.

Shipping the second-Director code path alongside "Director removed" tests creates a false green and keeps a prompt-to-video entry point reachable by future imports.

### STU-13 — Hygiene (LOW)

- `StudioTab.tsx:501-504`: `if (latestScheduler) s.scheduler;` etc. are no-ops — the refresh button never updates scheduler/storage/queue-recovery/supervisor state.
- `useStudioState.ts:625`: `versionMatch` returns `a !== b`, i.e. it means "version differs".
- `handleMediaContextMenu(e, item: any)` and `railTabs … icon: any` leak `any` into a "type-safe" surface.
- Context-menu titles advertise `Ctrl+Z`, `Ctrl+B`, `Del`, `Ctrl+D`, `Space`, but no Studio keyboard handler exists; clip elements are `role="button" tabIndex={0}` with no `onKeyDown`, so they are focusable but not operable.
- No test dispatches `open_project`/`seek_timecode`/`select_clip` into `StudioTab`; the only handoff test covers `useStudioHandoff`. All 21 `StudioTab` tests mock `studioApi`, and fixtures carry no `tracks`, so the contract bugs above cannot surface.

## 4. What does hold up

- **Workspace trust:** `studioWorkspaceAccess` requires a registered local workspace, `realpath`, exact path match, server-side service token, and Core-side trust; the proxy enforces a route allowlist, method matrix, conflicting-workspace rejection, and payload caps. `useStudioHandoff` now fails closed on unknown workspaces (AUD-03 fix is present).
- **Revision discipline:** every mutation carries `expectedRevision`; conflicts surface as `MotionRevisionConflict`/`{ conflict: true }`; the UI re-inspects on conflict.
- **Idempotency:** in-process operation cache keyed by `operationId`, pruned to 10 minutes.
- **Real render path:** Core's real-media E2E test ran here with FFmpeg present and verified a real H.264 MP4 (`ftyp`, size, SHA-256) for a 45-frame project.
- **Test suites pass:** Studio UI 6 files / 51 tests; Core multi-track + real-media 6 tests.

## 5. Verification ledger

| Check | Command | Result |
|---|---|---|
| File-length ratchet | `bun scripts/ratchet-file-length.cjs --check` | exit 0, but lists 5 offenders incl. `StudioTab.tsx 1241`; baseline file raised to match |
| Studio UI suites | `cd frontend && bun --bun x vitest run --config vite.config.ts <StudioTab|StudioMultiTrackTimeline|StudioMediaBin|studioClipEdits|studio/__tests__>` | 6 files, **51 passed** (15.4 s) |
| Core multi-track + real-media | `cd superagent && bun --bun x vitest run tests/motionMultiTrackClipEdits.test.ts tests/studioRealMediaE2E.test.ts` | 2 files, **6 passed** (1.6 s), FFmpeg present at `C:\ffmpeg\bin\ffmpeg.exe`, MP4 assertions executed |
| Audio deletion probe | isolated `bun` script calling `syncClipsToComposition` | deleted audio still present in `audioTracks` |
| Deleted-clip visibility probe | isolated `bun` script calling Core `evaluateFrame` | opacity `1` at frame 50 after the layer's only clip was removed |
| Contrast probe | isolated WCAG calculation | `#71717A` on `#0E1017` = 3.93:1 |
| Handoff contract coverage | code search | `select_panel` emitted by Core, unhandled in desktop; no ack consumer; no handoff test |

## 6. Remediation plan

### Sprint 1 — Stop wrong output (blocks any "done" claim)
1. **STU-01:** define clip-deletion semantics in Core; gate visibility when a track exists but has no clip for that layer; add a Core test asserting opacity `0` after the last clip is deleted.
2. **STU-02:** always project the audio lane (including empty) into `audioTracks`; carry `muted` into the mix; add a test that renders after deleting all audio and asserts no audio stream.
3. **STU-04:** put real `assetId` and `layerId` in the drag payload; forbid a new clip for an existing layer; add an integration test that drags an audio asset and receives a valid save.

### Sprint 2 — Make the control channel truthful
4. **STU-03:** subscribe the desktop to `/api/studio/events` through the existing proxy; replay by sequence; dedupe by operation id; reconcile on reconnect. Delete the local self-broadcast or mark it internal. Reuse the cursor/`seq`/gap pattern already proven in `frontend/src/components/CoreAgentTimelineStream.ts` instead of inventing a second streaming protocol.
5. **STU-05:** implement `select_panel`, scroll-to-clip, and a real ack (`delivered/refused/timeout`) surfaced to the chat card; remove "Auto-applied" unless an ack exists. Preserve queued actions instead of a 5-second single slot.
6. **STU-06/07:** move writes out of updaters; back undo/redo with Core history (or label entries with actor + revision) so agent edits are never silently reverted.

### Sprint 3 — Contract parity and honest scope
7. **STU-09:** enforce track kind/lock, trim bounds, split trimOut symmetry, clip-end ≤ duration, layer existence; share one fixture set between Core and T-Line tests.
8. **STU-10:** either implement a real asset index + video import + thumbnails and source trims, or re-word P4/P5 to "layer-visibility timeline" and stop advertising media clip editing.
9. **STU-08:** add risk metadata to Studio mutation tools and require approval for `replace-composition`, bulk edits, deletes, and exports.

### Sprint 4 — Rules and cleanup
10. **STU-11:** split `StudioTab.tsx` below 1000 lines (rail, drawer, stage, inspector, timeline dock as sections); replace native selects with `CustomSelect`; map hex values to the token system and verify across `theme-light`/`calm`/accent changes; raise small-text contrast to ≥4.5:1.
11. **STU-12/13:** delete the orphaned Director components, Director state, unused contracts, and their tests; fix the refresh no-ops; implement or remove advertised shortcuts; add keyboard operation for clips and one dispatch test per control action.

## 7. Limitations

- No packaged-app or live-GUI session was exercised; findings are static-analysis and automated-test evidence. STU-11's theme breakage and STU-05's silent drop are proven from code paths, not screenshots.
- The working tree is being modified concurrently (chat policy panel, context-menu refactors, deletions), so line numbers are a snapshot of 2026-12-08 ~16:55 Asia/Jakarta.
- SuperAgent also has uncommitted changes; the Core behavior cited is from the current files, not from a released tag.

## 8. Remediation pass — STU-01…STU-05

Applied on 2026-12-08 after the audit. STU-06…STU-13 remain open.

| ID | Status | Change | Proof |
|---|---|---|---|
| STU-01 | Fixed | `trackedLayers` added to the Core composition schema; `evaluateFrame` gates any timeline-owned layer, `delete-clip`/`set-tracks` keep ownership, `add-layer` releases it; T-Line sync carries ownership across the pre-delete arrangement | Core test "hides a timeline layer after its last clip is deleted…" (opacity 0 after delete, baseline opacity restored when the clip returns) |
| STU-02 | Fixed | `syncClipsToComposition` always projects the audio lane (empty ⇒ `audioTracks: []`), maps lane mute to `volume: 0`, and drops the legacy `audio` field | `studioClipEdits` 11/11, including stale-audio, muted-lane and legacy-audio assertions |
| STU-03 | Fixed | New `studioEvents.ts` subscribes the desktop to `/api/superagent/studio/events` with authenticated SSE, bounded reconnect, frame validation and connection callbacks; the lifecycle reconciles by inspecting the latest revision; the proxy no longer times out `/events` | `studioEvents.test.ts` 2/2; full frontend 777/777 |
| STU-04 | Fixed | Media Bin drag payload now carries the real `assetId` and `layerId`; dropped assets reuse their layer instead of inventing one; new clip ids are collision-free | `StudioMediaBin` drag test; `StudioMultiTrackTimeline` drop test asserts the saved audio asset id |
| STU-05 | Fixed | `select_panel` is handled through `useStudioControlActions`; clip selection resolves its layer, scrolls the lane and reveals the timeline dock; Core reports `delivery: "queued"`; the chat card reports `queued` vs. `Handled by Studio tab` from real handler receipts instead of claiming "Auto-applied" | `StudioTab` handoff tests 2/2 (seek frame, clip highlight, foreign-workspace rejection); `SuperAgentToolItem.studio` 5/5; Core E2E updated to `queued` |

Ratchet: extracting the control-action hook moved `StudioTab.tsx` from 1241 to 1214 lines and the baseline was ratcheted down accordingly.

