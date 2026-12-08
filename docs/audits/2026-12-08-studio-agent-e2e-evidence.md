# Studio Agent — per-project sessions and E2E attempt (2026-12-08)

Follow-up to the dedicated Studio agent chat (`1.3.825`). Scope of this pass: **next steps 1 and 3** from that report.

## 3 — Conversation per project (done)

- `studioAgentSessionIdFor(workspace, projectId?)` now keys the stable `studio-` session by **workspace + project id** (`tline.studioAgentSession.v2.<workspace>::<projectId>`), with a workspace-wide thread only when no project is open.
- Switching the Studio project switches the session and the visible thread; switching back reuses the same Core session and the in-memory transcript. The Core keeps each project's durable thread.
- Proof: `frontend/src/services/__tests__/studioAgentSession.test.ts` (5/5) asserts distinct ids per project, stable reuse, workspace fallback, and the bridge URL/profile. Full frontend suite stays green.

## 1 — Live E2E attempt (partially blocked, evidence recorded)

### What was proven deterministically

Added to `superagent/tests/server.test.ts` (real HTTP server, not a mock):

| Assertion | Result |
|---|---|
| `POST /api/init` with `agentProfile: "studio"` but no `studio-` id → `400 STUDIO_SESSION_ID_REQUIRED` | passed |
| Studio init returns `agentProfile: "studio"`, session record carries the profile | passed |
| That session's agent exposes **exactly** the nine Studio tools and no `run_command`; prompt contains `Studio Editor Agent` + `expectedRevision` | passed |
| Re-init of the same id without the profile → `409 SESSION_PROFILE_MISMATCH` | passed |
| A normal chat session keeps the full toolset (`run_command` present) and `agentProfile: null` | passed |

`tests/server.test.ts` = **70/70 passed**.

### What the live model run did and did not prove

Two attempts against an isolated, test-owned Core (port 7899, private config dir, copied preset) produced:

- `INIT 200 {"agentProfile":"studio"}` — the profile reaches the Core session.
- `CHAT 200`, then a completed turn with **no tool call and an empty assistant message** (history `messageCount: 2`, empty content; 96 completion tokens). The configured preset (`silah` → token-router `deepseek-v4.1-flash`) returned no tool call for the Studio-only schema in this environment.

A parallel attempt against the **shared Core on 7888** was invalid because that process predates the profile change: `init` returned `agentProfile: undefined`, and the agent advertised `media_inspect`/`inspect_port`, i.e. the general toolset. The shared Core was **not restarted** (owned by another agent), so no conclusion about the profile can be drawn from it.

Consequently the full chain "type in the panel → agent edits → timeline highlight" is **not live-proven yet**. The pieces are each verified:

- transport/session/profile: HTTP integration test above;
- Studio edit and clip tools: `motionMultiTrackClipEdits` + real-media E2E (7/7);
- panel wiring: `StudioAgentPanel` 4/4, `studioAgentSession` 5/5;
- handoff/highlight action: typed `StudioControlAction` tests plus the desktop handler tests from `1.3.824`.

### Why the run stopped there

The isolated Core was deliberately private and short-lived; the shared Core must not be restarted for QA while other sessions use it. A live run needs either (a) a Core restart that loads this build with a model that emits tool calls, or (b) a scripted chat-completions stub in the private Core config so the loop is deterministic. Neither is safe to do silently against the shared process.

### Next attempt (recommended)

1. Restart the primary Core on the built `1.3.826+` source (operator action), then run one Studio turn from the panel and verify revision + timeline highlight.
2. Or point a private test Core at a stub `/v1/chat/completions` that returns `studio_inspect_project` → `studio_edit_project` → `studio_desktop_focus`, for a model-independent E2E of the loop.
