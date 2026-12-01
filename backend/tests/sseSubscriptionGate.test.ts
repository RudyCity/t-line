import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SSE_CONNECT_STALL_MS,
  canStartSseSubscription,
  isCurrentSseRequest,
  resolveSseSubscriptionState,
} from '../src/sseSubscriptionGate';

const SNAPSHOT_IDLE = { connected: false, connecting: false, connectingSince: 0 };
const START = 1_000_000;

describe('SSE single-subscription policy', () => {
  it('reports idle, connecting, connected and stalled states', () => {
    expect(resolveSseSubscriptionState(SNAPSHOT_IDLE, START)).toBe('idle');
    expect(
      resolveSseSubscriptionState({ connected: false, connecting: true, connectingSince: START }, START + 10)
    ).toBe('connecting');
    expect(
      resolveSseSubscriptionState({ connected: true, connecting: false, connectingSince: 0 }, START)
    ).toBe('connected');
    expect(
      resolveSseSubscriptionState(
        { connected: false, connecting: true, connectingSince: START },
        START + SSE_CONNECT_STALL_MS
      )
    ).toBe('stalled');
  });

  it('allows a new subscription only from idle or stalled', () => {
    expect(canStartSseSubscription('idle')).toBe(true);
    expect(canStartSseSubscription('stalled')).toBe(true);
    expect(canStartSseSubscription('connecting')).toBe(false);
    expect(canStartSseSubscription('connected')).toBe(false);
  });

  it('refuses the duplicate connect that session-init retry, health probe and resume can trigger', () => {
    // Simulates connectToSuperAgentSSE being called three times in the same tick:
    // eager init retry, core_health_probe and resume_session all race each other.
    let snapshot = { ...SNAPSHOT_IDLE };
    const now = START;
    const attempts: boolean[] = [];

    for (let call = 0; call < 3; call += 1) {
      attempts.push(canStartSseSubscription(resolveSseSubscriptionState(snapshot, now)));
      // The first accepted call flips the relay into "connecting".
      if (attempts[attempts.length - 1]) {
        snapshot = { connected: false, connecting: true, connectingSince: now };
      }
    }

    expect(attempts).toEqual([true, false, false]);
  });

  it('reconnects only after the live stream ends', () => {
    const connected = { connected: true, connecting: false, connectingSince: 0 };
    expect(canStartSseSubscription(resolveSseSubscriptionState(connected, START))).toBe(false);

    const closed = { connected: false, connecting: false, connectingSince: 0 };
    expect(canStartSseSubscription(resolveSseSubscriptionState(closed, START))).toBe(true);
  });

  it('lets a stalled attempt be retried after the budget', () => {
    const connectingAt = { connected: false, connecting: true, connectingSince: START };
    expect(canStartSseSubscription(resolveSseSubscriptionState(connectingAt, START + 1_000))).toBe(false);
    expect(
      canStartSseSubscription(resolveSseSubscriptionState(connectingAt, START + SSE_CONNECT_STALL_MS + 1))
    ).toBe(true);
  });

  it('drops frames from a superseded response', () => {
    const active = { id: 'stream-b' };
    const superseded = { id: 'stream-a' };
    expect(isCurrentSseRequest<{ id: string }>(null, null)).toBe(false);
    expect(isCurrentSseRequest<{ id: string }>(null, active)).toBe(false);
    expect(isCurrentSseRequest(active, superseded)).toBe(false);
    expect(isCurrentSseRequest(active, active)).toBe(true);
  });
});

describe('SSE relay modules enforce the policy', () => {
  const testsDir = path.dirname(fileURLToPath(import.meta.url));
  const bridgeSource = fs.readFileSync(path.resolve(testsDir, '../src/superAgentBridge.ts'), 'utf8');
  const relaySource = fs.readFileSync(path.resolve(testsDir, '../src/superAgentSseRelay.ts'), 'utf8');

  it('gates every connect attempt inside the relay', () => {
    expect(relaySource).toContain('resolveSseSubscriptionState(');
    expect(relaySource).toContain('canStartSseSubscription(');
    // Exactly one HTTP request is created per accepted attempt.
    expect((relaySource.match(/http\.request\(/g) || []).length).toBe(1);
  });

  it('drops frames from a superseded response before delivering them', () => {
    const parserBlock = relaySource.split('new SseStreamParser(')[1]
      ?.split('this.options.onPayload(')[0] || '';
    expect(parserBlock).toContain('isCurrentSseRequest(');
  });

  it('forwards the authoritative Core frame id instead of dropping it at the bridge', () => {
    // The relay pairs every payload with the SSE id, and the bridge keeps that
    // id as an additive JSON field so client-side dedupe needs no text guessing.
    expect(relaySource).toContain('this.options.onPayload(dataStr, msg.id);');
    expect(bridgeSource).toContain('onPayload: (payload, coreEventId) =>');
    expect(bridgeSource).toContain('withCoreEventId(payload, coreEventId)');
  });

  it('settles a dropped stream once and leaves gap recovery to Core', () => {
    // A reset mid-stream used to latch the relay as connected: no onEnded, no
    // onError, no retry. Every termination path must release the attempt, and
    // only the first report may win so one reset cannot schedule two retries.
    expect(relaySource).toContain("res.on('aborted'");
    expect(relaySource).toContain("res.on('error'");
    expect(relaySource).toContain('takeAttemptTermination()');

    // The relay no longer re-delivers frames it already handed to the client;
    // Core replays from the caller's `lastEventId` cursor instead.
    expect(relaySource).not.toContain('replayBufferedFrames');
    expect(relaySource).not.toContain('bufferLimit');
  });

  it('bridge owns exactly one relay and no second SSE request path', () => {
    expect((bridgeSource.match(/new CoreSseRelay\(/g) || []).length).toBe(1);
    expect(bridgeSource).toContain('sseRelay.connect();');
    // The parser/buffer lifecycle lives in the relay, not in the bridge.
    expect(bridgeSource).not.toContain('SseStreamParser');
    expect(bridgeSource).not.toContain('sseReq');
  });

  it('every session entry point goes through the gated connector', () => {
    const healthBlock = bridgeSource.split("actionType === 'core_health_probe'")[1]
      ?.split("actionType === 'resume_session'")[0] || '';
    expect(healthBlock).toContain('connectToSuperAgentSSE()');

    const resumeBlock = bridgeSource.split("actionType === 'resume_session'")[1]
      ?.split("actionType === 'acp_switch_model'")[0] || '';
    expect(resumeBlock).toContain('connectToSuperAgentSSE()');

    const initBlock = bridgeSource.split('async function performSessionInitAndSubscribe()')[1]
      ?.split('function scheduleInitRetry()')[0] || '';
    expect(initBlock).toContain('connectToSuperAgentSSE()');
  });
});
