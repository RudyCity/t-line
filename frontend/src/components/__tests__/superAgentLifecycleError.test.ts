import { describe, expect, it, vi } from 'vitest';
import { handleSocketPayload, type SocketPayloadDeps } from '../superAgent/handleSocketPayload';
import type { SuperAgentMessage } from '../useSuperAgentSessions';

function createDeps(overrides: Partial<SocketPayloadDeps> = {}) {
  const messages: SuperAgentMessage[] = [];
  const setMessages = vi.fn((updater: unknown) => {
    const next = typeof updater === 'function'
      ? (updater as (prev: SuperAgentMessage[]) => SuperAgentMessage[])(messages)
      : (updater as SuperAgentMessage[]);
    // React keeps the same array when a reducer returns its previous state.
    if (next === messages) return;
    messages.length = 0;
    messages.push(...next);
  });
  const socket = { readyState: 1, send: vi.fn() };

  const deps = {
    workspace: 'C:/workspace',
    activeSessionIdRef: { current: 'sess_active' },
    wsUrl: 'ws://127.0.0.1:5779/api/superagent?sessionId=sess_active',
    socket,
    approvalInFlight: { current: null },
    alwaysRuleForAck: { current: null },
    isAbortedRef: { current: false },
    sessionReadyRef: { current: false },
    sessionRegisteredRef: { current: false },
    surfacedLifecycleWarningsRef: { current: new Map<string, Set<string>>() },
    pendingSendRef: { current: null },
    activeWsUrlRef: { current: 'ws://127.0.0.1:5779/api/superagent?sessionId=sess_active' },
    setApprovalDispatch: vi.fn(),
    setApprovalFeedback: vi.fn(),
    setPendingPermission: vi.fn(),
    setCoreReconnectNotice: vi.fn(),
    setMessages,
    setToolProgressMsg: vi.fn(),
    setTimelineSubagents: vi.fn(),
    ...overrides,
  } as unknown as SocketPayloadDeps;

  return { deps, messages, socket, setMessages, setToolProgressMsg: deps.setToolProgressMsg };
}

describe('session lifecycle payload handling', () => {
  it('surfaces a terminal Core init failure instead of waiting silently', () => {
    const { deps, messages, setToolProgressMsg } = createDeps();

    const consumed = handleSocketPayload({
      type: 'session_lifecycle',
      sessionId: 'sess_active',
      state: 'ERROR',
      metadata: { error: 'Session initialization rejected by Core', upstreamStatusCode: 500 },
    }, deps);

    expect(consumed).toBe(true);
    expect(deps.sessionReadyRef.current).toBe(false);
    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe('system');
    expect(messages[0].text).toContain('could not be initialised');
    expect(messages[0].text).toContain('Session initialization rejected by Core');
    expect(setToolProgressMsg).not.toHaveBeenCalled();
  });

  it('does not stack the same failure notice when the frame repeats', () => {
    const { deps, messages } = createDeps();
    const frame = {
      type: 'session_lifecycle',
      sessionId: 'sess_active',
      state: 'ERROR',
      metadata: { error: 'Core unreachable' },
    };

    handleSocketPayload(frame, deps);
    handleSocketPayload(frame, deps);

    expect(messages).toHaveLength(1);
  });

  it('recovers from a workspace-owned session instead of promising a retry', () => {
    const onSessionBindingConflict = vi.fn();
    const { deps, messages } = createDeps({ onSessionBindingConflict });

    handleSocketPayload({
      type: 'session_lifecycle',
      sessionId: 'sess_active',
      state: 'ERROR',
      metadata: {
        error: 'Chat history belongs to a different workspace.',
        code: 'SESSION_BOUND_ELSEWHERE',
        boundWorkspace: 'G:\\project\\cika',
      },
    }, deps);

    expect(onSessionBindingConflict).toHaveBeenCalledWith('sess_active', 'G:\\project\\cika');
    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe('system');
    expect(messages[0].text).toContain('belongs to another workspace');
    expect(messages[0].text).toContain('G:\\project\\cika');
    // The old copy promised a retry that can never succeed for this pair.
    expect(messages[0].text).not.toContain('Reconnecting will retry it');
  });

  it('still dispatches a queued prompt exactly once on READY', () => {
    const pendingPayload = { type: 'prompt', text: 'halo', sessionId: 'sess_active', clientMessageId: 'c1' };
    const { deps, socket, setToolProgressMsg } = createDeps();
    (deps.pendingSendRef as any).current = {
      sessionId: 'sess_active',
      payload: pendingPayload,
      displayText: 'halo',
    };

    handleSocketPayload({ type: 'session_lifecycle', sessionId: 'sess_active', state: 'READY' }, deps);

    expect(deps.sessionReadyRef.current).toBe(true);
    expect(deps.sessionRegisteredRef.current).toBe(true);
    expect(socket.send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(socket.send.mock.calls[0][0])).toEqual(pendingPayload);
    expect((deps.pendingSendRef as any).current).toBeNull();
    expect(setToolProgressMsg).toHaveBeenCalledWith('');
  });

  it('ignores lifecycle frames addressed to another session', () => {
    const { deps, messages } = createDeps();

    handleSocketPayload({
      type: 'session_lifecycle',
      sessionId: 'sess_somewhere_else',
      state: 'ERROR',
      metadata: { error: 'boom' },
    }, deps);

    expect(messages).toHaveLength(0);
    expect(deps.sessionReadyRef.current).toBe(false);
  });
});
