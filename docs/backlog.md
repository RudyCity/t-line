# Backlog — Dedupe Thinking SuperAgent

> **Status 2026-12-17:** the backend is now the Rust gateway (`backend-rs/`); paths
> below that mention `backend/src/*.ts` are historical records of the original fix
> locations. The dedupe behaviour itself lives in `backend-rs/src/superagent_ws.rs`
> (one SSE subscription per socket) and the frontend merge/dedupe layers.

Status per **2026-11-30**. Cakupan: menghilangkan blok *Thought Process* dan balasan asisten yang tampil ganda di SuperAgent Console, serta perbaikan relay SSE yang menjadi akarnya.

## Konteks singkat

Satu WebSocket bisa memiliki dua langganan `/api/events` Core yang overlap (retry session-init, `core_health_probe`, `resume_session`), dan parser frame meneruskan data dari respons yang sudah digantikan. Akibatnya setiap frame `reasoning`/`text` tiba dua kali dan merge append-only merender paragraf yang sama dua kali. Perbaikannya dua lapis: satu langganan SSE per WebSocket di backend, plus merge idempoten dan dedupe render di frontend.

## Sudah selesai (terverifikasi di git)

| Commit | Isi | Bukti |
|---|---|---|
| `151c622` | `connectToSuperAgentSSE()` menolak langganan kedua saat masih *connecting*/live, parser membuang frame dari request yang sudah digantikan, flag *connecting* dibersihkan di semua jalur (200/non-200/end/error), percobaan macet dibuang setelah 30 s. Frontend: `mergeStreamChunk` menggantikan merge append-only, `dedupeRedundantThoughts` dijalankan saat render, dan turn aktif tidak lagi ditimpa sync riwayat. | CHANGELOG `[1.3.760]`; suite dedupe 12 kasus; frontend vitest 432 test |
| `d48f27c` | Keputusan "satu langganan" diekstrak ke modul murni `backend/src/sseSubscriptionGate.ts` (3 fungsi + `SSE_CONNECT_STALL_MS`) dan dikunci 8 test di `backend/tests/sseSubscriptionGate.test.ts`. | CHANGELOG `[1.3.764]`; suite baru 8 passed |

### Item tim A–E (selesai, dirilis 1.3.772)

| Item | Cakupan | Status |
|---|---|---|
| A | Dokumen backlog ini (`docs/backlog.md`) | Selesai — dirilis bersama 1.3.772 |
| B | Assertion CI bahwa `core_health_probe` & `resume_session` melewati gate satu-langganan | Selesai — `backend/tests/sseSubscriptionGate.test.ts` |
| C | Relay SSE + integration test dengan fake Core HTTP server | Selesai — `backend/src/superAgentSseRelay.ts` + 5 test |
| D | Pecah `backend/src/superAgentBridge.ts` (< 1000 baris) | Selesai — 1339 → 863 baris (+3 modul) |
| E | Bukti visual accordion Thought Process | Selesai — PASS via ACP: 1 accordion, 247 char sekali (`docs/evidence/...`) |

Semua item di atas ditutup dengan artefak/commit yang bisa diperiksa (rilis 1.3.772).

### Item lanjutan (selesai, dirilis 1.3.777)

| Item | Cakupan | Status |
|---|---|---|
| F (N3) | Dedupe berbasis event id Core: relay meneruskan `coreEventId` sebagai field aditif, console membuang id yang berulang sebelum efek samping apa pun, heuristik teks hanya fallback untuk frame tanpa id | Selesai — `backend/src/superAgentCoreEventFrame.ts`, `frontend/src/components/coreEventIdDedupe.ts`, 11 test pipeline console + 4 test helper backend |
| G (N1) | Pecah blok spawn proses dari bridge: spawn, readiness dengan probe terautentikasi, startup lock, dan exit cleanup | Selesai — `backend/src/superAgentProcessLifecycle.ts`; `superAgentBridge.ts` 863 -> 518 baris |

---

## 1. Must-Have

### M1. Bukti visual accordion Thought Process dengan preset ber-reasoning

**Kenapa penting.** Seluruh pengamanan saat ini dibuktikan lewat pure function dan assertion sumber (8 test `sseSubscriptionGate` + 12 test `superAgentStreamDedupe`). Tidak ada satu pun bukti bahwa di UI nyata satu blok *Thought Process* muncul sekali dan isinya reasoning yang benar. Regresi relay bisa lolos meski semua test hijau.

**File/komponen terkait.**

- `frontend/src/components/SuperAgentMessageItem.tsx` — `ThoughtAccordionItem` (baris 490–527), label `Thought Process` di baris 509, dipakai di baris 470.
- `frontend/src/components/SuperAgentGroupedMessages.tsx` — `dedupeRedundantThoughts` dijalankan saat render (baris 28).
- `frontend/src/components/superAgentStreamDedupe.ts` — `mergeStreamChunk` (baris 41), `dedupeRedundantThoughts` (baris 60).
- `frontend/src/components/SuperAgentConsoleUtils.ts` — ekstraksi `reasoning` (baris 110–141) dan pengenalan tipe event thought/reasoning (baris 425–433); pemanggilan merge di baris 443 dan 457.
- `frontend/src/components/SuperAgentConsole.tsx` — `isTurnActiveRef` (baris 77, 95, 101).
- `backend/src/superAgentBridge.ts` — gate di `connectToSuperAgentSSE()` (baris 752–760) dan guard parser (baris 851).
- Direktori bukti: `docs/evidence/2026-11-30-superagent-thinking-dedupe/` — **belum ada** per 2026-11-30 (dibuat pada item E).

**Catatan preset.** Uji 2026-11-30 memakai preset `silah` (`deepseek-v4.1-flash`) dan **tidak mengeluarkan stream reasoning**, sehingga tangkapan layar akan kosong tanpa blok *Thought Process* walaupun dedupe bekerja. Untuk bukti ini wajib pilih preset model yang memang mengeluarkan reasoning; hasil dengan `silah` hanya dicatat sebagai keterbatasan, bukan bukti dedupe.

**Kriteria selesai.**

1. Dua tangkapan layar di `docs/evidence/2026-11-30-superagent-thinking-dedupe/`: (a) accordion terbuka berisi teks reasoning, (b) minimal dua turn tanpa paragraf yang terulang di dalam satu blok.
2. Setiap gambar disertai nama preset, versi Core, timestamp, dan langkah reproduksi singkat.
3. CHANGELOG merujuk direktori bukti tersebut, dan preset yang dipakai bukan `silah`.

---

## 2. Good-to-Have

### G1. Perluas assertion CI untuk health probe & resume

**Kenapa penting.** Suite sekarang hanya membuktikan bahwa `connectToSuperAgentSSE()` memakai policy (`backend/tests/sseSubscriptionGate.test.ts` baris 83–102, 2 test) dan bahwa parser dipagari. Dua pemanggil gate yang paling rawan — `core_health_probe` dan `resume_session` — belum dikunci eksplisit: keduanya memanggil `connectToSuperAgentSSE()` dari handler pesan (baris 1011 dan 1037), dan regresi termudah adalah memanggil `http.request` langsung atau memindahkan gate sehingga pemanggil lain lolos. Assertion sumber saat ini juga rapuh terhadap refactor item D karena bergantung pada string `function connectToSuperAgentSSE() {`.

**File/komponen terkait.**

- `backend/src/superAgentBridge.ts` — handler `core_health_probe` (baris 1007–1018), `resume_session` (baris 1019–1047), `scheduleSseRetry` (baris 742).
- `backend/tests/sseSubscriptionGate.test.ts` — describe "superAgentBridge relay uses the policy" (baris 83–102).
- `.github/workflows/core-owner-routing.yml` — perintah vitest di baris 48–49; path filter di baris 4–31 **belum** memuat `backend/src/superAgentBridge.ts`, `backend/src/sseSubscriptionGate.ts`, atau test-nya, jadi suite ini belum pernah dijalankan CI.

**Kriteria selesai.**

1. Test baru: health probe dan resume masing-masing memicu paling banyak satu `http.request` baru, dan frame hanya di-relay sekali.
2. `.github/workflows/core-owner-routing.yml` menambah path filter dan menjalankan `backend/tests/sseSubscriptionGate.test.ts` (plus test relay dari G2).
3. CI hijau di `windows-2025` dan `ubuntu-24.04`.

### G2. Integration test relay SSE dengan fake Core HTTP server

**Kenapa penting.** Semua pengujian yang ada bersifat pure function atau assertion sumber; tidak ada yang benar-benar menjalankan relay lewat socket. Tiga risiko utama — dua koneksi overlap menghasilkan frame ganda, `ws.send` terpanggil dua kali, dan replay buffer menggandakan event — tidak mungkin tertangkap tanpa server palsu.

**File/komponen terkait.**

- `backend/src/superAgentBridge.ts` — `handleSuperAgentConnection` (baris 698), `connectToSuperAgentSSE` (baris 752), `sseReq = http.request` (baris 789), parser + buffer event (baris 848–869), `ws.send(dataStr)` (baris 858).
- `backend/src/superAgentSseParser.ts` — parser frame (field `id` di baris 11, dispatch baris 119–131).
- `backend/src/superAgentSessionLifecycle.ts` — cursor `lastEventId` (baris 77) dan `recordCoreEventId` (baris 200).
- Pola fake-server yang bisa ditiru: `backend/tests/coreReconnectSafety.test.ts`, `backend/tests/superAgentExternalPortUnavailableR4.test.ts`.

**Kriteria selesai.**

1. Test menjalankan HTTP server palsu yang mengirim SSE dengan id event, lalu membuka dua koneksi overlap.
2. Klien WebSocket menerima **tepat satu** frame per event (dihitung dengan counter, bukan dicek keberadaannya saja).
3. Ada kasus tambahan: frame dari respons yang sudah digantikan dibuang, dan tidak ada event yang hilang setelah stream dihentikan.
4. Test berjalan lokal (`bun --bun x vitest run ...`) dan terdaftar di CI.

---

## 3. Nice-to-Have

### N1. Pecah `superAgentBridge.ts` di bawah 1000 baris

**Kenapa penting.** `backend/src/superAgentBridge.ts` sekarang **1339 baris**, melanggar batas 1000 baris di `AGENTS.md`. Perubahan relay dan gate menumpuk di satu modul, dan assertion sumber dari `d48f27c` justru bergantung pada bentuk teks fungsi di dalamnya — makin besar file, makin rapuh test.

**File/komponen terkait.**

- `backend/src/superAgentBridge.ts` — probe port + lifecycle proses/proses anak baris 89–558 (`resolveBunEnv`, `spawnSuperAgentProcess`, `ensureSuperAgentServer`, `startSuperAgentEager`); helper HTTP baris 559–697 (`initializeSuperAgentSession`, `sendSuperAgentRequest`, `readCoreSessionForReconnect`); relay SSE + dispatcher WebSocket baris 698–1316; exit hook baris 1318–1339.
- Target pemisahan: modul relay SSE baru, modul lifecycle proses baru, dan dispatcher yang tinggal merutekan pesan.
- Perhatikan: `forceKillPort7888()` (baris 85) permanen nonaktif dan tidak boleh dihidupkan kembali saat memindahkan kode; jaga siklus impor agar `server.ts` tidak memuat dua salinan state.

**Kriteria selesai.**

1. Tidak ada file > 1000 baris di `backend/src`.
2. `bun run build` backend exit 0; suite `sseSubscriptionGate`, `coreReconnectSafety`, `superAgentSessionLifecycle`, `superAgentSseParser` hijau.
3. Assertion sumber dipindahkan ke modul baru (bukan dihapus) sehingga invarian satu-langganan tetap terkunci.
4. Tidak ada perubahan perilaku wire: path, header, dan bentuk pesan WebSocket identik.

### N2. Artefak bukti di `docs/evidence/`

**Kenapa penting.** Bukti visual item E harus bisa dirujuk dari CHANGELOG dan bertahan setelah sesi berjalan. Saat backlog ini ditulis, `docs/evidence/` belum ada dan repo belum punya satu pun referensi ke sana, jadi belum ada konvensi yang mengikat.

**File/komponen terkait.**

- `docs/evidence/2026-11-30-superagent-thinking-dedupe/` — target, belum ada.
- `backend/screenshots/` — ada di working tree sebagai untracked; jangan dijadikan lokasi final.
- `CHANGELOG.md` — tempat merujuk direktori bukti.

**Kriteria selesai.**

1. Satu direktori per tanggal/pekerjaan, berisi `README.md` kecil: preset, versi Core, timestamp, langkah reproduksi.
2. Semua gambar benar-benar di-commit; tidak ada path absolut mesin lokal di dalam dokumen.
3. CHANGELOG menautkan direktori tersebut.

### N3. Dedupe berbasis event id Core, bukan heuristik teks

**Status 2026-11-30:** selesai di 1.3.777 (lihat "Item lanjutan" di atas). Frame WebSocket kini membawa `coreEventId` aditif; console membuang id yang sudah pernah diterima pada koneksi tersebut, dan heuristik teks tinggal fallback untuk frame tanpa id.

**Kenapa penting.** Dedupe yang ada berbasis teks dengan ambang panjang (8 dan 24 karakter, `superAgentStreamDedupe.ts` baris 25 dan 32). Pendekatan ini sudah dikalibrasi agar `ha`+`ha` tetap tampil, tetapi tetap bisa salah untuk paragraf panjang yang sah terulang. Core sebenarnya mengirim id event yang otoritatif: parser menyimpannya (`superAgentSseParser.ts` baris 11, 96, 130) dan bridge memakainya untuk cursor reconnect (`superAgentSessionLifecycle.ts` baris 77 dan 200). Id itu **tidak** sampai ke frontend karena relay hanya mengirim payload mentah (`superAgentBridge.ts` baris 858), sehingga dedupe di klien terpaksa menebak dari teks.

**File/komponen terkait.**

- `backend/src/superAgentBridge.ts` — `ws.send(dataStr)` (baris 858), `recordCoreEventId` (baris 853).
- `backend/src/superAgentSseParser.ts` — field `id` dan `setLastEventId`.
- `frontend/src/components/superAgentStreamDedupe.ts` — `mergeStreamChunk` (baris 41) sebagai target penggantian bertahap.
- `frontend/src/components/SuperAgentConsoleUtils.ts` — titik merge (baris 443, 457).

**Kriteria selesai.**

1. Frame WebSocket menyertakan id event sebagai field tambahan yang kompatibel mundur (payload lama tetap terbaca).
2. Klien membuang frame dengan id yang sudah pernah diterima pada koneksi tersebut; heuristik teks tetap ada sebagai fallback untuk frame tanpa id.
3. Test: frame ber-id sama dua kali → satu blok thought; 12 test `superAgentStreamDedupe` dan 8 test `sseSubscriptionGate` tetap hijau.

---

## Verifikasi path

Semua path yang dirujuk di dokumen ini diperiksa dengan `Test-Path` pada 2026-11-30 (relatif terhadap root repo).

| Path | Ada | Catatan |
|---|---|---|
| `backend/src/sseSubscriptionGate.ts` | ya | 49 baris |
| `backend/tests/sseSubscriptionGate.test.ts` | ya | 8 `it()` |
| `backend/src/superAgentBridge.ts` | ya | 1339 baris |
| `backend/src/superAgentSseParser.ts` | ya | parser SSE + field `id` |
| `backend/src/superAgentSessionLifecycle.ts` | ya | cursor `lastEventId` |
| `backend/tests/coreReconnectSafety.test.ts` | ya | pola test relay/reconnect |
| `backend/tests/superAgentExternalPortUnavailableR4.test.ts` | ya | pola fake server |
| `backend/tests/superAgentSessionLifecycle.test.ts` | ya | — |
| `backend/tests/superAgentSseParser.test.ts` | ya | — |
| `frontend/src/components/superAgentStreamDedupe.ts` | ya | 102 baris |
| `frontend/src/components/__tests__/superAgentStreamDedupe.test.ts` | ya | 12 kasus |
| `frontend/src/components/SuperAgentMessageItem.tsx` | ya | `ThoughtAccordionItem` baris 490 |
| `frontend/src/components/SuperAgentGroupedMessages.tsx` | ya | dedupe baris 28 |
| `frontend/src/components/SuperAgentConsoleUtils.ts` | ya | merge baris 443, 457 |
| `frontend/src/components/SuperAgentConsole.tsx` | ya | `isTurnActiveRef` baris 77 |
| `frontend/src/components/useSuperAgentSessions.ts` | ya | `isTurnActiveRef` baris 332 |
| `.github/workflows/core-owner-routing.yml` | ya | vitest baris 48–49 |
| `CHANGELOG.md` | ya | entri `[1.3.760]`, `[1.3.764]` |
| `docs/evidence/2026-11-30-superagent-thinking-dedupe/` | **tidak** | target item E |
| `docs/backlog.md` | ya | dokumen ini |
