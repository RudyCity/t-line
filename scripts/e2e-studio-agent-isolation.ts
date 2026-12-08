/**
 * Deterministic, model-independent E2E for the Studio agent pipeline.
 *
 * Starts a stub OpenAI-compatible endpoint that returns a scripted Studio tool
 * sequence (inspect -> edit -> desktop focus) for Studio-profile sessions and a
 * plain "OK" for the general agent, then boots an isolated Core (port 7899,
 * private config copy) and drives both sessions at the same time.
 *
 * Verifies:
 *  - the Studio session edits the canonical project and emits a typed desktop focus call;
 *  - the general chat completes concurrently (concurrencyLimit 2);
 *  - the two pipelines are separate: exactly nine studio_* tools for one request,
 *    the full toolset (incl. shell) for the other, overlapping in time.
 *
 * Run from the t-line repo: bun scripts/e2e-studio-agent-isolation.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const SUPERAGENT_DIR = 'D:/backup from pc asus/Documents Development/superagent';
const CORE_PORT = 7899;
const STUB_PORT = 7900;
const STUB_URL = `http://127.0.0.1:${STUB_PORT}/v1`;
const MODEL = 'deepseek/deepseek-v4.1-flash-1017-free';
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const evidenceDir = path.join(process.cwd(), 'docs', 'audits');
const evidenceFile = path.join(evidenceDir, '2026-12-09-studio-agent-isolation-e2e.json');
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'tline-studio-isolation-e2e-'));
const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tline-studio-isolation-core-'));
const launcher = path.join(SUPERAGENT_DIR, '.e2e-core-isolation.ts');
const stubLogPath = path.join(os.tmpdir(), 'tline-studio-isolation-stub.jsonl');

interface StubRequest {
  kind: 'studio' | 'general' | 'probe';
  start: number;
  end: number;
  toolNames: string[];
  tools: number;
  step: number;
}

const requests: StubRequest[] = [];
let projectId = '';
let stubServer: ReturnType<typeof Bun.serve> | null = null;
let core: ReturnType<typeof Bun.spawn> | null = null;
const controllers: AbortController[] = [];

function classify(body: any): 'studio' | 'general' {
  const text = JSON.stringify(body.messages || []);
  if (text.includes('STUDIO-E2E-PROMPT')) return 'studio';
  if (text.includes('GENERAL-E2E-PROMPT')) return 'general';
  const names = (body.tools || []).map((tool: any) => String(tool?.function?.name || ''));
  if (names.length > 0 && names.every((name: string) => name.startsWith('studio_'))) return 'studio';
  return 'general';
}

function assistantStep(body: any): number {
  return (body.messages || []).filter((message: any) => message.role === 'assistant' && Array.isArray(message.tool_calls)).length;
}

function toolCall(name: string, args: Record<string, unknown>) {
  return {
    id: 'call_' + crypto.randomUUID(),
    type: 'function',
    function: { name, arguments: JSON.stringify(args) },
  };
}

function completion(model: string, message: any, finish: 'tool_calls' | 'stop') {
  return {
    id: 'chatcmpl_' + crypto.randomUUID(),
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message, finish_reason: finish }],
    usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
  };
}

stubServer = Bun.serve({
  hostname: '127.0.0.1',
  port: STUB_PORT,
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/models')) {
      return Response.json({ object: 'list', data: [{ id: MODEL, object: 'model' }] });
    }
    if (!url.pathname.endsWith('/chat/completions')) return new Response('not found', { status: 404 });
    const body: any = await request.json();
    const start = Date.now();
    const toolNamesProbe = (body.tools || []).map((tool: any) => String(tool?.function?.name || ''));
    const isProbe = toolNamesProbe.includes('probe_tool');
    const kind: 'studio' | 'general' | 'probe' = isProbe ? 'probe' : classify(body);
    const step = assistantStep(body);
    const toolNames = (body.tools || []).map((tool: any) => String(tool?.function?.name || ''));
    const delay = kind === 'studio' ? 900 : 400;
    await sleep(delay);

    let response: any;
    if (kind === 'probe') {
      // The Core probes a custom provider once to decide native vs prompt-based
      // tool calling. Answer with a real tool call so the Studio pipeline uses
      // native tool schemas and this E2E is deterministic.
      response = completion(body.model || MODEL, {
        role: 'assistant', content: null,
        tool_calls: [toolCall('probe_tool', { input: 'hello' })],
      }, 'tool_calls');
    } else if (kind === 'general') {
      response = completion(body.model || MODEL, { role: 'assistant', content: 'OK' }, 'stop');
    } else if (step === 0) {
      response = completion(body.model || MODEL, {
        role: 'assistant', content: null,
        tool_calls: [toolCall('studio_inspect_project', { projectId })],
      }, 'tool_calls');
    } else if (step === 1) {
      response = completion(body.model || MODEL, {
        role: 'assistant', content: null,
        tool_calls: [toolCall('studio_edit_project', {
          projectId,
          expectedRevision: 1,
          summary: 'Set the title text',
          edits: [{ type: 'set-text', layerId: 'title', text: 'Halo E2E' }],
        })],
      }, 'tool_calls');
    } else if (step === 2) {
      response = completion(body.model || MODEL, {
        role: 'assistant', content: null,
        tool_calls: [toolCall('studio_desktop_focus', { projectId, frame: 0 })],
      }, 'tool_calls');
    } else {
      response = completion(body.model || MODEL, { role: 'assistant', content: 'Selesai. Revision 1 ke 2.' }, 'stop');
    }

    requests.push({ kind, start, end: Date.now(), toolNames, tools: toolNames.length, step });
    fs.appendFileSync(stubLogPath, JSON.stringify(requests[requests.length - 1]) + '\n');
    return Response.json(response);
  },
});

const cleanup = () => {
  try { core?.kill(); } catch {}
  try { stubServer?.stop(true); } catch {}
  try { fs.rmSync(launcher, { force: true }); } catch {}
  try { fs.rmSync(workspace, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(configDir, { recursive: true, force: true }); } catch {}
};

try {
  // ── private Core config: stub provider, concurrency 2, copied credentials ──
  for (const name of ['model-config.json', 'model-presets.json', '.secret-key']) {
    const source = path.join(os.homedir(), '.superagent-r', name);
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(configDir, name));
  }
  const configPath = path.join(configDir, 'model-config.json');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const provider = (config.providers || []).find((item: any) => item.id === 'custom-mx20euh9');
  if (!provider) throw new Error('preset provider custom-mx20euh9 is missing');
  provider.baseUrl = STUB_URL;
  provider.apiKey = 'stub-key';
  config.settings = { ...(config.settings || {}), concurrencyLimit: 2 };
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

  fs.writeFileSync(launcher, [
    'process.env.SUPERAGENT_CONFIG_DIR = process.env.E2E_CONFIG_DIR!;',
    'process.chdir(process.env.E2E_WORKSPACE!);',
    'const { runServer } = await import("./src/server.js");',
    `await runServer(${CORE_PORT}, true, "tline");`,
    'await new Promise(() => {});',
  ].join('\n'));

  core = Bun.spawn(['bun', launcher], {
    cwd: SUPERAGENT_DIR,
    env: {
      ...process.env,
      E2E_CONFIG_DIR: configDir,
      E2E_WORKSPACE: workspace,
    },
    stdout: 'ignore',
    stderr: 'ignore',
  });

  const infoPath = path.join(configDir, `server-info-${CORE_PORT}.json`);
  const readyDeadline = Date.now() + 60_000;
  while (!fs.existsSync(infoPath) && Date.now() < readyDeadline) await sleep(250);
  if (!fs.existsSync(infoPath)) throw new Error('isolated Core did not become ready');
  const token = JSON.parse(fs.readFileSync(infoPath, 'utf8')).authToken as string;

  const base = `http://127.0.0.1:${CORE_PORT}`;
  const headers = {
    Authorization: 'Bearer ' + token,
    'x-workspace-path': workspace,
    'Content-Type': 'application/json',
    'x-client-mode': 'tline',
  };
  const call = async (method: string, route: string, body?: unknown) => {
    const response = await fetch(base + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    try { return { status: response.status, body: JSON.parse(text) }; } catch { return { status: response.status, body: text }; }
  };

  const configCheck = await call('GET', '/api/config');
  if (configCheck.body?.settings?.concurrencyLimit !== 2) throw new Error('concurrencyLimit was not applied');
  if (configCheck.body?.activePresetId?.single !== 'silah') throw new Error('active preset is not silah');

  const created = await call('POST', '/api/motion/projects', { name: 'Isolation E2E' });
  projectId = created.body.id as string;
  const studioSession = 'studio-e2e-' + crypto.randomUUID();
  const generalSession = 'e2e-general-' + crypto.randomUUID();
  const studioInit = await call('POST', '/api/init', { workspace, sessionId: studioSession, agentProfile: 'studio', clientMode: 'tline' });
  const generalInit = await call('POST', '/api/init', { workspace, sessionId: generalSession, clientMode: 'tline' });
  if (studioInit.body?.agentProfile !== 'studio') throw new Error('studio profile was not applied');
  if (generalInit.body?.agentProfile !== null) throw new Error('general session unexpectedly has a profile');

  const events: Record<'studio' | 'general', any[]> = { studio: [], general: [] };
  for (const [key, sessionId] of [['studio', studioSession], ['general', generalSession]] as const) {
    const controller = new AbortController();
    controllers.push(controller);
    void (async () => {
      const response = await fetch(`${base}/api/events?workspace=${encodeURIComponent(workspace)}&sessionId=${encodeURIComponent(sessionId)}`, {
        headers: { Accept: 'text/event-stream', ...headers },
        signal: controller.signal,
      });
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf('\n\n');
        while (boundary !== -1) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const line = frame.split('\n').find(item => item.startsWith('data: '));
          if (line) {
            try { events[key].push({ at: Date.now(), payload: JSON.parse(line.slice(6)) }); } catch {}
          }
          boundary = buffer.indexOf('\n\n');
        }
      }
    })().catch(() => {});
  }
  await sleep(700);

  const studioPrompt = `STUDIO-E2E-PROMPT project ${projectId}. Inspect, set the title to "Halo E2E", then focus it.`;
  const generalPrompt = 'GENERAL-E2E-PROMPT Implement and debug a small backend refactor. Reply with exactly OK and do not call tools.';
  const sentAt = Date.now();
  const [studioChat, generalChat] = await Promise.all([
    call('POST', '/api/chat', { message: studioPrompt, sessionId: studioSession }),
    call('POST', '/api/chat', { message: generalPrompt, sessionId: generalSession }),
  ]);

  const done = (key: 'studio' | 'general') => events[key].some(entry =>
    entry.payload?.type === 'agent_event' && (entry.payload?.event?.type === 'done' || entry.payload?.event?.type === 'goal_done'));
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline && !(done('studio') && done('general'))) await sleep(250);

  const finalProject = await call('GET', `/api/motion/projects/${projectId}`);
  const title = finalProject.body?.composition?.layers?.find((layer: any) => layer.id === 'title');
  const studioToolNames = events.studio
    .filter(entry => entry.payload?.type === 'agent_event' && ['tool_start', 'tool_call', 'tool_use'].includes(entry.payload?.event?.type))
    .map(entry => entry.payload?.event?.toolCall?.name || entry.payload?.event?.toolName || entry.payload?.event?.name);
  const focusArgs = events.studio
    .filter(entry => entry.payload?.type === 'agent_event' && ['tool_start', 'tool_call', 'tool_use'].includes(entry.payload?.event?.type))
    .map(entry => entry.payload?.event?.toolCall)
    .find(call => call?.name === 'studio_desktop_focus')?.args;
  const generalText = events.general
    .filter(entry => entry.payload?.type === 'agent_event' && ['text', 'message'].includes(entry.payload?.event?.type))
    .map(entry => String(entry.payload?.event?.content || entry.payload?.event?.text || '')).join(' ').trim();

  const studioRequests = requests.filter(item => item.kind === 'studio');
  const generalRequests = requests.filter(item => item.kind === 'general');
  const overlap = studioRequests.some(studio =>
    generalRequests.some(general => studio.start < general.end && general.start < studio.end));
  const studioSchemas = studioRequests[0]?.toolNames ?? [];
  const generalSchemas = generalRequests[0]?.toolNames ?? [];

  const evidence = {
    generatedAt: new Date().toISOString(),
    corePort: CORE_PORT,
    concurrencyLimit: configCheck.body.settings.concurrencyLimit,
    activePreset: configCheck.body.activePresetId.single,
    studioInit: { status: studioInit.status, agentProfile: studioInit.body.agentProfile },
    generalInit: { status: generalInit.status, agentProfile: generalInit.body.agentProfile },
    studioChatStatus: studioChat.status,
    generalChatStatus: generalChat.status,
    studioToolCalls: studioToolNames,
    desktopFocusArgs: focusArgs ? (typeof focusArgs === 'string' ? JSON.parse(focusArgs) : focusArgs) : null,
    finalRevision: finalProject.body?.revision,
    finalTitle: title?.text,
    generalReply: generalText,
    studioDone: done('studio'),
    generalDone: done('general'),
    concurrentModelRequests: overlap,
    studioToolset: { count: studioSchemas.length, names: studioSchemas },
    generalToolset: {
      count: generalSchemas.length,
      names: generalSchemas,
      hasShell: generalSchemas.includes('run_command'),
      hasStudioEdit: generalSchemas.includes('studio_edit_project'),
    },
    requestTimeline: requests.map(item => ({ kind: item.kind, step: item.step, start: item.start - sentAt, end: item.end - sentAt, tools: item.tools })),
    elapsedMs: Date.now() - sentAt,
  };
  fs.mkdirSync(evidenceDir, { recursive: true });
  fs.writeFileSync(evidenceFile, JSON.stringify(evidence, null, 2));

  const checks: Array<[string, boolean]> = [
    ['studio profile applied', evidence.studioInit.agentProfile === 'studio'],
    ['general session has no profile', evidence.generalInit.agentProfile === null],
    ['studio turn completed', evidence.studioDone],
    ['general turn completed', evidence.generalDone],
    ['project revision advanced to 2', evidence.finalRevision === 2],
    ['title text updated', evidence.finalTitle === 'Halo E2E'],
    ['studio tool sequence inspect/edit/focus', JSON.stringify(studioToolNames) === JSON.stringify(['studio_inspect_project', 'studio_edit_project', 'studio_desktop_focus'])],
    ['desktop focus targets the project at frame 0', evidence.desktopFocusArgs?.projectId === projectId && evidence.desktopFocusArgs?.frame === 0],
    ['general chat answered OK', evidence.generalReply === 'OK'],
    ['studio toolset is exactly nine studio tools', studioSchemas.length === 9 && studioSchemas.every(name => name.startsWith('studio_'))],
    ['studio schema never includes the shell tool', studioSchemas.every(name => name !== 'run_command')],
    ['general request uses a different toolset', generalSchemas.length !== studioSchemas.length || generalSchemas.some(name => !name.startsWith('studio_'))],
    ['general request receives no Studio tool schema', generalSchemas.every(name => !name.startsWith('studio_'))],
    ['both model requests overlapped in time', overlap],
  ];
  const failed = checks.filter(([, ok]) => !ok).map(([name]) => name);
  console.log(JSON.stringify({ evidenceFile, checks: Object.fromEntries(checks), failed }, null, 2));
  if (failed.length > 0) process.exitCode = 1;
} finally {
  for (const controller of controllers) controller.abort();
  cleanup();
}
