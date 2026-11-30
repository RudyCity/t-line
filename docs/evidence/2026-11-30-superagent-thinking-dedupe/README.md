# Evidence: SuperAgent "Thought Process" de-duplication (2026-11-30)

Scope: verify that the SuperAgent console renders a single `Thought Process` accordion whose text is
not duplicated, after the de-duplication changes from release 1.3.760 (`superAgentStreamDedupe`,
single-SSE-subscription guard). Produced by teammate `verify` for shared task `task-3`.

**Status: PASS (Must #1 closed via the ACP engine).** The `Thought Process` accordion was captured
live on the Antigravity ACP engine: exactly **one** accordion for the turn, 247-char reasoning text
rendered once, no repeated sentence/paragraph/word-run. The Core-preset route stayed PARTIAL (no
reachable reasoning-capable preset on this host); both routes share the same thinking pipeline
(`agent_event {type:'thought'}` → `handleAgentEventPayload` → `mergeStreamChunk` →
`ThoughtAccordionItem`), so the ACP capture is valid evidence for the console rendering.

Earlier Core-preset attempt (kept for the record, superseded by the ACP PASS below):
the de-duplication logic was verified live in the running app bundle; the `Thought Process`
accordion could not be observed through a Core preset because no reachable preset emitted a
reasoning stream.

## Environment

- T-Line web UI served by the backend SPA: `http://127.0.0.1:5779` (also `http://[::1]:5773` Vite dev).
- Backend dev (`bun --watch`) on `:5779`; SuperAgent Core on `:7888` started by the bridge's canonical
  eager start (`startSuperAgentEager()`), never spawned manually.
- UI footer showed `t-line v1.3.770` during the final attempts (concurrent release train).
- Browser automation: `agent-browser` 0.26.0, session `v3`.

## Method / commands that actually worked

`agent-browser open <url>` hangs on this app because the page never fires a settled `load` event, and
PowerShell pipelines can block on the CLI's stdout. Two workarounds were required:

1. Bootstrap with a blank page, then navigate from page context:

   ```powershell
   cmd /c "agent-browser --session v3 open about:blank"
   $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('location.href="http://127.0.0.1:5779"'))
   cmd /c "agent-browser --session v3 eval -b $b64"
   cmd /c "agent-browser --session v3 wait 9000"
   ```

2. Always redirect CLI output to a file through `cmd /c` (a bare PowerShell pipe intermittently hangs).

Console/accordion inspection used a single `eval` that returns JSON:

```js
JSON.stringify({
  presetLabel: Array.from(document.querySelectorAll('button'))
    .map(b => b.textContent.trim()).find(t => t.startsWith('preset:')) || null,
  thoughts: document.querySelectorAll('.sa-thought-accordion').length,
  assistant: Array.from(document.querySelectorAll('.sa-assistant-message')).map(e => e.innerText.slice(0, 220)),
  running: /SuperAgent is thinking/i.test(document.body.innerText),
})
```

Preset switching was done in page context (`handlePresetChange` is bound to the preset row `<button>`),
always verifying the `preset:` label changed before sending a prompt:

```js
// 1) open menu
Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim().startsWith('preset:')).click();
// 2) click the row (after ~1.2s)
Array.from(document.querySelectorAll('button'))
  .filter(b => b.textContent.trim().toLowerCase().startsWith('<preset-id>'))[0].click();
```

## Chronology

1. **Core down, canonical path blocked (09:0x-09:2x).** Vite and Core were down while the backend was
   mid-refactor. The bridge logged `Initial session init not successful: connect ECONNREFUSED
   127.0.0.1:7888`, and the console showed `Connecting to SuperAgent bridge...` with a disabled input.
   - A canonical WS kickstart (`/api/superagent?workspace=...&sessionId=...` + `{type:"prompt"}`) was
     rejected before `ensureSuperAgentServer()` could run:
     `{"type":"session_lifecycle","state":"ERROR"}` then
     `{"type":"chat_response","success":false,"error":"Assistant session is not ready yet. Please wait for initialization and stream subscription."}`
     (`canonical-kickstart.json`, `blocked-core-down.log`).
   - No manual Core spawn and no backend restart were performed (per instructions); the stack recovered
     through the lead's backend reload, which ran the canonical eager start.
2. **Core up (lead signal "STACK READY").** `SuperAgent server is ready on port 7888` in the bridge log;
   console became READY (`preset: silah`, input enabled).
3. **Reasoning-preset attempts.** Preset labels were verified to change before each prompt:
   - `9router` (`qd/qmodel_38max`): turn `67cf1dea-fd90-4c28-8426-b1bfe8ce2f75` **Failed** —
     `[SYS] Communication error: Unable to connect. Is the computer able to access the url?` (provider
     unreachable). 0 accordions.
   - `chatgpt-thinking` (`auto`, delegate path): prompt accepted, console stayed in **Running** for
     >2 minutes with no streamed assistant text and 0 accordions.
   - `silah` (`deepseek/deepseek-v4.1-flash`): completed normally earlier in the day with 0 accordions
     (this model emits no reasoning events).
   - Local model servers that could have produced ` thinking`-tag reasoning were closed at test time
     (`:8000` and `:8080` not listening; presets `qwen3.8`/`local` unavailable).
4. **Live module verification (independent of Core).** On the Vite dev page the running app serves the
   fixed module, and feeding it duplicated frames collapses correctly (`dedupe-module-live.json`):

   ```json
   {"page":"http://[::1]:5773/","liveModuleLoaded":true,"mergedEqualsSingleDelivery":true,
    "mergedLength":102,"expectedLength":102,"thoughtBlocksAfterDedupe":1,"totalBlocksAfterDedupe":2}
   ```

   Input was three frames replayed twice each (simulating two overlapping SSE subscriptions), then two
   identical thought blocks plus one answer. Merged text equals the single delivery, and two thought
   blocks collapse to one.

## Raw artifacts

| File | Content |
|---|---|
| `dedupe-module-live.json` | raw JSON from the live module check above |
| `attempts.json` | per-preset attempt record (label, prompt, turn id, result, accordion count) |
| `turn-state.json` | raw JSON of the final console DOM state (assistant text, accordion count) |
| `console-turn.png` | full-page screenshot of the console after the attempts |
| `blocked-core-down.log` / `stack-state.txt` | listener state, process owners, backend/bridge log excerpts |
| `canonical-kickstart.json` | raw WS kickstart events showing the lifecycle gate rejection |
| `acp-engine-attempt.json` | ACP attempt: engine label, prompt, raw accordion JSON, duplication analysis |
| `acp-thought-text.txt` | exact `Thought Process` accordion text captured from the ACP turn |
| `acp-console-turn.png` | full-page screenshot of the console with the single accordion |

## Percobaan jalur ACP — PASS (menutup Must #1)

Engine ACP memakai pipeline thinking yang sama dengan Core: adapter mengirim
`{type:'agent_event', event:{type:'thought', content: delta}}` → `handleAgentEventPayload` →
`mergeStreamChunk` → `ThoughtAccordionItem`. Karena itu accordion dari engine ACP sah sebagai bukti
tampilan thinking tidak dobel.

1. Console dibuka di `http://127.0.0.1:5779`, tombol engine berlabel
   `Execution Core: Superagent Core (OpenRouter (Multi-Model))`.
2. Engine diganti lewat menu "Execution Core" → baris `Antigravity (Gemini)`; label diverifikasi
   berubah menjadi `Execution Core: Antigravity (Gemini) (Gemini 3.8 Flash (High))` **sebelum** prompt.
3. Prompt dikirim: `Pikirkan singkat lalu jawab satu kalimat: apa itu SSE?`
4. Dalam ±10 detik `.sa-thought-accordion` muncul. Ekstraksi DOM (JSON mentah di
   `acp-engine-attempt.json`):

   ```json
   {"accordions":1,"textLength":273,"header":"THOUGHT PROCESS (247 chars)",
    "repeatedSentences":0,"repeatedParagraphs":0,"longestImmediateWordRepeat":0,
    "assistant":["ASSISTANT\nServer-Sent Events (SSE) adalah teknologi berbasis protokol HTTP ..."]}
   ```

   Isi accordion (`acp-thought-text.txt`) adalah reasoning 247 karakter **sekali** — bukan hasil
   penggabungan dua kali — dan tidak ada kalimat/paragraf/deret kata yang berulang.
5. Screenshot: `acp-console-turn.png`.

**Kesimpulan ACP:** accordion `Thought Process` tampil **tepat satu blok tanpa duplikasi** →
Must #1 LULUS lewat jalur ACP. Setelah capture, engine dikembalikan ke `Superagent Core`, browser
ditutup, dan session uji dihapus.

## Conclusion

- **PASS for Must #1 (ACP route).** One `Thought Process` accordion rendered for the captured turn,
  with the reasoning text shown exactly once and zero repeated sentences, paragraphs or word-runs;
  screenshot `acp-console-turn.png`, raw DOM JSON `acp-engine-attempt.json`, text `acp-thought-text.txt`.
- **The Core-preset route remains PARTIAL** for the record: no reachable reasoning-capable preset on
  this host at test time (provider unreachable, delegate silent, local thinking servers offline).
  That limitation is about model availability, not about the rendering pipeline — the ACP capture
  exercises the same `thought` event → `mergeStreamChunk` → `ThoughtAccordionItem` path.
- Module-level evidence still holds independently: `dedupe-module-live.json` shows replayed frames
  merging to a single delivery (102 chars, not 204) and two identical thought blocks collapsing to one.
- Cleanup performed after the run: engine restored to `Superagent Core`, preset `silah`, browser
  session closed, test session `sess_1796007911980_5yb4a1` deleted through
  `DELETE /api/superagent/sessions/<id>?workspace=<ws>` (200 `{"success":true}`).
