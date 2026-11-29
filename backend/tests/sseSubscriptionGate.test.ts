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

describe('superAgentBridge relay uses the policy', () => {
  const bridgeSource = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/superAgentBridge.ts'),
    'utf8'
  );
  const connectBlock = bridgeSource.split('function connectToSuperAgentSSE() {')[1]
    ?.split('const currentSseReq = sseReq;')[0] || '';

  it('gates every connect attempt with the single-subscription policy', () => {
    expect(connectBlock).toContain('resolveSseSubscriptionState(');
    expect(connectBlock).toContain('canStartSseSubscription(');
    // Exactly one HTTP request is created per accepted attempt.
    expect((connectBlock.match(/sseReq = http\.request\(/g) || []).length).toBe(1);
  });

  it('drops frames from a superseded SSE response before relaying them', () => {
    expect(connectBlock).toContain('isCurrentSseRequest(');
    const parserBlock = connectBlock.split('new SseStreamParser(')[1]?.split('ws.send(dataStr);')[0] || '';
    expect(parserBlock).toContain('isCurrentSseRequest(');
  });
});
