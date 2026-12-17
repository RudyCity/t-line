# Session Ownership and Concurrent Clients

A SuperAgent Core serves T-Line, the CLI, and MCP callers from one process. This
guide records the ownership rule that makes those clients safe to run together,
and what each client must do when it is rejected.

## One session ID, one workspace

Core keys a live session by `clientMode:sessionId` and rejects `POST /api/init`
with HTTP 409 `SESSION_BOUND_ELSEWHERE` when the ID is already bound to another
workspace, mode or client mode. The rejection is permanent for that pair while
the binding exists: retrying the same `(workspace, sessionId)` can never succeed.

Two layers enforce it (`src/core/runtime/sessionBinding.ts`):

1. **Live binding** — the in-memory `activeSessions` entry, if present.
2. **Durable history** — when no live entry exists (Core just restarted, or the
   binding was released), the `working_directory` stored for that session in
   SQLite still decides. A restart therefore cannot silently adopt a chat into
   whichever workspace happens to initialise first.

A project that was genuinely renamed on disk can opt in explicitly with
`{"allowWorkspaceMove": true}` on init. It is never inferred.

## What clients must do

| Situation | Correct action |
|---|---|
| 409 `SESSION_BOUND_ELSEWHERE` | Open the chat in `workspace` from the response, or start a new chat/session ID here. Never retry the same pair. |
| Workspace or project switch | Repoint to a session that belongs to the new workspace *before* connecting. T-Line does this synchronously in `useSuperAgentSessions` and releases the chat it leaves. |
| Same workspace, same client mode | Reuse the ID. `POST /api/init` returns 200 and the live session. |
| CLI / MCP agent | Use a session ID scoped to the workspace you are working in. `registerCliAgent` generates one per agent; MCP derives its connection identity per transport session, never from a project cwd. |

The 409 body carries the owning workspace so a client can act without guessing:

```json
{
  "error": "Session ID is already bound to a different workspace or mode.",
  "code": "SESSION_BOUND_ELSEWHERE",
  "sessionId": "sess_...",
  "workspace": "G:\\project\\cika",
  "mode": "single",
  "clientMode": "tline"
}
```

## Release and idle harvesting

`POST /api/session/release` drops an idle binding without touching history. It is
owner-matched (session ID + client mode [+ workspace]) and refuses with
`SESSION_BUSY` while the agent is running or an approval/question is pending.
T-Line calls it when it leaves a workspace; CLI and MCP operators can call it
directly. Releasing frees the ID for reuse; it does not delete the chat.

The idle harvester is the backstop: 30 minutes for interactive sessions, 2 hours
for CLI-attached ones, swept every 5 minutes. Sessions that are executing or
awaiting a decision are never harvested, and a teardown only removes the exact
binding it started with.

## Concurrency contract

- Sessions are independent: one turn queue per session (`chatRuntimeProcessor`),
  no global agent lock, so T-Line, a CLI and an MCP agent can run turns at the
  same time in different workspaces.
- Approvals and questions are keyed by session and resolved by their owner only.
- Two clients on the *same* workspace and session share that session's agent on
  purpose. Do not assume a second agent there.
- A Core crash drops all live bindings; durable history keeps each chat in its
  workspace and clients re-initialise their own IDs.

## CLI and TUI resume

The CLI and the TUI load transcripts directly from disk (they never call
`/api/init`), so Core's HTTP guard cannot protect them. They enforce the same rule
locally in `src/core/agent/historyBinding.ts`: the session's stored
`working_directory` is read from SQLite, and a resume from a different cwd is
refused with the owning workspace named.

```text
⚠️  This chat belongs to another workspace (G:\project\cika). Open it there, or
    start a new chat here. Pass --allow-workspace-move only if the project was
    moved on disk.
```

- `superagent -r <id>` from another folder: refused, the CLI starts a new session
  in the current workspace and prints the reason.
- TUI history picker / `loadHistoryFromPath`: the error is surfaced in the
  transcript; the current session is untouched.
- A project that was genuinely renamed: `superagent --allow-workspace-move -r <id>`
  (Core equivalent: `allowWorkspaceMove: true` on `POST /api/init`).

This is what lets T-Line and a CLI run at the same time: the desktop keeps its
chat bound to its workspace, the CLI works in its own cwd, and neither can
silently take over the other's transcript.

## Verification

- Core `tests/historyBinding.test.ts` — the resume matrix (same workspace, foreign
  workspace, brand-new chat, explicit move).
- Core `tests/server.test.ts` — "refuses a CLI-style local resume of another
  workspace's chat" exercises the same guard against a real SQLite history row.
- T-Line backend `cargo test --manifest-path backend-rs/Cargo.toml runtime` and frontend
  `src/components/__tests__/superAgentLifecycleError.test.ts` cover the notice
  and the automatic new-chat recovery.
