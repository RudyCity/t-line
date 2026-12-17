# Backend Rust + Rune Rewrite — Plan and Baseline

Date: 2026-12-17
Status: Slice 1 (process contract, auth, Rune policy) and slice 2 (Core proxy engine) implemented
Owner: lead agent

## 1. Decision and authority

The user explicitly directed a rewrite of `backend/` into Rust, leveraging Rune
inside that Rust process. This is an **architecture-directed rewrite**, not a
defect-driven one: the TypeScript backend is well tested (~120 test files, 85
proxy call sites, 0 Bun-specific APIs). Under `r-rewrite` §2 the justification
must therefore be stated as *platform* rather than *bug*: the gateway currently
needs the Bun runtime, seven runtime npm dependencies and a full restart to
change any proxy policy.

**Gate verdict: YES for a bounded strangler**, dial 3 (system), because the user
authorised the whole backend and the blast radius is the application's only
control plane.

## 2. Baseline captured before any edit

| Metric | Value | How captured |
|:--|:--|:--|
| Backend files | 124 `.ts` | `Get-ChildItem backend -Recurse -Filter *.ts` |
| Backend LOC | 22,436 | line count over `backend/` excluding `node_modules`/`dist` |
| Modules | 80 | `backend/src/*.ts` |
| Distinct route paths | **187** | `(app\|router).(get\|post\|put\|delete\|patch\|use)('...')` |
| Proxy call sites | 85 | `proxyToSuperAgent\|proxyRequest\|http-proxy\|createProxy` |
| `git` spawn sites | 60 (31 in `gitManager.ts`) | `execFile(\|spawn(\|runGit(` |
| PTY references | 33 | `node-pty\|pty` |
| SSE relay / WS server | yes | `superAgentSseRelay.ts`, `WebSocketServer` |
| Bun-only APIs | **0** | `Bun.serve\|Bun.spawn\|Bun.file\|Bun.env\|bun:sqlite` |
| Direct runtime deps | 7 | express, ws, cors, jsonwebtoken, bcryptjs, dotenv, http-proxy |
| Frontend LOC (context) | 79,113 | for comparison only |

The zero Bun-API result is the single most important finding: the backend is
plain Node/Express running on Bun, so the contract is portable to any HTTP
runtime. Nothing is locked to Bun.

## 3. Why Rune, and where it may not be used

`rune-modules` ships `base64, fs, http (client only), io, json, macros, process,
rand, signal, test, time, toml`. There is **no TCP listener, no WebSocket
server, no database driver**. Therefore:

* Rune **cannot** host the backend, a route, or the agent runtime.
* Rune **can** own the *policy* of the gateway: classification of upstream
  bodies, streaming routes, retry/timeout classes, allowed path families.

That split is the design: **Rust owns transport and process contract; Rune owns
policy decisions**, with `budget::with(2_000_000, ...)` bounding every decision
so a bad script cannot hang the gateway.

## 4. Slice 1 (implemented)

| Component | File | Parity source |
|:--|:--|:--|
| Process config (port 5779, loopback gate) | `backend-rs/src/config.rs` | `bindHost.ts`, `server.ts` |
| Auth (JWT 7d, bcrypt, bypass token, tunnel rules) | `backend-rs/src/auth.rs` | `auth.ts`, `authRoutes.ts` |
| Rune policy engine (hot reload + instruction budget) | `backend-rs/src/policy.rs` | new capability |
| `GET /api/health` | `backend-rs/src/routes.rs` | new |
| `GET /api/auth/setup-status` | idem | `authRoutes.ts:109` |
| `POST /api/auth/login` | idem | `authRoutes.ts:142` |
| `POST /api/policy/normalize` | idem | new |
| Policy script | `backend-rs/policies/normalize.rn` | new |

Endpoints in slice 1: **3 of 187**. This plan is not claiming parity.

## 5. Kill List (dies at cutover, not before)

```
KILL: backend/src/server.ts              (962) -> axum routers
KILL: backend/src/superAgentRoutes.ts    (955) -> superagent router + Rune policy
KILL: backend/src/gitManager.ts          (838) -> git module (gix or spawn)
KILL: backend/src/terminalManager.ts     (727) -> portable-pty session manager
KILL: backend/src/acpEngineRegistry.ts   (770) -> acp registry
KILL: backend/src/superAgentBridge.ts    (647) -> bridge module
KILL: backend/src/previewProxy.ts              -> preview router
KILL: express, http-proxy, cors, ws, jsonwebtoken, bcryptjs, dotenv (runtime deps)
KILL: backend/package.json build scripts       -> cargo build
```

## 6. Keepers (contract that must survive verbatim)

* Port `5779` (`PORT`), `TLINE_BIND_HOST`, `TLINE_ALLOW_REMOTE_BIND=1` gate.
* `~/.tline-config.json` (`masterPasswordHash`, `jwtSecret`) and
  `~/.tline-bypass-token` (mode 0600) semantics.
* JWT `{ role: "admin" }`, 7-day expiry, HS256, secret used as raw bytes.
* Tunnel rule: `cf-connecting-ip` / `x-forwarded-for` presence forces remote;
  loopback bypass token is refused for remote; 3 failed remote attempts blocks.
* `x-workspace-path` header **and** `?workspace=` on every SuperAgent call.
* Exactly one SuperAgent runtime target; no fallback to primary from testing.
* HTML upstream bodies must never reach the renderer as HTML.

## 7. Quantified targets (Phase 5 pass/fail, set before build)

| Target | Baseline | Goal | Status |
|:--|:--|:--|:--|
| Endpoint parity | 187 TS routes | 187 Rust routes | 3/187 |
| Runtime dependencies | 7 direct npm (+transitive) | ≤ 12 direct crates, no runtime deps to install | implemented, not measured |
| Cold start to `/api/health` 200 | to be measured in S2 harness | ≤ 50% of Bun baseline | not measured |
| Idle RSS | to be measured in S2 harness | ≤ 50% of Bun baseline | not measured |
| Policy change | restart process + rebuild TS | hot reload, 0 rebuilds | implemented |
| Behaviour parity suite | existing vitest suites | same assertions ported per route | 0 ported |

Unmeasured rows stay unmeasured until the S2 harness exists; no claim of
improvement is made in this document.

## 8. Migration strategy

**Strangler**, route family by route family, with the Tauri shell choosing the
binary behind one env flag. No permanent dual path: `backend/` is deleted in the
cutover commit.

| Slice | Surface | Risk |
|:--|:--|:--|
| S1 (done) | process contract, auth, Rune policy engine, health | low |
| S2 | parity harness + SuperAgent REST proxy family under Rune policy | medium |
| S3 | terminal PTY + WebSocket (33 pty references) | **highest** |
| S4 | git and filesystem routes (60 spawn sites) | medium |
| S5 | preview proxy + SSE relay | medium |
| S6 | bridge lifecycle, ACP, orchestration | high |
| S7 | cutover: delete `backend/`, drop Bun backend build | medium |

Rollback: the desktop shell keeps spawning the Bun backend until S7; each slice
is independently revertible by the env flag.

## 9. Slice 1 verification

See `backend-rs/README` section in the task report: `cargo test` (config, auth,
policy incl. budget enforcement) plus a live `curl` against `/api/health`,
`/api/auth/setup-status` and `/api/policy/normalize` on a non-conflicting port.

## 10. Slice 2 — Core proxy engine (implemented)

`superAgentRoutes.ts` defined 85 handlers that all do the same three things:
forward `METHOD /api<route>` to the Core, attach the owner bearer token plus
`x-workspace-path`, and answer with the Core's JSON or a per-route fallback.
Slice 2 turns that into one handler plus a Rune table:

| Piece | File |
|:--|:--|
| Core client: port resolution, owner-token validation (regular file, <=16 KiB, same port, 48 hex), loopback `no_proxy` | `backend-rs/src/upstream.rs` |
| Generic `METHOD /api/superagent/*` handler | `backend-rs/src/proxy.rs` |
| Fallback + timeout policy (hot reload, instruction budget) | `backend-rs/policies/gateway.rn` |
| Query decoding shared with auth | `backend-rs/src/query.rs` |

Verification (real sockets, no mocks): 31 unit tests, plus an end-to-end run of
the binary against a stub Core on port 7999 —

```
core ONLINE  /api/superagent/config  -> {"authOk":true,"mode":"tline","path":"/api/config","source":"core","workspace":"C:/dev/proj"}
core OFFLINE /api/superagent/config  -> {"error":"SuperAgent config unavailable"} [200]
core OFFLINE /api/superagent/history -> {"history":[]} [200]
```

Parity notes: the original returns HTTP 200 with the fallback on failure, which
is preserved. Per-route fallback payloads beyond the four families in
`gateway.rn` still default to `{}`; each one is audited as its route family is
ported.

Endpoint coverage after slice 2: the 85 `/api/superagent/*` paths are served by
the generic handler (proxy semantics, not yet per-route bespoke logic such as
`/tasks/cancel/:action` validation), plus the 4 slice-1 routes.

## 11. Slice 3 — desktop identity proof (implemented)

`GET /api/desktop/identity` is the shell's proof that it is talking to *this*
backend process. Ported with its security properties intact:

| Property | TypeScript | Rust |
|:--|:--|:--|
| Loopback gate | raw `req.socket.remoteAddress` only | raw `ConnectInfo` socket IP only - proxy headers ignored |
| Nonce format | `^[a-f0-9]{32}$` | same predicate |
| Proof | `HMAC-SHA256(token, "tline-backend-v1:" + nonce)` | `ring::hmac`, byte-identical |
| Headers | `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` | same, on every response |

Verification: the live proof equals an HMAC computed independently in
PowerShell (`proof matches HMAC: True`), invalid nonce returns 400, and a
spoofed `cf-connecting-ip` header on a loopback socket still succeeds - proving
the gate reads the socket, not the header.

## 12. Coverage tracker

| Slice | Surface | Status |
|:--|:--|:--|
| 1 | health, auth setup-status/login, policy normalize | done + live-tested |
| 2 | 85 `/api/superagent/*` proxy paths | generic proxy done + live-tested |
| 3 | `/api/desktop/identity` | done + live-tested |
| 4 | `/api/workspaces*` (4) + git routes (13): status, diff, history, stage, unstage, commit, checkout, branch create/delete, pull, push, fetch, branches | done + live-tested against a real repo |
| 5 | `/api/fs/*` (9): list, explore, read (BOM/UTF-16 heuristics), raw (stream + MIME), write, delete, create, rename, open-explorer | done + live-tested; `ssh://` returns 501 explicitly |
| 6 | `/api/assistant/approvals`, `/agent-timeline`, `/turns`, `/turns/recover` | done + live-tested against a stub Core |
| 7 | `/api/worktrees/add\|remove`, `/api/system/stats`, `/api/system/version`, `/api/sync/state` (GET+POST), `/api/terminal/shells/availability` | done + live-tested |
| 8 | PTY sessions + `/terminal` WebSocket multiplexer + `/api/terminals/active` | done + live-tested (create, echo, resize, close, re-attach replay) |
| 9 | `/api/workspaces/:id/checkpoints` list/create/restore/delete | done + live-tested against a real repo |
| 10 | `/api/tunnel/status`, `/api/tunnel/start`, `/api/tunnel/stop` (t-line + per-port custom tunnels) | done + live-tested |
| 11 | `/api/orchestration/*` + `/api/superagent/orchestration/*` (5), `/api/superagent/desktop/yolo` (2), `/api/superagent/context/{compact,compaction}` (2), assistant route-path correction | done + live-tested against a stub Core |
| 12 | `/api/superagent/brain/*` read-only: metrics, sessions, files, storage, retention preview, file preview, artifact download (7 of 38) | done + live-tested against a synthetic Brain tree |
| 13 | Brain tasks (9 routes) + task agent credentials (4 routes) | done + live-tested through the full lifecycle |
| 14 | Brain resumable transfers (5 routes) | done + live-tested (begin/chunk/inspect/finish/abort) |
| 15 | Brain scratch cleanup (2 routes) | done + live-tested (prepare/confirm, replay and fingerprint refusal) |
| 16 | Brain index surface (5 routes): annotate, search, resume context, RMemory candidate, binary import | done + live-tested including tamper exclusion |
| 17 | Brain publish (2), projects (1), persisted jobs (1) | done + live-tested |
| 18 | Brain launch recovery (2) | done + live-tested; **Brain family complete (38/38)** |
| 19 | `brain_tasks.rs` split (997 → 799 + 213) and route delta audit; auth setup/change-password/verify (3); git discard/commit-details/commit-diff (3) | done + live-tested |
| 20 | security connections/rules/reset (3), browser open, SPA catch-all | done + live-tested |
| 21 | preview proxy (proxy + helper + alias + event + purge) | done + live-tested; **route delta = 0 of 206** |
| 22 | Tauri cutover wiring: runtime selection, binary/policy resolution, bundle resources, asset staging | done + spawn proven on 5779 |
| 23 | Disk recovery + packaged build verification: release compile and NSIS installer built with the Rust backend bundled | done |
| 24 | Preview proxy WebSocket relay (Vite HMR) + warning cleanup | done + live-tested |
| 25 | **Cutover**: `backend/` removed, Rust-only build pipeline, bundle re-verified, scripts updated | done |
| next | release commit (version bump + CHANGELOG) | pending |

`cargo test`: 34 passing. Bespoke per-route behaviour (validation, fallback
payloads, `WithStatus` variants) is ported family by family; the generic
handler covers transport for the whole SuperAgent family in the meantime.

## 13. Slice 4 — workspace registry + git (implemented)

The registry lives in the same `~/.tline-config.json` as the auth config, so it
is mutated through the same document (other keys are preserved: the
`masterPasswordHash`/`jwtSecret` keys survive a workspace write, which the test
asserts).

| Piece | Behaviour |
|:--|:--|
| Workspace registry | legacy `string[]` migration, `defaultShell` default `powershell`, normalised paths, duplicate-safe add, 404 on unknown update |
| Workspace info | id = base64(normalisedPath), `isGit` from `.git`, `worktree list --porcelain`, per-worktree dirty counts, branches, 15 s cache keyed by path+name+shell |
| Git routes | status/diff/history/branches + stage/unstage/commit/checkout/branch create+delete/pull/push/fetch, `worktreePath` override honoured |
| Porcelain parsers | status codes, rename arrows, quoted/octal paths, history graph prefixes - unit-tested |

Live verification against a real repository: `POST /api/workspaces -> success=True`,
`isGit=True`, worktree keys `path, branch, isMain, isDirty, dirtyCount` (note:
no `commit` key, matching the TypeScript parser's behaviour), branch creation
then `branches: feat/e2e, master`, commit output
`[master 8bb2f5b] feat: e2e commit`, and `git/diff` returning a real unified
diff with `+three`.

`cargo test`: 46 passing.

## 14. Slice 5 — filesystem routes (implemented)

Ported with the same observable behaviour as `fsRoutes.ts`:

| Route | Behaviour |
|:--|:--|
| `GET /api/fs/list` | no path -> logical drives on Windows; otherwise child directories, `.git` hidden, sorted |
| `GET /api/fs/explore` | mixed entries with `isDirectory`, directories first |
| `GET /api/fs/read` | 1 MiB cap, UTF-8 BOM strip, UTF-16LE BOM and null-ratio heuristic, `{content, truncated}` |
| `GET /api/fs/raw` | streamed body, MIME by extension, `Content-Disposition: inline` |
| `POST /api/fs/write` / `create` / `rename` | same validation messages (`Path already exists.`, `Parent directory does not exist.`) |
| `DELETE /api/fs/delete` | query **or** JSON body path, recursive directory removal |
| `POST /api/fs/open-explorer` | platform spawn (`explorer.exe`/`open`/`xdg-open`) using argument vectors, never a shell string |

Live verification: `list root -> directories: 4`, `explore -> dirs first`,
`write/read -> "written"`, raw headers
`content-type: text/plain; charset=utf-8` + `content-disposition: inline; filename="note.txt"`,
`create/rename/delete -> success=True`, and `ssh://` -> HTTP 501 with an
explicit error.

Security note: the TypeScript explorer handler built a shell command string;
this port passes arguments directly, removing a quoting/injection surface.

`cargo test`: 50 passing.

## 15. Slice 6 — operator-only assistant proxies (implemented)

Three narrow read surfaces, ported with their security properties intact:

| Route | Validation | Failure mapping |
|:--|:--|:--|
| `GET /api/assistant/approvals` | workspace <=4096 chars, no control chars; `^[a-zA-Z0-9_-]{1,128}$` session | 400 invalid scope, 503 no service token |
| `GET /api/assistant/agent-timeline` | same + `^\d{1,15}$` cursor (default `0`) | 400, 502 invalid JSON, 503 transport |
| `GET /api/assistant/turns` | `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$` session | 400, 502 malformed metadata |
| `POST /api/assistant/turns/recover` | same session rule | 502 unless `success===true`, echoed session and integer `resumed` |

Size caps are enforced on both `Content-Length` and decoded body (64 KB / 96 KB),
matching the TypeScript guards.

The projection is the important part: Core turn records are rebuilt field by
field, so a new upstream field cannot leak. Live proof against a stub Core that
deliberately returned `prompt: "SECRET_PROMPT"` and `token: "SECRET_TOKEN"`:

```
{"sessionId":"s-1","success":true,"turns":[{"createdAt":1,"finishedAt":null,"startedAt":null,"state":"queued","turnId":"abcdefgh"}, ...]}
leaks SECRET: False
```

Also verified: `sessionId=s.1` -> 400 `Invalid approval scope`, `cursor=4x` -> 400
`Exact workspace, session and cursor required`.

`cargo test`: 53 passing.

## 16. Slice 7 — worktrees + system/sync (implemented)

| Route | Notes |
|:--|:--|
| `POST /api/worktrees/add` | `-b` / `-b <new> <existing>` forms; on `is already used by worktree` retries as detached HEAD with the TS note appended |
| `POST /api/worktrees/remove` | `--force`, then the Windows fallback: clear read-only bits, delete the tree, `worktree prune`, TS success string |
| `GET /api/system/stats` | RSS from `sysinfo`; no JS heap exists, so `heapUsed`/`heapTotal` mirror RSS so the meter keeps working (declared divergence) |
| `GET /api/system/version` | public route, `TLINE_APP_VERSION` -> nearest `package.json` -> `1.3.632` |
| `GET/POST /api/sync/state` | atomic temp+rename store, content de-duplication, `changed` flag, browser-tab URL migration `:3000 -> :4333` |
| `GET /api/terminal/shells/availability` | powershell/cmd true, gitbash path probe, `wsl.exe --status` with 3 s timeout |

Validation parity fix found by testing: axum's typed `Json<T>` returns 422 plain
text on missing fields, while Express returns 400 + a JSON message. The worktree
handlers now validate manually and reproduce
`repoPath, worktreePath, and branchName are required.` / `repoPath and worktreePath are required.` exactly.

Live evidence: `{"version":"1.3.869"}`, `{"cmd":true,"gitbash":true,"powershell":true,"wsl":true}`,
`save1 changed=true`, `save2 changed=false`, read back with
`http://localhost:4333/app`, worktree add/remove on a real repo
(`add success=True exists=True`, `remove success=True gone=True`).

`cargo test`: 58 passing.

## 17. Slice 8 — terminal PTY + WebSocket (implemented)

The riskiest surface, ported on `portable-pty` (ConPTY on Windows):

| Piece | Behaviour |
|:--|:--|
| Shell selection | `custom:<path>`, `gitbash`/`bash`, `cmd`, `wsl`, default PowerShell - same alias table as `createTerminal` |
| Session | pty master, writer, child, rolling 200 KB replay buffer trimmed at a newline boundary |
| Output | reader thread coalesces chunks on an 8 ms window, then fans out `{type:"data"}` to subscribers |
| Protocol | `init` (create or re-attach + resize), `data`, `resize` (`resize_broadcast`), `close`, `suspend`, `prewarm`; emits `pid`, `data`, `exit`, `replay` (`isViewport`/`isScrollback`), `re-attached` |
| Auth | loopback socket allowed (matching `verifySocketToken`), remote requires a bearer token from query or the `tline-bearer` subprotocol; the local bypass token is refused remotely |

Live evidence over a real socket:

```
PASS pty pid=8260 echoed WS_MARKER_OK        (init -> pid -> data -> resize -> close)
[]                                            (/api/terminals/active after close)
PASS reattach replay=true reAttached=true     (socket dropped, session kept, buffer replayed)
```

`cargo test`: 60 passing, including a PTY test that spawns a real shell and
waits for a marker in the output buffer.

Not yet ported from this family: `getActiveProcessesForPid` / terminal polling
(used for the "running process" badge) and the SSH terminal branch.

## 18. Slice 9 — checkpoints (implemented)

Snapshots are git stashes pinned by `refs/tline/checkpoints/<id>` and indexed in
`<git-common-dir>/tline-checkpoints.json`, exactly like `checkpointManager.ts`:

| Operation | Behaviour |
|:--|:--|
| create | HEAD/branch capture, dirty detection, >10 MB file warning unless forced, stash push + custom ref + `stash drop` + re-apply, metadata append |
| list | drops entries whose commit vanished (`show-ref` / `cat-file`) and rewrites the file |
| restore | autosaves the current dirty tree first, `reset --hard` + `clean -fd`, checkout branch (detached parent fallback), `stash apply --index` with plain fallback |
| delete | removes the custom ref and the metadata entry |

Two defects were found and fixed by testing, not by reading:

1. `update-ref` failures were being swallowed; a failed pin silently lost the
   stash on drop. It now fails the request with the git error.
2. Restore reported success even when neither apply form worked. Both errors are
   now surfaced.

Live lifecycle on a real repository:

```
create: success=True isDirty=True commit=f11d2943...
ref:    f11d2943... refs/tline/checkpoints/cp_1797485672318
content after create: [two]      (working changes preserved)
restore: success=True
content after restore: [two]
listed: 1 first=cp final
delete: success=True   remaining after delete: 0
```

`cargo test`: 63 passing.

## 19. Slice 10 — tunnels (implemented)

`cloudflared` child lifecycle with the same status shape
(`{tline:{...}, customs:[...]}`, item `{active,url,type,error,port}`), the same
validation messages, and quick-tunnel URL extraction from stderr.

Defect found by testing: `Child::kill()` left the `cloudflared` process running
(verified by process count `start -> 1`, `stop -> 1`). Using `start_kill()`
terminates deterministically (`stop -> 0`) and the shared stop path now uses it,
logging any failure instead of ignoring it.

Two operational notes:

* The verification briefly started a real Cloudflare quick tunnel because
  `cloudflared` is installed on this machine; it was stopped immediately and the
  process count returned to 0. No tunnel was left running.
* Spawn/parse behaviour is covered by a unit test that runs a real child process
  (`cmd`/`sh`) printing a `trycloudflare.com` URL to stderr.

`cargo test`: 65 passing.

## 20. Slice 11 — orchestration, YOLO/compaction, assistant path fix

| Surface | Notes |
|:--|:--|
| orchestration (5) | 10 s timeout, 512 KB cap, status pass-through, 503 with `Orchestration service unreachable: ...`; mounted at both `/api/orchestration` and `/api/superagent/orchestration` like the Express app |
| YOLO (2) | reads fail closed to `mode:"off"`; invalid POST mode -> 400 `Invalid mode. Allowed: off, scoped, full`; a successful write is confirmed by re-reading Core |
| compaction (2) | session id `^[A-Za-z0-9._:-]{1,128}$`, identifiers travel as query params, 30 s / 5 s timeouts |

**Parity bug found by checking the renderer:** the assistant proxies were minted
at `/api/assistant/*`, but the frontend calls
`/api/superagent/assistant/*` (`AssistantTurnApi.ts`, `CoreApprovalStatusApi.ts`,
`CoreAgentTimelineApi.ts`). The routes now match, verified live:
`assistant new -> 200`, `assistant old -> 404`.

Live evidence against a stub Core:

```
yolo get:       {"mode":"scoped","success":true}
yolo set full:  {"mode":"full","success":true} [200]      (re-read confirmation)
yolo set bogus: {"error":"Invalid mode. Allowed: off, scoped, full"} [400]
orch status:    {"slots":4,"success":true,"workspace":"C:/dev/proj"}
compact bad id: {"error":"Invalid sessionId."} [400]
orch offline:   {"error":"Orchestration service unreachable: ..."} [503]
```

`cargo test`: 67 passing.

## 21. Slice 12 — Brain explorer, read-only layer (7 of 38 routes)

Mount correction first: the Brain router lives under
`/api/superagent/brain/*` (`superAgentRoutes.ts:38`), not `/api/brain`. The Rust
routes use that exact prefix.

Safety properties ported from `brainExplorerRoutes.ts` / `brainStorageManager.ts`:

| Rule | Implementation |
|:--|:--|
| Owner scope | `sha256("local-cli")[0..24]` under `<config>/brain`, manifest must match schema 1 + owner + session |
| Path safety | component-wise prefix check plus symlink refusal on every existing segment |
| Destination rules | length, drive prefix, control chars, `.`/`..`, dot-edges, reserved device names (`CON`, `LPT1`, ...) |
| Bounds | 200 sessions scanned, 100 listed, 250 files, 8 depth, 128 KiB preview, 20 MiB download, 2000 telemetry rows |
| Telemetry | allowlisted event names only, 7-day window, bounded durations, no paths or contents |

Live evidence against a synthetic tree:

```
metrics:  {"events":2,"failures":1,"types":[{"event":"artifact.read","count":2,...}]}
sessions: {"sessions":[{"sessionId":"session-a",...}],"mode":"local-cli","readOnly":true}
files:    3 entries (scratch/note.md, artifacts/out.txt, evidence/data.bin)
storage:  {"totalBytes":29,...}
file ok:  {"content":"hello brain",...}
file bin: {"error":"Preview supports text files up to 128 KiB."} [415]
traversal: 404
download: content-type: application/octet-stream + attachment filename + nosniff
retention bad: {"error":"Retention preview supports 7, 30 or 90 days."} [400]
```

`cargo test`: 73 passing.

## 22. Slice 13 — Brain tasks and task credentials (13 routes)

Task coordination is one JSON file per task under `.tasks/`, mutated under the
same cross-process `.brain-write.lock` as the TypeScript runtime:

| Piece | Notes |
|:--|:--|
| Lock | `create_new` lock file; stale reclamation only when the recorded PID is provably gone (`sysinfo`), 5 s grace |
| Task store | 60 KiB cap, atomic temp+rename, membership checks, 100 tasks / 12 agents / 64 checkpoints / 64 handoffs |
| Transitions | `pending` rejected, terminal states guarded by launch reservation, active-delegation scan and recorded delegation evidence (`succeeded` + `artifacts_verified` for completion, `cancelled|timed_out|failed` for cancel) |
| Handoff | artifact-only source, `create_new` inbox copy with fsync, sha256 + bytes recorded, 50 MiB session quota including transfer reservations |
| Credentials | `bag_` + 64 hex tokens, sha256 at rest, 60 s..7 d TTL, generation counter, 64-entry audit ring, single owner-recovery secret |

Live lifecycle against a synthetic session:

```
create: id=task_56c90cdf54b02847f092 status=pending credMain=True recovery=True
claim: running | checkpoint: 1 | transfer: reviewer | status blocked: blocked
handoff: 13 bytes | completed: status=completed assigned=null
rotate (no confirm): 409
rotate: gen=2 token=bag_0c5... | revoke: True
audit: issued,issued,owner-recovery-issued,rotated,revoked
```

`cargo test`: 81 passing.

## 23. Slice 14 — resumable Brain transfers (5 routes)

Staged `.part` + `.json` pairs under `.transfers/`, offset-exact appends, and
promotion only after the content hash and byte length both verify:

| Rule | Implementation |
|:--|:--|
| Filename | extension allowlist, no separators, `validateDestination("artifacts/<name>")` must agree |
| Limits | 256 KiB chunk, 20 MiB transfer, 10 pending per session, 50 MiB session quota including reservations |
| TTL | 24 h metadata expiry; expired parts and orphan `.part` files pruned under the session lock |
| Integrity | staging fstat before each append, `sync_all` after, sha256 verified before `create_new` promotion |
| Crash safety | staging longer than committed metadata is truncated back to the committed offset |

Live evidence:

```
begin:   id=btx_e8ce8b0fda8d27cc0e9c4447c54b1634 chunkLimit=262144
chunk1:  {"offset":10,"complete":false}
inspect: {"offset":10,"totalBytes":28,...}
chunk2:  {"offset":28,"complete":true}
finish:  {"success":true,"filePath":"artifacts/report.txt","bytes":28,"sha256":"1e4a6da..."} [200]
file matches: True
duplicate begin: 409
abort:   {"aborted":true,...}
inspect after abort: 404
```

`cargo test`: 84 passing.

## 24. Slice 15 — Brain scratch cleanup (2 routes)

Two-step challenge flow with a one-time 60 s token bound to the scratch
fingerprint:

* `prepare` refuses while a delegated CLI job is active, scans `scratch/` and
  records `{owner, sessionId, fingerprint, expiresAt, bytes}` in the gateway's
  challenge store (expired entries are dropped on every prepare).
* `confirm` removes the challenge **before** validating it, so a replay can never
  succeed; it then re-acquires the session lock, re-checks delegation, rescans,
  and refuses when the fingerprint changed since the preview.
* Only `scratch/` is removed and recreated; `artifacts/`, `evidence/` and
  `manifest.json` are never touched.

Live evidence:

```
prepare: files=1 bytes=12 challengeLen=48
confirm: {"success":true,"reclaimedBytes":12,"retained":["artifacts/","evidence/","manifest.json"]} [200]
scratch emptied: True | artifacts kept: True
replay: {"error":"Cleanup rejected; request a new preview."} [409]
fingerprint change: {"error":"Cleanup rejected; request a new preview."} [409]
```

## 25. Slice 16 — Brain artifact index (5 routes)

`artifact-index.json` per session (schema 1, 300 records, 256 KiB cap) with
explicit summaries and tags, plus sha256 verification before any search hit or
RMemory candidate:

| Route | Behaviour |
|:--|:--|
| `POST .../annotate` | artifacts/evidence only, summary <=800, <=10 tags matching `[A-Za-z0-9_- ]`, replaces the record for that path |
| `GET /search?q=` | scans every owner session, verifies size + sha256 within a 40 MiB hashing budget, <=50 hits sorted by `updatedAt` |
| `GET .../resume` | artifacts/evidence listings, index records, <=80 pending scratch files, history note |
| `GET .../memory-candidate` | refuses unannotated or changed artifacts, returns a project-scoped task-summary assertion |
| `POST .../artifacts/import` | 1 B..5 MiB, extension allowlist, no overwrite, 50 MiB quota including transfer reservations |

Live evidence:

```
annotate: {"record":{"path":"artifacts/out.txt","tags":["finance","q4"],"sha256":"9938be..."}}
search:   {"records":[{"...","verified":true}]}
resume:   {"artifacts":[{"path":"artifacts/out.txt"}],...}
candidate:{"requiresExplicitRMemorySave":true,...}
import:   {"success":true,"filePath":"artifacts/chart.png","bytes":8,"sha256":"cc1cdc..."} [201]
import dup: 409 | import bad ext: 409
search after tamper: 0
```

A route-level bug was caught here: `search` was declared with an unused
`Path<String>` extractor, so the handler failed at runtime with
`Wrong number of path arguments for Path`. Fixed and re-verified.

`cargo test`: 88 passing.

## 26. Slice 17 — Brain publish, projects and jobs (4 routes)

| Route | Behaviour |
|:--|:--|
| `POST .../publish/prepare` | destination must sit under a project that is enabled (`type: local`) in SuperAgent's registry **and** registered as a T-Line workspace; artifact must be a regular `artifacts/` file; existing destination refused; hash and size pinned in a one-time challenge |
| `POST .../publish/confirm` | challenge consumed before validation, project re-authorized, root and artifact re-checked byte-for-byte, `create_new` write with fsync |
| `GET /projects` | registry schema 1, enabled local projects authorized against the T-Line workspace registry, `{id,name}`, max 100 |
| `GET .../jobs` | scans `cli-bridge/delegations/jobs.d`, latest committed snapshot per shard whose cwd is inside this session's scratch, max 50 |

Shared challenge store extracted to `brain_challenge.rs` so cleanup and publish
use the same one-time, expiring entry type.

Live evidence:

```
projects: {"projects":[{"id":"proj-1","name":"Demo"}]}
jobs:     {"jobs":[{"jobId":"clj_1_abcdef12","cli":"codex","status":"running",...}],...}
prepare:  dest=docs/report.txt bytes=10 sha=56b2edde
confirm:  {"success":true,"destinationPath":"docs/report.txt","bytes":10,"sha256":"56b2edde..."} [200]
published: True
republish prepare: 409 | confirm after tamper: 409 | unauthorized project: 409
```

`cargo test`: 90 passing.

## 29. Slice 20 — security state, browser open, SPA fallback

Login blocking moved into a shared `SecurityState` so the security routes report
real data instead of a parallel map:

| Element | Behaviour |
|:--|:--|
| Rules | persisted to `~/.tline-ip-rules.json`, `block` refused for the caller's own IP |
| Login blocks | persisted to `~/.tline-login-blocks.json`, 24 h TTL swept on read and write |
| Access log | in-memory, keyed by IP, most recent first, 100 entries, device type parsed from UA |
| Middleware | every `/api/*` request records its peer, matching the Express access middleware |

`GET /connections`, `POST /rules`, `POST /rules/reset` verified live:

```
connections: {"accesses":[{"ip":"127.0.0.1","path":"/api/security/connections","deviceType":"Web Client",...}],"rules":{},"loginBlocks":{}}
rule block: {"success":true} | rule self: {"error":"You cannot block your own current IP address."} [400]
reset: {"success":true} | rules after reset: {}
rules file exists: True
```

`POST /api/browser/open` validates http(s) URLs and passes them to the OS opener
as a separate argument (no shell interpolation); invalid/missing URLs return 400.
The verification deliberately did **not** launch a browser.

The SPA fallback mirrors `app.get('*')`: non-API GETs serve the built
`index.html` when present, unknown `/api/*` paths return `{"error":"Not found"}`
with 404. Verified: `catch-all -> 200 text/html`, `api 404 -> 404 JSON`.

`cargo test`: 93 passing.

## 30. Slice 21 — preview proxy, route parity complete

The last family, ported on `reqwest` with redirects disabled so `Location` can be
rewritten before it reaches the browser:

| Concern | Implementation |
|:--|:--|
| Target rules | absolute http(s) origin only, 8..2048 chars, no control/quotes, no credentials/path/query/fragment |
| Tab resolution | `target`/`tabId` query, `tline_*` cookies, then referer parameters; documents update the per-tab map |
| Forwarding | routing params stripped, `accept-encoding: identity`, non-HTTP `Origin` dropped, 30 s timeout |
| HTML | CSP meta tags removed; `<base>`, target/tab globals and the helper script injected after `<head>`/`<html>`/doctype; 4 MB cap |
| Headers | CSP/XFO/COOP/COEP/CORP stripped, `referrer-policy` normalised, `Location` re-pointed at the proxy, `Set-Cookie` rewritten plus `tline_*` cookies injected |
| Helper | extracted to `assets/tline-helper.js` (733 lines) and served from both routes |
| Events | `POST /event` broadcasts `tline-preview-event` to every connected WebSocket |
| Purge | per-tab target forgotten, `purged` reported once |
| Escapes | absolute asset requests from a proxied page are re-routed through the proxy by the fallback handler |

Live evidence against a stub dev server:

```
has helper: <script src="/api/preview-proxy/tline-helper.js"></script>
has target var: window.__TLINE_PROXY_TARGET__="http://127.0.0.1:4333"
csp stripped: True
set-cookie: sid=1; Path=/                       (Domain/Secure removed)
set-cookie: tline_proxy_target=... ; tline_tab_id=tab-1
redirect: 302 location: /api/preview-proxy/next?x=1&target=...&tabId=tab-1
json passthrough: {"ok":true,"path":"/data"}
helper bytes: 25239 (both routes)
purge first: true | purge second: false
escape fallback with preview cookies: 200 + injected HTML
```

**Route delta: 0 of 206.** The audit's single remaining entry is the Express
`app.get('*')` catch-all, implemented as the router fallback.

Not ported in this slice: the preview proxy's WebSocket upgrade (Vite HMR
through the proxy). HTTP preview, events and helper injection are complete;
HMR needs a tungstenite relay and is tracked for the cutover round.

Operational note: linking failed once with `no space on device` because this
crate's incremental cache reached 3.5 GB. `backend-rs/.cargo/config.toml` now
disables incremental builds; 2.95 GB were reclaimed.

`cargo test`: 98 passing.

## 31. Slice 22 — Tauri cutover wiring

The desktop shell now prefers the Rust gateway:

| Piece | Behaviour |
|:--|:--|
| Runtime selection | `TLINE_BACKEND_RUNTIME=bun` forces the legacy backend; unset/any other value prefers Rust |
| Binary resolution | dev: `backend-rs/target/{debug,release}`; packaged: resource `backend-rs/tline-backend-rs.exe` |
| Policy resolution | `TLINE_POLICY_DIR`, then `<binary>/policies`, then the workspace `backend-rs/policies`; returned only when `gateway.rn` exists |
| Spawn | `PORT`, piped stdio, cwd = binary dir, Windows `CREATE_NO_WINDOW`; failures recorded as `rust_spawn_error` and fall back to Bun |
| Packaging | `beforeDevCommand` builds the debug binary, `beforeBuildCommand` builds the release binary; `copy-assets.js` stages the binary + policies with hash verification; `tauri.conf.json` bundles them |

Verification:

* `cargo check --lib` for the Tauri crate passes with the new resource entries
  (this initially failed twice: first because the release binary did not exist,
  then because the resource key wrongly pointed at `target/release` instead of
  the staged `backend-rs/` directory).
* The staged release binary was started exactly as Tauri starts it
  (`PORT=5779`, `TLINE_POLICY_DIR=.../backend-rs/policies`, cwd = staging dir):
  `health {"ok":true,"runtime":"rust"}`, `version 1.3.869`,
  `identity protocol tline-backend-v1`.

Blocked: a packaged `tauri build` needs a release build of every Tauri
dependency. The disk has ~1.6 GB free while the existing Tauri `target/` cache
occupies 25.4 GB, so the bundle cannot be built or verified in this session
without clearing that cache. Deleting `backend/` and the release commit are
therefore deferred until the packaged app is verified.

## 32. Slice 23 — packaged build verification

Disk recovery: `desktop-tauri/src-tauri/target/debug/incremental` was 15.76 GB
of pure cache and was deleted (dependency artifacts untouched), taking free space
from 1.66 GB to 13.89 GB and later 24.38 GB.

Release verification, in order:

1. `cargo build --release` for the Tauri crate: `Finished release ... in 7m 36s`,
   `app.exe` 6 MB.
2. Full bundling `tauri build --bundles nsis` with the frontend `beforeBuildCommand`
   overridden (the frontend `tsc` currently fails on another agent's uncommitted
   `useSuperAgentConfig.ts` work): `Finished 1 bundle at
   target/release/bundle/nsis/t-line_1.3.869_x64-setup.exe`, 38.9 MB.
3. Resource proof: `app.exe` contains the ASCII strings `tline-backend-rs` and
   `gateway.rn`, i.e. the Rust backend binary and Rune policy are part of the
   bundle.

Remaining cutover work is now blocked on repository state, not on code:

* `backend/src/superAgentRoutes.ts` is modified and `backend/src/assistantTaskProxy.ts`
  is deleted by another agent and uncommitted. Deleting `backend/` now would
  destroy that work, so the cutover deletion must wait for it to land.
* `CHANGELOG.md` carries the same uncommitted changes, so the release entry and
  version bump cannot be staged without dragging unrelated edits along.

These blocking edits are dated 2026-12-11 (six days before the cutover attempt)
and are preserved verbatim in
`docs/audits/2026-12-17-pre-rust-cutover-wip.patch` (26 files, 390 KB) so the
cutover can proceed without losing them.

## 33. Slice 24 — preview WebSocket relay

The proxy entry point now splits on the `Upgrade: websocket` header: HTTP requests
keep the previous rewriting path, while upgrades are relayed to the target with
`ws://`/`wss://` derived from the resolved origin, routing parameters stripped.
Text, binary, ping and pong frames are forwarded both ways and a close on either
side ends the relay.

```
PASS received echo:hello-hmr
```

verified with a Bun WebSocket echo server on 4333 and a client connecting through
`ws://127.0.0.1:5780/api/preview-proxy/ws?target=...&tabId=...`.

All compiler warnings in the crate are now cleared (98 tests, no warnings).

## 34. Slice 25 — cutover

Authorized by the operator after the blocking edits were preserved as
`docs/audits/2026-12-17-pre-rust-cutover-wip.patch`.

* `backend/` moved out of the repository (559 files archived under the user's
  temp directory as well as in the patch) and its 124 tracked files deleted.
* Build pipeline is Rust-only: root `workspaces` drops `backend`,
  `build:backend` runs `cargo build --release`, `build:tauri` builds the Rust
  backend before the frontend, and `test:backend` runs the crate tests.
* `tauri.conf.json` keeps only the Rust resources; `copy-assets.js` now stages
  just the frontend, the release binary and `policies/`, failing closed when the
  binary is missing.
* `stage-tauri-no-bundle-resources.cjs` mirrors the Rust layout into
  `_up_/backend-rs/`, verifies hashes and checks the staged binary still contains
  the `/desktop/identity` + `tline-backend-v1` contract.
* `check-tauri-bundle.cjs` now inspects the NSIS archive for
  `backend-rs/tline-backend-rs.exe` + `backend-rs/policies/gateway.rn`, compares
  extracted bytes and starts the extracted backend on a loopback port with a
  disposable home, requiring `/api/health` and a 401 for a remote-classified
  request.
* Obsolete Bun-specific scripts removed: `bun-backend-smoke.cjs`,
  `bun-terminal-smoke.cjs`, `check-brain-runtime.cjs`, `check-brain-docs.cjs`.
  File-length ratchet now covers `backend-rs/src/*.rs`.

Verification after the cutover:

```
bun copy-assets.js            -> Rust binary + policy staged with SHA-256 evidence
tauri build --bundles nsis    -> t-line_1.3.869_x64-setup.exe rebuilt (Rust-only resources)
bun scripts/check-tauri-bundle.cjs
  {"status":"pass","description":"NSIS extracted Rust backend started on loopback,
   served /api/health and rejected a remote-classified request with 401"}
cargo test (backend-rs)       -> 98 passed
bun test scripts              -> 21 pass, 0 fail
```

Known external issue: `frontend/src/components/superAgent/useSuperAgentConfig.ts`
still fails `tsc` because of the preserved, six-day-old WIP; the bundle above was
built with the frontend build step overridden and the already-built `frontend/dist`.
The file-length ratchet also reports stale `App.tsx`/`StudioTab.tsx` baselines
from the same WIP; both are outside this rewrite.

### Correction after cutover — non-HTTP surfaces were not audited

The route audit compared Express HTTP handlers only. Two primary surfaces are not
HTTP handlers and are still missing from the Rust gateway:

1. **Agent chat WebSocket.** `SuperAgentConsole.tsx:446` and
   `studioAgentSession.ts:54` open `ws://…/api/superagent?workspace=…`; the Rust
   gateway registers that path as an HTTP proxy, so the upgrade fails. The bridge
   also owns Core lifecycle (auto-start, ownership probe, SSE relay → socket
   fan-out) from `superAgentBridge.ts`, none of which is ported.
2. **SSE streaming.** The generic proxy buffers JSON with a timeout, so
   `text/event-stream` responses break, and
   `/api/superagent/assistant/agent-stream` (SSE, `agentTimelineStreamProxy.ts`)
   is not implemented at all.

Also unported from the same family: `superAgentRuntimeTarget` /
`superAgentCoreOwnership` startup selection and fail-closed ownership checks
(the Rust port only reads `TLINE_SUPERAGENT_CORE_PORT`), and the ACP engine
registry/bridge.

Status: the cutover commit and 1.3.870 release stand, but the objective is **not**
complete until these surfaces work; the next slices port the WebSocket bridge,
SSE streaming and runtime-target/ownership behaviour before any claim of parity.

## 35. Slice 26 — agent WebSocket bridge and SSE streaming

| Piece | Behaviour |
|:--|:--|
| `GET /api/superagent` | upgrade accepted for loopback operators; non-upgrade requests still forward through the HTTP proxy |
| Session rules | `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`; invalid sessions are told to open a session and closed |
| Core init | `POST /api/init` with `{workspace, mode:"single", clientMode:"tline", sessionId}`, retried five times with a status frame each attempt |
| SSE relay | single `GET /api/events?workspace&sessionId` subscription, frames split on blank lines, `id:` surfaced as `coreEventId`, exponential backoff to 30 s, connection status frames |
| Actions | `prompt` (POST `/api/chat`, unknown write outcome never retried), `abort` (2 s), `approve_permission` (validation + `ACCEPTED|NOT_FOUND|ALREADY_DECIDED|CORE_REJECTED|OUTCOME_UNKNOWN`), `answer_question`, `approve_plan`, explicit `resume_session` (requires `approved:true` for the same session), `core_health_probe`, `core_start` reports that lifecycle is externally supervised |
| ACP engines | explicitly rejected with a clear `chat_response` error instead of silently misrouting |
| SSE HTTP paths | generic proxy now streams `text/event-stream` instead of buffering, and `/api/superagent/assistant/agent-stream` proxies the Core journal with the same scope validation |

Live evidence with stub Core:

```
chat_response success=true session=s-1
PASS status=true event=true chat=true            (init, SSE event with coreEventId, prompt, abort)
generic SSE proxy: data: {"type":"stream","text":"frame-a"} / frame-b
agent-stream: 200 text/event-stream + both frames
```

Still unported from this family: `superAgentRuntimeTarget` selection and
`superAgentCoreOwnership` verification, automatic Core process start
(`ensureSuperAgentServer`), preset/multimodal prompt validation, reconnect
classification frames (`classifyCoreReconnect` shape) and the ACP engine bridge.

## 36. Slice 27 — runtime target, ownership and reconnect notices

| Piece | Behaviour |
|:--|:--|
| Selection | `TLINE_SUPERAGENT_RUNTIME` must be `primary`/`testing`; primary refuses a staging `SUPERAGENT_CONFIG_DIR` and any non-legacy owner mode; testing requires `supervised-external`, a non-protected port and an existing non-linked staging profile |
| Fixed at startup | resolved once in `main`, stored on `AppState`, and the Core client is built from that port |
| Ownership | `netstat -ano` listener PID (only when exactly one match), supervisor metadata (`core-supervisor-<port>.json`), plus an authenticated control-plane `GET /status` whose contract must report `version 1`, `role core-supervisor`, `mcpLifecycle not-owned`, `replayPolicy explicit-resume-only` |
| Fail closed | an invalid target aborts startup; a testing target with unverified ownership refuses both the HTTP proxy (503) and the WebSocket bridge |
| Probe | `GET /api/ping` must return `status:"ok"` and a semver version; any doubt reports `occupied`, never `free` |
| Route | `GET /api/superagent/runtime-target` returns the fixed target plus `ready` (no-store) |
| Reconnect | `core_reconnect_state` notices with phases `offline`, `explicit_resume_required`, `workspace_conflict`, `review_required`, `connected`, and `automaticChatReplayAllowed:false`; the bridge now emits these for init failure, unconfirmed prompt writes, refused resume and health probes |

Live evidence:

```
runtime-target (core down): {"selected":"primary","corePort":7888,"autoStartCoreAllowed":true,"ready":false,...}
runtime-target (core up):   {"selected":"primary","corePort":7888,"ready":true,...}
invalid target:             startup error "Unsupported SuperAgent runtime target" (fail closed)
```

Still unported: automatic Core process start, preset/multimodal prompt
validation, `GET /api/superagent/core/status` and the ACP engine bridge.

## 37. Slice 28 — prompt validation and Core readiness

| Piece | Behaviour |
|:--|:--|
| `multimodal.rs` | text/image parts validated like `superAgentMultimodal.ts`: 10 MiB per image, five images, PNG/JPEG/WEBP/GIF only, `data:` prefixes stripped, `jpg` normalised to `jpeg`, base64 size estimate with reject below 16 bytes, text-only model patterns refused, prompt history keeps `[image: …]` labels |
| Active preset gate | `GET /api/config` (Core) must name an active `single` preset that exists by id or name; otherwise the chat response is the exact "No active model preset selected for single mode" error. Unreadable config only warns, matching the previous behaviour |
| Model capability | the active preset's `model`/`modelName` is passed into validation, so a text-only preset refuses images |
| Core status | `GET /api/superagent/core/status` returns `since`, `attempts`, `nextRetryInMs`, `ready`, `autoStartAllowed`, `targetSelected`, `corePort`, `phase` and `reasonCode` (`CORE_READY`, `PORT_FREE`, `PORT_REQUIRES_EXTERNAL_START`, `PORT_UNVERIFIED`) with no-store |

Live evidence:

```
core/status: {"phase":"ready","reasonCode":"CORE_READY","ready":true,...}
RESULTS Model "gpt-3.5-turbo" does not support ima | Empty message. Please enter text or attach | accepted
```

`cargo test`: 109 passing.

## 38. Slice 29 — primary Core auto-start

| Rule | Behaviour |
|:--|:--|
| Preconditions | primary target only, `autoStartCoreAllowed` (port 7888), authenticated probe says `free` |
| Launch source | `TLINE_SUPERAGENT_SOURCE_DIR` must contain `package.json` (`name:"superagent"`, string version) and a built `dist/cli.js`; otherwise a clear error is returned and **no network install** is attempted |
| Spawn | `bun <cli> --server --client-mode tline` in the checkout directory, stdout/stderr appended to `~/.tline-superagent.log`, `kill_on_drop` set |
| Readiness | polls the authenticated `GET /api/ping` probe for up to 60 s; an early child exit fails immediately; `occupied` is reported, never adopted |
| Idempotence | a live owned child or an already compatible Core is never started twice |
| Shutdown | graceful shutdown kills the owned child; a force-killed backend can leave the Core running, which is documented rather than hidden |
| `core_start` action | now actually starts Core through the same guarded path instead of printing a refusal |

Live evidence with a fake SuperAgent checkout (contract-compatible CLI, not the real Core):

```
port 7888 before: False
core/status before: PORT_FREE
PASS chat.success=true
core/status after:  CORE_READY
[Core-AutoStart] starting Core: "...\\fake-superagent\\dist\\cli.js"
[Core-AutoStart] Core spawned pid=9840
fake-core-ready
[Core-AutoStart] Core is ready.
```

The test also confirmed the documented limitation: a force-killed backend left the
spawned Core listening; the leaked test process was killed explicitly afterwards.

## 39. Slice 30 — ACP engine registry

Engine profiles were extracted from the previous compiled registry into
`backend-rs/assets/acp-engines.json` (17.9 KB, 13 engines: antigravity,
superagent, opencode, cline, kilo, claude-code, cursor, windsurf, codex, zed,
continue, goose, aider). Machine paths are stored as `%USERPROFILE%`,
`%TLINE_ROOT%` and `%SUPERAGENT_SOURCE%` and expanded at read time, so the asset
is portable and never leaks a home directory.

| Piece | Behaviour |
|:--|:--|
| Installation status | recomputed on every read: path-like commands check the file plus `.exe/.cmd/.bat/.ps1`, bare names scan `PATH`/`PATHEXT` |
| Custom servers | merged from `~/.superagent-r/acp-servers.json` |
| Ordering | installed engines first, then by display name (matching the previous sort) |
| `GET /acp/status` | protocol `acp`, version `1.0.0`, transports and supported methods/features |
| `GET /acp/engines` | `{engines, defaultEngine:"superagent"}` with `no-store` |

Live evidence:

```
engine count: 13 default: superagent
ready engines: claude-code, cline, kilo, opencode, superagent
first three: claude-code, cline, kilo
placeholder leak: False
```

`cargo test`: 115 passing (registry load, placeholder leak, recomputed status and
ordering are covered).

## 40. Slice 31 — universal ACP engine client

`acp_client.rs` speaks newline-delimited JSON-RPC 2.0 over the engine's stdio,
mirroring `superAgentAcpClient.ts` and the event mapping of
`superAgentAcpBridgeAdapter.ts`:

| Concern | Behaviour |
|:--|:--|
| Handshake | `initialize` with `protocolVersion:1`, client info/capabilities, then `session/new` with `cwd`, `workspacePath`, `clientMode:"tline"` and the engine's `systemPromptAppend` |
| Prompt | `session/prompt` with a typed content array, 180 s acceptance timeout; real completion arrives via `session/update` |
| Control | `session/cancel` (5 s), `session/set_model` (15 s) |
| Reverse permissions | `session/request_permission` frames become `permission_required`; decisions are written back as a JSON-RPC result with the original id |
| Streaming | `agent_message_chunk`/`text_chunk` → `agent_event:text`, thought chunks → `agent_event:thought`, `tool_call` → `tool_start`, `tool_result` → `tool_end`, `usage_update` → `token_usage`, `status_change` → `status`/`done` plus terminal `chat_response` |
| Lifecycle | engine exit emits `done` + `chat_response`; `kill_on_drop` prevents orphans; ACP sessions are per WebSocket connection |

Live evidence with a fake stdio engine registered through
`~/.superagent-r/acp-servers.json`:

```
fake engine listed: True
PASS events=["text:hello from acp","tool_start:read_file","tool_end","done"]
```

One earlier attempt failed with `The directory name is invalid (os error 267)`
because the test passed a non-existent workspace path; the engine now reports that
as a clear launch error instead of hanging.

## 41. Slice 32 — post-cutover documentation and stale-suite cleanup

Eight test suites imported deleted TypeScript modules and could never run again:
`auth.test.ts`, `browserSessions.test.ts`, `superAgentParityBridge.test.ts`,
`superAgentPortProbe.test.ts`, `superAgentRuntime.test.ts`,
`superAgentTaskCancel.test.ts`, `superAgentTaskEvents.test.ts`,
`superAgentTaskRetry.test.ts`. They were removed together with
`scripts/verify-single-backend-runtime-target.ts`; `package.json` now runs only the
frontend suite, and the runtime/ownership coverage lives in Rust tests.

Living documents now point at the Rust modules: `AGENTS.md` (integration table,
crash triage sources, forbidden patterns, endpoint workflow), the release flow
manifest list, the runtime-target and reconnect guides, and the Brain
compatibility note. `docs/backlog.md` carries a historical-paths banner.

Behaviours those removed suites described that are **not yet ported** (next
slices; the generic proxy would otherwise forward them to the wrong Core paths):

| Endpoint | Previous behaviour |
|:--|:--|
| `GET /tasks/events` | SSE relay with exact session identity and bounded Core call |
| `POST /tasks/cancel/:action` | two-stage `prepare`/`confirm` operator cancellation, fixed path |
| `POST /tasks/retry/:stage` | two-stage retry with a fresh instruction, fixed path |
| `GET /parity/:action` | allow-listed read-only desktop actions (`tasks.snapshot`, `team.state`, …) |
| `/browser/managed/*` | verified loopback fingerprint + fixed sub-path proxy |

## 42. Slice 33 — fixed-path task, parity and browser handoff bridges

All five gaps from slice 32 are now ported with trusted-constant upstream paths:

| Endpoint | Behaviour |
|:--|:--|
| `GET /api/superagent/tasks/events` | validates workspace, session and optional SSE event id (`^[0-9a-f]{16}\.\d{1,12}$`), forwards `Last-Event-ID`, relays `text/event-stream`, maps 403→403 and otherwise 502 |
| `POST /tasks/cancel/:action` | `prepare`/`confirm` only; job id `clj_<8-17 digits>_<8 hex>`; confirm requires a 48-hex challenge; fixed Core path, 5 s, JSON object only |
| `POST /tasks/retry/:stage` | prepare requires a 20–4000 char fresh prompt; confirm requires the challenge and no prompt; 8 s, fixed Core path |
| `GET /parity/:action` | exact 10-entry allowlist, no caller-supplied URLs; `tasks.snapshot` cursor must be 64 hex, `team.state` session forwarded as `x-session-id`; capability responses validated for `server:"superagent"`, `schemaVersion:1`, array `commands` |
| `/browser/managed/register` + `/control` | identity and mode validation, CDP fingerprint computed locally from `GET /json/version` (loopback only, `devtools/browser/<uuid>` path, SHA-256 of pathname), register-then-control flow, 200/409 semantics |
| `POST /api/superagent/log` | acknowledged locally, never forwarded |

Live evidence:

```
tasks/events: data: {"type":"task","id":"t1"}
cancel prepare (valid):   {...path:/api/tline/tasks/cancel/prepare...} [200]
cancel confirm (no chal): {"error":"Invalid task control request."} [400]
retry prepare (short):    {"error":"Invalid retry request."} [400]
retry prepare (valid):    {...path:/api/tline/tasks/retry/prepare...} [200]
retry unknown stage:      {"error":"Unknown retry stage."} [404]
parity unknown:           {"error":"Unknown desktop parity capability."} [404]
parity bad cursor:        {"error":"Invalid task cursor."} [400]
parity capabilities wrong shape: {"error":"Upstream is not a compatible SuperAgent capability server."} [502]
register valid:   {"fingerprint":"0450...4b7f","success":true} [200]
register bad id:  {"error":"Invalid browser handoff identity.","success":false} [400]
register no CDP:  {"error":"The owned browser debugging endpoint is unavailable."} [409]
control agent:    {"mode":"agent","success":true} [200]
control bad mode: {"error":"Invalid browser control request.","success":false} [400]
```

`cargo test`: 120 passing, warning-free.

## 43. Slice 34 — explicit SuperAgent REST allowlist

The wildcard bridge is no longer a generic Core proxy. `superagent_allowlist.rs`
declares every forwarded `(method, path)` pair (74 entries) with `:name`
segments matching exactly one non-empty segment; anything else returns
`404 {"error":"Not found"}` before a request is built.

Covered families: sessions/history, config/providers/presets, workspaces/files/
chains, memory/documents/skills/tasks, background tasks, browser helpers/projects,
advisor/instances/status/shutdown. Routes with dedicated handlers are deliberately
absent from the list, and a test enforces that they are not duplicated.

Live evidence (stub counts upstream hits):

```
allowed GET /config:                 path=/api/config [200]
allowed GET /sessions/s-1/export:    path=/api/sessions/s-1/export [200]
blocked GET /shell/exec:             {"error":"Not found"} [404]
blocked POST /config:                {"error":"Not found"} [404]
blocked GET /sessions/s-1/export/extra: {"error":"Not found"} [404]
upstream hits: ["/api/config","/api/sessions/s-1/export","/api/config"]   (no blocked path)
```

`cargo test`: 123 passing, warning-free.

## 44. Slice 35 — SSE resume by last event id

The bridge now remembers the newest `coreEventId` per WebSocket and appends it as
`lastEventId` when it reconnects the Core subscription, so a dropped stream resumes
instead of replaying the journal.

Live evidence (stub Core records the query per connection):

```
PASS ids=["0011223344556601.1","0011223344556602.2","0011223344556603.3"]
     lastEventId-per-connection=[null,"0011223344556601.1","0011223344556602.2"]
```

`cargo test`: 123 passing.

## 45. Slice 36 — Studio session boundary and Core watchdog

| Piece | Behaviour |
|:--|:--|
| Studio boundary | `agentProfile=studio` requires a `studio-<alnum>…` session id (7–121 chars after the prefix); otherwise the socket receives a status frame and closes before any Core call, so a Studio chat can never adopt a normal session |
| Watchdog | primary-only, respects `TLINE_SKIP_SUPERAGENT_AUTOSTART=1`, watches the owned child every 10 s, restarts with exponential backoff 2 s→60 s and stops after five consecutive attempts; it never adopts a listener it does not own |
| Budget reset | a successful restart resets the attempt counter; a healthy child clears it on the next tick |

Live evidence:

```
STUDIO Studio agent connections require a sessionId starting with 'studio-'.
status after spawn: CORE_READY
killing core pid=17768
new core pid=17780 status=CORE_READY
watchdog restarted: True
[Core-Watchdog] restart attempt 1 in 2000ms
[Core-Watchdog] Core restarted.
```

`cargo test`: 124 passing, warning-free.

## 46. Slice 37 — Studio / Motion proxy (audit-found gap)

The frontend coverage audit found a missing subsystem rather than a false alarm:
`/api/superagent/studio*` and `/api/superagent/motion*` had no Rust route, so
every Studio editor call would have returned 404. `studio_proxy.rs` now ports
`studioProxy.ts`:

| Concern | Behaviour |
|:--|:--|
| Route allowlist | exact catalogue paths, `presets/<slug>`, `effects/<slug>`, `assets/asset-<64 hex>`, `audio/audio-<64 hex>[/waveform]`, storyboard actions, project-scoped suffixes (render, presets/effects previews, effect stack, resize, upscale, history, templates, variants, beat-sync, particles, typography, bundle, vectorize, mockup, chart, player, quality, vision review/repair, captions, frames/N.png, code assets), jobs and code-video artefacts |
| Method rules | the previous GET/HEAD/POST exclusions (read-only vs. mutating) are enforced |
| Workspace | requires `?workspace=` or `x-workspace-path`, refuses conflicts (400), requires a registered local workspace (403), then performs the Core trusted-directory handshake (503 on failure) cached per port+real path |
| Uploads | JSON only, with the same 1/1.6/3 MB route-specific caps and 413 |
| Query | only documented filters (`effects`: limit/offset/category/q/targetKind/tag ≤120 chars; project code `trigger` allowlist) |
| Transport | Range forwarded for artefacts, HEAD without a body, `/events` unbounded, long renders 120 s, others 30 s, whitelisted response headers, streamed bodies |

Live evidence:

```
studio projects: {"path":"/api/studio/projects",...,"trustHits":1} [200]
motion projects: {"path":"/api/motion/projects",...,"trustHits":1} [200]
studio unknown:  {"error":"Studio route not found"} [404]
no workspace:    {"error":"Studio workspace is required"} [400]
unregistered:    {"error":"Workspace is not registered as a local T-Line workspace"} [403]
events SSE:      data: {"type":"studio"}
generate POST:   {"path":"/api/studio/generate",...} [200]
trust hits:      1   (cached across all requests)
```

`cargo test`: 126 passing.

## 47. Slice 38 — plugin API bridge and module-level audit

**Plugin gap.** `superAgentPluginRoutes.ts` was mounted at the router root and is
not an Express path the route audit could see. `plugin_routes.rs` now ports all
five routes on fixed Core paths:

| Route | Behaviour |
|:--|:--|
| `GET /plugins` | Core `/api/plugins` (3 s); a failure or missing array returns `{success:false, plugins:[], staged:[], diagnostics:[]}` with HTTP 200 |
| `GET /plugins/:id` | Core detail, 4 s, upstream status preserved |
| `GET /plugins/:id/logs?lines=` | line count clamped to 1–400 (default 80) |
| `GET /plugins/:id/ui` | blank id → 400, else Core UI metadata |
| `POST /plugins/:id/action` | management action with the caller body, 6 s |

**Module audit (80 archived modules).** Remaining known gaps after this slice:

| Module | Gap |
|:--|:--|
| `sessionManager.ts` | `/sessions*` history is served from Core `/api/history*` with title/message transformation; the generic allowlist currently maps those paths to `/api/sessions`, which does not exist on Core |
| `crashDiagnostics.ts` | no crash JSONL writer yet in the Rust backend |
| `acpMcpProvisioner.ts` | no MCP provisioning for ACP engines |
| `superAgentSessionLifecycle.ts` | init-ack readiness gating is simpler than the previous lifecycle manager |
| `logRotation.ts` | backend log rotation not implemented |

Covered by existing modules: preview transport (`securePreviewProxy` is a
http-proxy wrapper whose behaviour lives in `preview_proxy.rs`), JSON limits
(per-route caps), unified logger (tracing), SSH helpers (workspace fs handling),
and policy/yolo/compaction routes.

`cargo test`: 127 passing.

## 48. Slice 39 — session history bridge

`history_routes.rs` replaces the incorrect generic mapping (`/sessions` →
`/api/sessions`, which Core does not serve) with the real `/api/history*` calls
and the console-facing transformations from `sessionManager.ts`:

| Endpoint | Core path and behaviour |
|:--|:--|
| `GET /sessions` | `GET /api/history/sessions` + `limit`/`offset`; titles cleaned (XML tags, `[Last:`/`[First:]`, arrows, bracketed memory tags, CLI prompt headers, role prefixes, slash commands, path keys, duplicate fragments), noise/greeting-only sessions fall back to first/last substantive text, 45-char cap, sorted by timestamp with `totalCount`/`hasMore` |
| `GET /sessions/:id` | `GET /api/history?sessionId=`; supports the `prefix::id` form, extracts reasoning into `thought`, maps tool calls/results/args, drops noise, truncates results over 10 000 chars, tail-paginates |
| `POST /sessions` | `POST /api/history/session` |
| `DELETE /sessions/:id` | `DELETE /api/history/session/:id` |
| `GET /sessions/:id/export` | `/api/history/session/:id/export?format=` (5 s) |
| `POST /sessions/import` | `POST /api/history/import` (5 s) |
| `GET /sessions/search` | `/api/history/search?q=&limit=` |
| `POST /session/release` | `POST /api/session/release` |

The eight session entries were removed from the generic allowlist so the
dedicated handlers are the only owners.

Live evidence with a dirty stub journal:

```
count: 3 total: 3 hasMore: False
  sess_300_c | Refactor storage layer | 1767398400000   (XML tags stripped)
  sess_200_b | fix the parser bug now | 1767312000000
  sess_100_a | hi | 1767225600000
messages: 4
  user: fix it
  thought: thinking hard
  assistant: done
  tool: Tool 'read_file' completed. read_file x     (args parsed from JSON string)
search/export/delete/release: correct /api/history* paths, release succeeds
```

`cargo test`: 132 passing.

## 49. Slice 40 — crash diagnostics and bounded logs

| Piece | Behaviour |
|:--|:--|
| Crash log | `~/.tline-logs/backend-crashes.jsonl`, synchronously appended (create+append), rotated to `.jsonl.1` above 2 MB |
| Events | `startup` on boot, `uncaught_exception` from the panic hook (origin + message + last 25 sanitized backend lines), `exit` with `normal_exit`/`unexpected_exit` |
| Sanitizing | `Bearer …` → `[REDACTED]`, JWT-shaped `eyJ…` triplets → `[REDACTED_JWT]`, `api_key/access_token/password/secret/token…` values redacted, 8 000-char cap, 12 KB tail context, 360 chars per line |
| Backend log | tracing now tees stderr into `~/.tline-backend.log` through a `RotatingFile` writer capped at 5 MB (keeps newest half plus a rotation marker, checked every 512 writes) |

Live evidence:

```
crash log: {"at":"2026-12-17T13:47:59.769Z","event":"startup","nodeVersion":"0.1.0","pid":6112,"runtime":"rust","uptimeMs":0}
backend log: 2026-12-17T13:47:59.824801Z  INFO tline_backend_rs: tline-backend-rs listening address=127.0.0.1:5782
```

`cargo test`: 137 passing, warning-free.

## 50. Slice 41 — lifecycle readiness gating and ACP MCP provisioning

| Piece | Behaviour |
|:--|:--|
| Lifecycle states | `CONNECTED → INIT → INIT_ACK → SSE_CONNECTING → READY`; a stream end or refusal drops back to `SSE_CONNECTING`, so readiness requires both an init ack **and** a live subscription |
| Prompt gate | before preset/multimodal checks, a prompt on a non-ready socket returns the exact "Assistant session is not ready yet. Please wait for initialization and stream subscription." error and never reaches Core |
| ACP provisioning | `acp_mcp_provisioner.rs` ports `acpMcpProvisioner.ts`: `opencode.json` at the workspace root gets `mcp.superagent = {type:"local", command:[bun, cli, --mcp]}` and Cline's `cline_mcp_settings.json` gets the server with `autoApprove`; runs once per ACP session |

Live evidence:

```
RESULT success=false error=Assistant session is not ready yet. Please wait for initialization and stream subscription.
RESULT success=false error=... (stub closed SSE immediately: still not ready — correct)
RESULT success=true  error=-          (stub keeps the stream open, prompt accepted)
```

`cargo test`: 138 passing.

## 27. Slice 18 — Brain launch recovery (2 routes) — Brain complete

Evidence-bound reconciliation with the persisted CLI Bridge job:

* A reservation is read only when it is a regular file ≤2 KiB with a valid agent
  id, a 32-hex token and a positive `createdAt`.
* The idempotency key must be exactly `brain:<taskId>:<token>`; legacy
  reservations without a key are reported as `legacy-unknown` and never removed.
* Bridge snapshots must carry the same key **and** a cwd that canonicalizes to
  the task scratch directory, otherwise the request fails closed.
* States: `clear`, `legacy-unknown`, `conflicting-jobs`, `missing-evidence`,
  `already-recorded`, `verified-match`.
* Recover requires `confirm: true`, a single matching job, unchanged ownership,
  a recognized CLI; it records the delegation, removes the reservation, appends
  one audit row (1 MiB cap) and reports `retryDispatched: false`.

Live evidence:

```
inspect: {"state":"verified-match","reviewRequired":true,"matches":[{"jobId":"clj_7_deadbeef","cli":"codex","status":"succeeded","completionState":"artifacts_verified"}]}
recover (no confirm): 409
recover: {"recovered":true,"retryDispatched":false,"status":"succeeded"} [200]
reservation gone: True | audit rows: 1
inspect after: {"state":"clear","reviewRequired":false}
delegation: {"jobId":"clj_7_deadbeef","agentId":"main","cli":"codex"}
```

A snapshot-name length bug (40 vs the correct 46 characters) was found by this
e2e run: it made the gateway report `missing-evidence` for a valid job. Fixed and
re-verified.

## 28. Slice 19 — route delta audit, module split, auth and git leftovers

The audit compares every Express route (with its real mount prefix) against the
registered Rust routes, normalizing `:param`/`{param}` and honoring subtree
wildcards. Result at slice 18: **15 routes remaining** of 206.

Housekeeping: `brain_tasks.rs` had reached 997 lines, so the delegation guards
were extracted to `brain_delegation.rs` (799 + 213). Behaviour unchanged, 90
tests still green.

Implemented and live-tested:

| Route | Evidence |
|:--|:--|
| `POST /api/auth/setup` | `abc` -> 400 min length; first success returns a JWT; second -> 400 `Setup is already completed.` |
| `GET /api/auth/verify` | loopback -> `{"valid":true,"source":"local"}` |
| `POST /api/auth/change-password` | wrong current -> 401; correct -> `Master password updated successfully.` |
| `GET .../git/commit-details` | author, date, message and file list for a real commit |
| `GET .../git/commit-diff` | real unified diff (`+two`) |
| `POST .../git/discard` | single file restored; `all` removes tracked and untracked changes |

`cargo test`: 90 passing.
