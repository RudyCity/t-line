# Studio Agent isolation — deterministic E2E (2026-12-09)

Follow-up to items **1, 2 and 3** of [2026-12-08-studio-agent-e2e-evidence.md](2026-12-08-studio-agent-e2e-evidence.md). This run removes the model provider from the loop, so the result is reproducible.

## Root causes found (and fixed)

1. **The editor toolset was invisible.** A custom provider is probed once for native tool support. The previous stub answered the probe without a tool call, so Core fell back to prompt-based tool calling (no `tools` in the request). Real models then produced no tool calls. The stub now answers `probe_tool` with a real tool call, which is also the correct behaviour for a native-tool provider.
2. **The request classifier emptied the Studio schema.** Even in native mode, `LoopIterationProcessor` narrows tool schemas by request category for tier-single agents. A conversational editor prompt produced **zero** model-visible tools. The Studio profile now pins `activeModeOverride = "implement"`, which keeps its nine tools visible while general chat keeps its own classified toolset. Regression assertion added to `superagent/tests/server.test.ts` (70/70).

## Harness

`scripts/e2e-studio-agent-isolation.ts` starts a stub OpenAI-compatible endpoint and an isolated Core (port 7899, private config copy, `concurrencyLimit: 2`), creates a project, opens one Studio session (`agentProfile: studio`) and one general session, and sends both prompts at the same time. The stub scripts `studio_inspect_project → studio_edit_project → studio_desktop_focus` for the Studio request and a plain `OK` for general chat, delaying each response so overlap is measurable.

## Result — 14/14 checks, exit 0

| Check | Result |
|---|---|
| Studio profile applied / general session has no profile | pass |
| Studio turn and general turn both completed | pass |
| Project revision advanced 1 → 2, title changed to `Halo E2E` | pass |
| Studio tool sequence exactly inspect → edit → focus | pass |
| Desktop focus targets the project at frame 0 | pass |
| General chat answered `OK` | pass |
| Studio request schema = exactly nine `studio_*` tools, never `run_command` | pass |
| General request receives **no** Studio tool schema (`list_tools`, `describe_tool` only for that brief prompt) | pass |
| Both model requests overlapped in time (`concurrencyLimit: 2`) | pass |

Raw evidence (request timeline, tool schemas, revisions): [2026-12-09-studio-agent-isolation-e2e.json](2026-12-09-studio-agent-isolation-e2e.json).

## Pipeline separation — what is guaranteed now

- The Studio panel owns a `studio-` session with the `studio` profile, its own WebSocket and its own queue; it never reuses the general chat session.
- Core builds the Studio agent with a Studio-only prompt and the nine-tool Studio toolset; no shell, filesystem, browser, MCP or delegate tools are in its catalog.
- The general chat session keeps the full catalog and its classifier-driven narrowing. In the E2E run above, the two sessions' model requests were distinct, concurrent, and carried different tool schemas.
- Both still edit the same canonical project through revision-guarded Studio operations.

## Concurrency setting (item 3)

`concurrencyLimit` is now **2** in the active Core config (`~/.superagent-r/model-config.json`), with a timestamped backup next to it (`model-config.json.bak-concurrency-*`). The isolated Core run above proves two turns overlap with that limit. The shared Core on port 7888 was already offline when this setting was applied and was **not** restarted or killed by this work; the value takes effect on its next start. Verify with `GET /api/config` after it is up.

## Remaining verification

The desktop UI itself was not driven (no running T-Line frontend). The panel transport is covered by `StudioAgentSession`/`StudioAgentPanel` tests and the bridge URL/profile assertions; a packaged-app run is still the final acceptance step.
