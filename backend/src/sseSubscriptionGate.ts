/**
 * Single-subscription policy for the T-Line -> Core SSE relay.
 *
 * One WebSocket may own at most one live or nascent `/api/events` subscription.
 * When two overlap (session-init retry, health probe and explicit resume can all
 * call the connector), every frame is relayed twice and the console renders the
 * same thinking/text twice. The policy lives here as pure functions so the
 * invariant is regression-tested without a live Core.
 */

/** A connect attempt that never settles is abandoned after this budget. */
export const SSE_CONNECT_STALL_MS = 30000;

export type SseSubscriptionState = 'idle' | 'connecting' | 'connected' | 'stalled';

export interface SseSubscriptionSnapshot {
  connected: boolean;
  connecting: boolean;
  /** Epoch milliseconds when the in-flight connect attempt started. */
  connectingSince: number;
}

/**
 * Derives the current subscription state from the relay's own bookkeeping.
 * A connecting attempt older than the stall budget is reported as `stalled`
 * instead of `connecting`, so a dead handshake cannot latch the channel shut.
 */
export function resolveSseSubscriptionState(
  snapshot: SseSubscriptionSnapshot,
  now: number,
  stallMs: number = SSE_CONNECT_STALL_MS
): SseSubscriptionState {
  if (snapshot.connected) return 'connected';
  if (!snapshot.connecting) return 'idle';
  return now - snapshot.connectingSince >= stallMs ? 'stalled' : 'connecting';
}

/** Only an idle channel or an abandoned attempt may open a new subscription. */
export function canStartSseSubscription(state: SseSubscriptionState): boolean {
  return state === 'idle' || state === 'stalled';
}

/**
 * True when a parsed frame belongs to the subscription that is still active.
 * Frames from a superseded response must be dropped, never relayed.
 */
export function isCurrentSseRequest<T>(active: T | null | undefined, request: T | null | undefined): boolean {
  return Boolean(active) && active === request;
}
