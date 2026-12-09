import { resolveSuperAgentCorePort } from './superAgentCorePort';
import http from 'http';
import path from 'path';
import WebSocket from 'ws';
import { getInputHistory, saveInputHistory } from './sessionManager';
import { loadMergedPresets } from './presetUtils';
import { getSuperAgentServiceHeaders } from './superAgentAuth';
import { resolveSuperAgentAgentMode } from './superAgentAgentMode';
import { classifyCoreReconnect, isExplicitResumeRequest } from './coreReconnectSafety';
import { shouldNoticeInitFailure } from './superAgentInitRetryPolicy';
import { CoreSseRelay } from './superAgentSseRelay';
import {
  SessionLifecycleManager,
  buildCoreSsePath
} from './superAgentSessionLifecycle';
import {
  validateAndSanitizeMultimodalInput,
} from './superAgentMultimodal';
import { logSuperAgentEvent, logToSuperAgentFile } from './superAgentLog';
import {
  initializeSuperAgentSession,
  readCoreSessionForReconnect,
  sendSuperAgentRequest,
} from './superAgentCoreHttp';
import { withCoreEventId } from './superAgentCoreEventFrame';
import { resolveBrowserTimeZoneQuery } from './superAgentBrowserTimeZone';
import {
  ensureSuperAgentServer,
  startSuperAgentEager,
  stopSuperAgentWatchdog,
  setSuperAgentCoreStatusListener,
} from './superAgentProcessLifecycle';
import { reportCoreInitState } from './superAgentCoreStatusService';
import { resolveRuntimeTarget } from './superAgentRuntimeTarget';
import { INIT_FAILURE_NOTICE_THRESHOLD } from './superAgentInitRetryPolicy';
import {
  resolveStudioAgentProfile,
  validateStudioAgentProfileQuery,
} from './studioAgentSession';

// The Core process lifecycle (spawn, readiness, exit cleanup) lives in its own
// module; re-exported here because existing consumers import it from the bridge.
export { startSuperAgentEager, stopSuperAgentWatchdog };

// Open assistant transports, so an automatic Core restart can be announced in
// the console instead of looking like an unexplained stream drop.
const connectedAgentSockets = new Set<WebSocket>();
setSuperAgentCoreStatusListener((text: string) => {
  const frame = JSON.stringify({ type: 'status', text });
  for (const socket of connectedAgentSockets) {
    if (socket.readyState !== WebSocket.OPEN) continue;
    try {
      socket.send(frame);
    } catch {
      // A socket closing mid-broadcast must not block the remaining consoles.
    }
  }
});

// Kept exported from this module: existing consumers import these from
// './superAgentBridge' and must keep working after the split.
export { logToSuperAgentFile, sendSuperAgentRequest };

/** Delegates to SuperAgent server-based input history in sessionManager */
export async function getCliPromptHistory(workspace?: string): Promise<string[]> {
  return getInputHistory(workspace || process.cwd());
}

/** Delegates to SuperAgent server-based input history in sessionManager */
export async function saveCliPromptHistory(prompt: string, workspace?: string): Promise<void> {
  await saveInputHistory(workspace || process.cwd(), prompt);
}




/** Legacy force-kill is permanently disabled. No PID is trusted by its port. */
export function forceKillPort7888(): never {
  throw new Error('Unsafe port-owner termination is disabled. Use a verified Core supervisor drain or explicit maintenance.');
}

export function handleSuperAgentConnection(ws: WebSocket, req: http.IncomingMessage) {
  connectedAgentSockets.add(ws);

  const parsedUrl = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
  const workspacePath = parsedUrl.searchParams.get('workspace') || process.cwd();
  // Legacy UI state may still send agentMode=multi; Core only runs single-agent.
  const agentMode = resolveSuperAgentAgentMode(parsedUrl.searchParams.get('agentMode'));
  const customArgs = parsedUrl.searchParams.get('customArgs') || '';
  const initialSessionId = parsedUrl.searchParams.get('sessionId') || undefined;
  const agentProfile = resolveStudioAgentProfile(parsedUrl.searchParams.get('agentProfile'));
  // Renderer zone for Core's per-step time context. Optional and validated:
  // the bridge forwards a plausible IANA id and otherwise sends nothing, so it
  // never guesses the user's zone.
  const browserTimeZone = resolveBrowserTimeZoneQuery(parsedUrl.searchParams.get('browserTimeZone'));
  const profileError = validateStudioAgentProfileQuery(agentProfile, initialSessionId);
  if (profileError) {
    // Refuse before any Core call: a Studio socket must never touch a normal chat.
    try {
      ws.send(JSON.stringify({ type: 'status', text: profileError }));
      ws.close(1008, profileError);
    } catch { /* socket already gone */ }
    connectedAgentSockets.delete(ws);
    return;
  }
  console.log(`[WS-Agent] SuperAgent Client connected session=${initialSessionId || 'default'}${agentProfile ? ` profile=${agentProfile}` : ''}`);

  const lifecycleManager = new SessionLifecycleManager(
    initialSessionId || 'default',
    workspacePath,
    (msg: string) => {
      if (!isClosed && ws.readyState === WebSocket.OPEN) {
        ws.send(msg);
      }
    }
  );

  let isClosed = false;
  let sseReconnectAttempts = 0;
  let sseReconnectTimeout: NodeJS.Timeout | null = null;
  let consecutiveInitFailures = 0;

  function scheduleSseRetry() {
    if (isClosed || ws.readyState !== WebSocket.OPEN) return;
    // A long outage must not permanently disable the read-only SSE channel.
    // Exponential backoff is capped to prevent request storms.
    sseReconnectAttempts = Math.min(sseReconnectAttempts + 1, 32);
    const delay = Math.min(30000, 500 * (2 ** Math.min(sseReconnectAttempts - 1, 6)));
    if (sseReconnectTimeout) clearTimeout(sseReconnectTimeout);
    sseReconnectTimeout = setTimeout(connectToSuperAgentSSE, delay);
  }

  // The relay owns the single Core subscription; this handler owns the backoff,
  // the lifecycle bookkeeping and the user-facing reconnect notices.
  const sseRelay = new CoreSseRelay({
    port: resolveSuperAgentCorePort(),
    buildPath: () => buildCoreSsePath(workspacePath, initialSessionId),
    headers: () => ({
      'Accept': 'text/event-stream',
      'x-workspace-path': workspacePath,
      ...getSuperAgentServiceHeaders(),
    }),
    onPayload: (payload, coreEventId) => {
      if (isClosed || ws.readyState !== WebSocket.OPEN) return;
      // The Core id is an additive field: a client that does not read it still
      // parses the original frame verbatim, while the console can drop a replay
      // by id instead of guessing from the text.
      ws.send(withCoreEventId(payload, coreEventId));
    },
    onEventId: (id) => lifecycleManager.recordCoreEventId(id),
    onConnected: () => {
      // Only a verified HTTP 200 stream resets the bounded SSE retry budget.
      sseReconnectAttempts = 0;
      if (!isClosed && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'status',
          text: `Connected to SuperAgent server (${path.basename(workspacePath)})`,
        }));
      }
      lifecycleManager.markSseSubscribed(200);
    },
    onResponseRejected: ({ statusCode, body }) => {
      let upstreamCode: string | undefined;
      try {
        const parsed = JSON.parse(body);
        if (typeof parsed.code === 'string') upstreamCode = parsed.code;
      } catch { /* non-JSON rejection body */ }
      const initializing = (statusCode === 400 || statusCode === 404) &&
        (/session not initialized/i.test(body) || /session does not exist/i.test(body));
      if (initialSessionId && !isClosed && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(classifyCoreReconnect({
          sessionId: initialSessionId,
          statusCode: initializing ? 503 : statusCode,
          upstreamCode: initializing ? 'CORE_SUPERVISOR_UNAVAILABLE' : upstreamCode,
        })));
      }
      // Initial SSE may race with the one eager init performed for a new
      // session. Retrying GET is safe; sending the prompt again is not.
      return (statusCode === 503 || statusCode === 404 || initializing) &&
        upstreamCode !== 'SESSION_WORKER_DEAD' &&
        upstreamCode !== 'SESSION_OWNER_UNAVAILABLE';
    },
    onEnded: () => {
      lifecycleManager.markSseConnecting();
      console.log('[WS-Agent] SuperAgent SSE connection ended by server.');
      if (!isClosed && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'status', text: 'SSE connection ended. Reconnecting...' }));
        scheduleSseRetry();
      }
    },
    onError: () => {
      lifecycleManager.markSseConnecting();
      // A failed GET/SSE is safe to retry with a bounded budget; never
      // auto-launch a potentially foreign Core listener during reconnection.
      if (initialSessionId && !isClosed && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(classifyCoreReconnect({
          sessionId: initialSessionId,
          statusCode: 503,
          upstreamCode: 'CORE_SUPERVISOR_UNAVAILABLE',
        })));
      }
      scheduleSseRetry();
    },
    onStalled: () => {
      scheduleSseRetry();
    },
    scheduleRetry: () => scheduleSseRetry(),
    logResponse: process.env.LOG_STREAM_RESPONSE === 'true',
  });

  function connectToSuperAgentSSE() {
    if (isClosed || ws.readyState !== WebSocket.OPEN) return;
    if (sseReconnectTimeout) {
      clearTimeout(sseReconnectTimeout);
      sseReconnectTimeout = null;
    }
    lifecycleManager.markSseConnecting();
    sseRelay.connect();
  }

  lifecycleManager.markWsConnected();
  lifecycleManager.markInitInProgress();

  async function performSessionInitAndSubscribe() {
    try {
      const initRes = await initializeSuperAgentSession(workspacePath, agentMode, initialSessionId, undefined, agentProfile, browserTimeZone);
      if (initRes.success) {
        consecutiveInitFailures = 0;
        reportCoreInitState('ready', 0);
        lifecycleManager.markInitAck(initRes);
        connectToSuperAgentSSE();
      } else {
        console.warn('[WS-Agent] Initial session init not successful:', initRes.error || initRes.statusCode);
        if (initRes.statusCode === 503 || initRes.statusCode === 400 || initRes.statusCode === 404) {
          noteInitFailure(initRes.error || `Core returned HTTP ${initRes.statusCode ?? 'unknown'}`);
          scheduleInitRetry();
        } else {
          reportCoreInitState('failed', Math.max(1, consecutiveInitFailures));
          // A binding conflict is permanent for this workspace/session pair:
          // name the owning workspace so the console can recover by starting a
          // new chat instead of promising a retry that cannot succeed.
          lifecycleManager.markError(
            initRes.error || 'Session initialization rejected by Core',
            initRes.statusCode,
            { code: initRes.code, boundWorkspace: initRes.boundWorkspace }
          );
          if (initialSessionId && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(classifyCoreReconnect({
              sessionId: initialSessionId,
              statusCode: initRes.statusCode,
              upstreamCode: initRes.code,
              boundWorkspace: initRes.boundWorkspace,
            })));
          }
        }
      }
    } catch (err: any) {
      const reason = err?.message || String(err);
      console.warn('[WS-Agent] Session init exception:', reason);
      noteInitFailure(`Session init exception: ${reason}`);
      scheduleInitRetry();
    }
  }

  function noteInitFailure(reason: string) {
    consecutiveInitFailures += 1;
    reportCoreInitState(
      consecutiveInitFailures >= INIT_FAILURE_NOTICE_THRESHOLD ? 'failed' : 'retrying',
      consecutiveInitFailures
    );
    // Silent retries are correct for a cold Core, not for a permanent failure:
    // the client used to wait forever with no error and no way to retry.
    if (shouldNoticeInitFailure(consecutiveInitFailures)) {
      lifecycleManager.markError(
        `${reason} (${consecutiveInitFailures} consecutive attempts)`,
        503
      );
    }
  }

  function scheduleInitRetry() {
    if (isClosed || ws.readyState !== WebSocket.OPEN) return;
    sseReconnectAttempts = Math.min(sseReconnectAttempts + 1, 32);
    const delay = Math.min(30000, 500 * (2 ** Math.min(sseReconnectAttempts - 1, 6)));
    setTimeout(performSessionInitAndSubscribe, delay);
  }

  void performSessionInitAndSubscribe();

  ws.on('message', async (message: string) => {
    try {
      const parsed = JSON.parse(message);
      const actionType = parsed.type;
      // Every interactive operation must originate from a valid session-bound
      // transport, including approvals and aborts (not just chat prompts).
      if (!initialSessionId || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(initialSessionId)) {
        ws.send(JSON.stringify({ type: 'chat_response', success: false,
          result: { error: 'Open a valid assistant session before using this channel.' } }));
        return;
      }

      if (actionType === 'core_start') {
        // Explicit operator action, never an automatic one: it only reaches
        // the supervised start path when the selected runtime owns the Core.
        let autoStartAllowed = false;
        try {
          autoStartAllowed = resolveRuntimeTarget().autoStartCoreAllowed;
        } catch {
          ws.send(JSON.stringify({
            type: 'status',
            text: 'The SuperAgent runtime target is invalid; refusing to start a Core.',
          }));
          return;
        }
        if (!autoStartAllowed) {
          ws.send(JSON.stringify({
            type: 'status',
            text: 'This runtime profile expects an externally supervised Core. Start it outside T-Line.',
          }));
          return;
        }
        ws.send(JSON.stringify({ type: 'status', text: 'Starting the SuperAgent Core...' }));
        ensureSuperAgentServer(workspacePath, agentMode, customArgs, ws, () => {
          void performSessionInitAndSubscribe();
        });
        return;
      }

      if (actionType === 'core_health_probe') {
        const health = await readCoreSessionForReconnect(initialSessionId, workspacePath);
        if (health.statusCode === 200 && !sseRelay.isConnected()) {
          sseReconnectAttempts = 0; // manual/read-only retry is a fresh probe budget
          connectToSuperAgentSSE();
        }
        ws.send(JSON.stringify(classifyCoreReconnect({
          sessionId: initialSessionId, statusCode: health.statusCode,
          upstreamCode: health.code,
        })));
        return;
      }
      if (actionType === 'resume_session') {
        if (!isExplicitResumeRequest({
          channelSessionId: initialSessionId, requestedSessionId: parsed.sessionId,
          approval: parsed.approved,
        })) {
          ws.send(JSON.stringify(classifyCoreReconnect({
            sessionId: initialSessionId, statusCode: 409,
          })));
          return;
        }
        const result = await sendSuperAgentRequest('/api/init', {
          workspace: workspacePath, mode: resolveSuperAgentAgentMode(agentMode),
          clientMode: 'tline', sessionId: initialSessionId, resume: initialSessionId,
          ...(agentProfile ? { agentProfile } : {}),
          ...(browserTimeZone ? { browserTimeZone } : {}),
        }, workspacePath);
        if (result?.success === true && result.sessionId === initialSessionId) {
          ws.send(JSON.stringify(classifyCoreReconnect({
            sessionId: initialSessionId, statusCode: 200,
          })));
          connectToSuperAgentSSE(); // GET only; never reissue a chat/tool request.
        } else {
          const notice = classifyCoreReconnect({
            sessionId: initialSessionId, statusCode: result?.statusCode || 409,
            upstreamCode: result?.code, boundWorkspace: result?.boundWorkspace,
          });
          // The explicit resume was denied by Core; do not retry it.
          ws.send(JSON.stringify(notice));
        }
        return;
      }
      if (actionType === 'acp_switch_model') {
        const { dispatchAcpSwitchModel } = await import('./superAgentAcpBridgeAdapter');
        await dispatchAcpSwitchModel(ws, parsed.engine || 'antigravity', parsed.modelId);
        return;
      }
      if (actionType === 'prompt') {
        // The transport is a session-bound channel, not a general-purpose
        // agent execution proxy. Deny stale-tab and cross-session sends.
        const { isBoundAssistantSession, validAssistantTurnId } = await import('./tlineAssistantSession');
        if (!isBoundAssistantSession(initialSessionId, parsed.sessionId)) {
          ws.send(JSON.stringify({ type: 'chat_response', success: false,
            sessionId: initialSessionId,
            result: { error: 'Session changed. Reconnect the assistant before sending.' } }));
          return;
        }

        // Gate prompt send: Must be READY
        if (!lifecycleManager.canSendPrompt()) {
          ws.send(JSON.stringify({ type: 'chat_response', success: false,
            sessionId: initialSessionId,
            result: { error: 'Assistant session is not ready yet. Please wait for initialization and stream subscription.' } }));
          return;
        }

        if (parsed.clientMessageId !== undefined && !validAssistantTurnId(parsed.clientMessageId)) {
          ws.send(JSON.stringify({ type: 'chat_response', success: false,
            sessionId: initialSessionId,
            result: { error: 'Invalid message identity.' } }));
          return;
        }

        const turnId = parsed.clientMessageId || '';
        if (turnId && !lifecycleManager.recordWriteAttempt(turnId)) {
          ws.send(JSON.stringify({ type: 'chat_response', success: false,
            sessionId: initialSessionId,
            result: { error: 'Duplicate write attempt. Prompt write already accepted or in-flight.' } }));
          return;
        }

        // ====================================================================
        // ENVIRONMENT 1: UNIVERSAL ACP (Antigravity, Codex, or Custom ACP Server)
        // Completely decoupled from Superagent presets, agent tiers & Superagent Core server
        // ====================================================================
        const targetEngine = parsed.engine || 'superagent';
        if (targetEngine !== 'superagent') {
          const promptText = parsed.text || '';
          console.log(`[ACP-Gateway] Prompt dispatched to ${targetEngine} (${workspacePath}, ${promptText.length} chars)`);
          await saveCliPromptHistory(promptText, workspacePath);

          try {
            const { dispatchAcpPrompt } = await import('./superAgentAcpBridgeAdapter');
            await dispatchAcpPrompt({
              ws,
              workspacePath,
              sessionId: initialSessionId || parsed.sessionId || 'default',
              engineId: targetEngine,
              modelId: parsed.model || parsed.modelId,
              modeId: parsed.mode || parsed.modeId,
              prompt: promptText,
              history: Array.isArray(parsed.history) ? parsed.history : undefined,
              clientMessageId: parsed.clientMessageId,
            });
            return;
          } catch (acpErr: any) {
            console.error('[ACP-Gateway] ACP dispatch error:', acpErr);
            ws.send(JSON.stringify({
              type: 'chat_response',
              sessionId: initialSessionId,
              success: false,
              result: { error: `ACP engine '${targetEngine}' error: ${acpErr?.message || String(acpErr)}` },
            }));
            return;
          }
        }

        // ====================================================================
        // ENVIRONMENT 2: SUPERAGENT (Standard multi-tier coder & local presets)
        // ====================================================================
        // Validate active preset is configured before sending prompt
        let activeModelName: string | undefined;
        try {
          const configSnapshot = await loadMergedPresets();
          const modeKey = resolveSuperAgentAgentMode(agentMode);
          const activePresetId = configSnapshot.activePresetId?.[modeKey];
          const activePresetsList = configSnapshot.presets?.[modeKey] || [];
          const activePreset = activePresetsList.find((p: any) =>
            p.id?.toLowerCase() === activePresetId?.toLowerCase() ||
            p.name?.toLowerCase() === activePresetId?.toLowerCase()
          );
          if (!activePresetId || !activePreset) {
            const errMsg = `No active model preset selected for ${agentMode} mode. Please select an active preset.`;
            ws.send(JSON.stringify({ type: 'chat_response', success: false, result: { error: errMsg } }));
            logSuperAgentEvent('chat_response_error', { error: errMsg });
            return;
          }
          activeModelName = activePreset.model || activePreset.modelName;
        } catch (presetCheckErr: any) {
          console.warn('[WS-Agent] Active preset check warning:', presetCheckErr?.message);
        }

        // Multimodal validation
        const validation = validateAndSanitizeMultimodalInput(parsed.text || '', parsed.parts, activeModelName);
        if (!validation.valid) {
          ws.send(JSON.stringify({ type: 'chat_response', success: false,
            sessionId: initialSessionId,
            result: { error: validation.error } }));
          return;
        }

        const cleanHistoryText = validation.cleanHistoryText || parsed.text || '';
        console.log(`[WS-Agent] Prompt received (${workspacePath}, ${cleanHistoryText.length} chars)`);
        logToSuperAgentFile(`[WS-Agent] Prompt received (${workspacePath}, ${cleanHistoryText.length} chars)`);
        logSuperAgentEvent('prompt', { length: cleanHistoryText.length, workspace: workspacePath });
        await saveCliPromptHistory(cleanHistoryText, workspacePath);

        // Ensure SuperAgent server process is running
        await new Promise<void>((resolve) => {
          ensureSuperAgentServer(workspacePath, agentMode, customArgs, ws, resolve);
        });

        try {
          const messageContent = validation.sanitizedParts && validation.sanitizedParts.length > 0
            ? validation.sanitizedParts
            : cleanHistoryText;
          const chatPayload: any = { message: messageContent, sessionId: initialSessionId };
          if (parsed.clientMessageId) chatPayload.clientMessageId = parsed.clientMessageId;
          if (parsed.engine) chatPayload.engine = parsed.engine;
          // Forward the renderer's IANA zone only when it is a non-empty string.
          // Core re-validates it and falls back to the host zone, so this
          // transport never guesses a time zone on the user's behalf.
          if (typeof parsed.browserTimeZone === 'string' && parsed.browserTimeZone.trim()) {
            chatPayload.browserTimeZone = parsed.browserTimeZone.trim();
          }
          // A transport failure after a POST is an unknown outcome. Never
          // call /api/chat again, regardless of whether the connection refused,
          // timed out, or closed after Core accepted the request.
          let response: any;
          try {
            response = await sendSuperAgentRequest('/api/chat', chatPayload, workspacePath);
          } catch (_err: any) {
            const notice = classifyCoreReconnect({
              sessionId: initialSessionId, uncertainWrite: true,
            });
            ws.send(JSON.stringify(notice));
            ws.send(JSON.stringify({ type: 'chat_response', sessionId: initialSessionId,
              success: false, result: { error: notice.message } }));
            return;
          }

          // A definite session-not-initialized response still needs a user
          // decision; never silently reinitialize and resend the same prompt.
          if (response?.error === 'Session not initialized') {
            const notice = classifyCoreReconnect({
              sessionId: initialSessionId, statusCode: 409,
            });
            ws.send(JSON.stringify(notice));
            ws.send(JSON.stringify({ type: 'chat_response', sessionId: initialSessionId,
              success: false, result: { error: notice.message } }));
            return;
          }
          if (response?.error && (response.statusCode === 503 ||
              response.code === 'SESSION_WORKER_DEAD' ||
              response.code === 'SESSION_OWNER_UNAVAILABLE')) {
            ws.send(JSON.stringify(classifyCoreReconnect({
              sessionId: initialSessionId, statusCode: response.statusCode,
              upstreamCode: response.code,
            })));
          }

          // Determine if response indicates an error
          const hasError = response && (response.error || response.raw);
          const errorMsg = response?.error || (response?.raw ? `Unexpected response from server: ${String(response.raw).slice(0, 200)}` : null);

          if (hasError) {
            ws.send(JSON.stringify({ type: 'chat_response', sessionId: initialSessionId, success: false, result: { error: errorMsg } }));
            logSuperAgentEvent('chat_response_error', { error: errorMsg });
          } else {
            ws.send(JSON.stringify({ type: 'chat_response', sessionId: initialSessionId, success: true, result: response }));
            logSuperAgentEvent('chat_response', response);
          }
        } catch (err: any) {
          const errMsg = `Failed to send prompt: ${err.message}`;
          ws.send(JSON.stringify({ type: 'chat_response', sessionId: initialSessionId, success: false, result: { error: errMsg } }));
          logSuperAgentEvent('system_error', { message: 'Failed to send prompt to SuperAgent', error: err.message });
        }
      } else if (actionType === 'approve_permission') {
        const { permissionId, approval, reason } = parsed;
        const normalizedApproval = approval === 'always' ? true : approval;
        if (typeof permissionId !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(permissionId) ||
            (normalizedApproval !== true && normalizedApproval !== false && normalizedApproval !== 'session')) {
          ws.send(JSON.stringify({ type: 'permission_decision_ack', sessionId: initialSessionId,
            permissionId: typeof permissionId === 'string' ? permissionId : '',
            accepted: false, code: 'INVALID_DECISION' }));
          return;
        }
        logSuperAgentEvent('permission_response', { action: 'decision_sent', approved: normalizedApproval !== false });

        // Check if this permission is an in-flight ACP reverse permission request
        try {
          const { resolvePendingAcpPermission } = await import('./superAgentAcpBridgeAdapter');
          if (resolvePendingAcpPermission(permissionId, normalizedApproval, reason)) {
            console.log(`[ACP-Gateway] Resolved in-flight ACP permission '${permissionId}' (decision: ${normalizedApproval})`);
            if (!isClosed && ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({
                type: 'permission_decision_ack',
                sessionId: initialSessionId,
                permissionId,
                accepted: true,
                code: 'ACCEPTED',
              }));
            }
            return;
          }
        } catch (acpPermErr) {
          console.warn('[ACP-Gateway] Error resolving ACP permission:', acpPermErr);
        }

        try {
          const decision = await sendSuperAgentRequest('/api/approve',
            { permissionId, approval: normalizedApproval, sessionId: initialSessionId }, workspacePath, 10000);
          if (!isClosed && ws.readyState === WebSocket.OPEN)
            ws.send(JSON.stringify({ type: 'permission_decision_ack', sessionId: initialSessionId,
              permissionId, accepted: decision?.success === true,
              code: decision?.success === true ? 'ACCEPTED' :
                decision?.statusCode === 404 ? 'NOT_FOUND' :
                decision?.statusCode === 409 ? 'ALREADY_DECIDED' : 'CORE_REJECTED' }));
        } catch {
          // Unknown outcome: never send the same approval again automatically.
          if (!isClosed && ws.readyState === WebSocket.OPEN)
            ws.send(JSON.stringify({ type: 'permission_decision_ack', sessionId: initialSessionId,
              permissionId, accepted: false, code: 'OUTCOME_UNKNOWN' }));
        }
      } else if (actionType === 'answer_question') {
        const { questionId, answer } = parsed;
        logSuperAgentEvent('question_response', { questionId, answer });
        await sendSuperAgentRequest('/api/answer', { questionId, answer, sessionId: initialSessionId }, workspacePath);
      } else if (actionType === 'approve_plan') {
        const { action, planId, feedback } = parsed;
        logSuperAgentEvent('plan_response', { action });
        await sendSuperAgentRequest('/api/plan/respond', {
          planId: typeof planId === 'string' ? planId : undefined,
          decision: action === 'approve' ? 'approve' : 'reject',
          feedback: typeof feedback === 'string' ? feedback : undefined,
          sessionId: initialSessionId,
        }, workspacePath);
      } else if (actionType === 'abort') {
        logSuperAgentEvent('abort_request', { workspace: workspacePath });
        try {
          await sendSuperAgentRequest('/api/abort', { sessionId: initialSessionId }, workspacePath, 2000);
        } catch (err: any) {
          console.log('[WS-Agent] /api/abort request failed or timed out:', err.message);
        }

        ws.send(JSON.stringify({ type: 'status', text: 'Agent execution aborted by user.' }));
      }
    } catch (e) {
      console.error('[WS-Agent] Error parsing client message:', e);
    }
  });

  ws.on('close', (code: number, reason: Buffer) => {
    // The close code is the only evidence that separates a client effect re-run
    // (1000/1005) from a transport loss (1006); without it every disconnect
    // looked identical and the reconnect source could not be traced.
    const reasonText = reason && reason.length > 0 ? ` reason=${String(reason).slice(0, 80)}` : '';
    console.log(`[WS-Agent] Client disconnected code=${code} session=${initialSessionId || 'default'}${reasonText}`);
    connectedAgentSockets.delete(ws);
    isClosed = true;
    // Destroys every outstanding SSE request, including abandoned attempts.
    sseRelay.dispose();
    if (sseReconnectTimeout) {
      clearTimeout(sseReconnectTimeout);
      sseReconnectTimeout = null;
    }
  });
}
