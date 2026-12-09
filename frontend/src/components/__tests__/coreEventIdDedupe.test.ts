import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CORE_EVENT_ID_FIELD,
  CoreEventIdDedupe,
  DEFAULT_SEEN_EVENT_ID_LIMIT,
  readCoreEventId,
} from '../coreEventIdDedupe';
import { handleAgentEventPayload } from '../SuperAgentConsoleUtils';

describe('readCoreEventId', () => {
  it('reads the additive field the relay writes', () => {
    expect(readCoreEventId({ [CORE_EVENT_ID_FIELD]: '41' })).toBe('41');
    expect(readCoreEventId({ [CORE_EVENT_ID_FIELD]: ' 41 ' })).toBe('41');
    expect(readCoreEventId({ [CORE_EVENT_ID_FIELD]: 41 })).toBe('41');
  });

  it('returns undefined for frames without a usable id', () => {
    expect(readCoreEventId({ type: 'status', text: 'Connected' })).toBeUndefined();
    expect(readCoreEventId({ [CORE_EVENT_ID_FIELD]: '' })).toBeUndefined();
    expect(readCoreEventId({ [CORE_EVENT_ID_FIELD]: '   ' })).toBeUndefined();
    expect(readCoreEventId({ [CORE_EVENT_ID_FIELD]: null })).toBeUndefined();
    expect(readCoreEventId({ [CORE_EVENT_ID_FIELD]: {} })).toBeUndefined();
    expect(readCoreEventId(undefined)).toBeUndefined();
    expect(readCoreEventId('frame')).toBeUndefined();
  });
});

describe('CoreEventIdDedupe', () => {
  it('accepts a Core frame once and drops the replayed copy', () => {
    const dedupe = new CoreEventIdDedupe();
    const frame = { type: 'agent_event', [CORE_EVENT_ID_FIELD]: '7', event: { type: 'text_delta' } };

    expect(dedupe.accept(frame)).toBe(true);
    expect(dedupe.accept({ ...frame })).toBe(false);
    expect(dedupe.accept({ ...frame })).toBe(false);
    expect(dedupe.size).toBe(1);
  });

  it('accepts distinct ids and id-less frames', () => {
    const dedupe = new CoreEventIdDedupe();

    expect(dedupe.accept({ [CORE_EVENT_ID_FIELD]: '1' })).toBe(true);
    expect(dedupe.accept({ [CORE_EVENT_ID_FIELD]: '2' })).toBe(true);
    // Lifecycle notices and ACP frames carry no id: identity cannot dedupe them,
    // so they always pass and the text heuristics stay in charge.
    expect(dedupe.accept({ type: 'status', text: 'SSE connection ended. Reconnecting...' })).toBe(true);
    expect(dedupe.accept({ type: 'status', text: 'SSE connection ended. Reconnecting...' })).toBe(true);
    expect(dedupe.size).toBe(2);
  });

  it('forgets the oldest ids so a long session stays bounded', () => {
    const dedupe = new CoreEventIdDedupe(2);
    expect(dedupe.accept({ [CORE_EVENT_ID_FIELD]: 'a' })).toBe(true);
    expect(dedupe.accept({ [CORE_EVENT_ID_FIELD]: 'b' })).toBe(true);
    expect(dedupe.accept({ [CORE_EVENT_ID_FIELD]: 'c' })).toBe(true);

    expect(dedupe.size).toBe(2);
    // `a` was evicted, so it is no longer treated as a replay.
    expect(dedupe.accept({ [CORE_EVENT_ID_FIELD]: 'a' })).toBe(true);
    // The id that is still remembered keeps being dropped.
    expect(dedupe.accept({ [CORE_EVENT_ID_FIELD]: 'c' })).toBe(false);
  });

  it('keeps the default bound large enough for a long turn', () => {
    expect(DEFAULT_SEEN_EVENT_ID_LIMIT).toBeGreaterThanOrEqual(1024);
  });

  it('starts a fresh connection after reset', () => {
    const dedupe = new CoreEventIdDedupe();
    const frame = { [CORE_EVENT_ID_FIELD]: '9' };
    expect(dedupe.accept(frame)).toBe(true);
    expect(dedupe.accept(frame)).toBe(false);

    dedupe.reset();
    expect(dedupe.size).toBe(0);
    expect(dedupe.accept(frame)).toBe(true);
  });

  it('refuses to construct with a non-positive bound', () => {
    const dedupe = new CoreEventIdDedupe(0);
    expect(dedupe.accept({ [CORE_EVENT_ID_FIELD]: '1' })).toBe(true);
    expect(dedupe.accept({ [CORE_EVENT_ID_FIELD]: '1' })).toBe(false);
  });
});

describe('console frame pipeline', () => {
  /** Mirrors the console: drop by id first, then apply the event once. */
  const createPipeline = () => {
    const dedupe = new CoreEventIdDedupe();
    const messages: any[] = [];
    const dispatch = (payload: any) => {
      if (!dedupe.accept(payload)) return;
      const setMessages = (updater: any) => {
        messages.splice(0, messages.length, ...(typeof updater === 'function' ? updater(messages) : updater));
      };
      handleAgentEventPayload(
        payload, vi.fn(), vi.fn(), setMessages, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(),
        { current: false }, 'sess_1', undefined, undefined,
        { authoritativeFrame: readCoreEventId(payload) !== undefined }
      );
    };
    return { dispatch, messages };
  };

  const reasoningFrame = (id: string) => ({
    type: 'agent_event',
    sessionId: 'sess_1',
    [CORE_EVENT_ID_FIELD]: id,
    event: { type: 'reasoning', reasoning: 'Locate the SSE relay, then inspect its replay buffer.' },
  });

  it('renders one thought block when the same Core id is delivered twice', () => {
    const { dispatch, messages } = createPipeline();
    const frame = reasoningFrame('77');

    dispatch(frame);
    dispatch({ ...frame });
    dispatch(JSON.parse(JSON.stringify(frame)));

    expect(messages.filter((message) => message.role === 'thought')).toHaveLength(1);
    expect(messages[0].text).toBe('Locate the SSE relay, then inspect its replay buffer.');
  });

  it('does not re-run side effects for a replayed frame', () => {
    const dedupe = new CoreEventIdDedupe();
    const permission = {
      type: 'permission_required',
      [CORE_EVENT_ID_FIELD]: '88',
      permissionId: 'perm_88',
      toolCall: { name: 'bash' },
    };
    const setPendingPermission = vi.fn();
    const run = () => {
      if (!dedupe.accept(permission)) return;
      handleAgentEventPayload(
        permission, vi.fn(), vi.fn(), vi.fn(), vi.fn(), setPendingPermission, vi.fn(), vi.fn(), vi.fn(), vi.fn(),
        { current: false }, 'sess_1'
      );
    };

    run();
    run();

    expect(setPendingPermission).toHaveBeenCalledTimes(1);
  });

  it('wires the id check into the console before any handler runs', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/components/SuperAgentConsole.tsx'), 'utf8');
    // One dedupe memory per socket effect, consulted before the payload handler.
    const socketEffect = source.slice(source.indexOf('const socket = token'), source.indexOf('socket.onclose ='));
    const acceptAt = socketEffect.indexOf('coreEventDedupe.accept(payload)');
    const handlerAt = socketEffect.indexOf('handleAgentEventPayload(');

    expect(socketEffect).toContain('new CoreEventIdDedupe()');
    expect(acceptAt).toBeGreaterThan(-1);
    expect(handlerAt).toBeGreaterThan(acceptAt);
    expect(socketEffect).toContain('{ authoritativeFrame }');
  });
});

describe('Core prompt expiry frames', () => {
  const runHandler = (payload: any, overrides: Record<number, any> = {}) => {
    const messages: any[] = [];
    const setMessages = (updater: any) => {
      messages.splice(0, messages.length, ...(typeof updater === 'function' ? updater(messages) : updater));
    };
    const args: any[] = [
      payload, vi.fn(), vi.fn(), setMessages, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(),
      { current: false }, 'sess_1',
    ];
    for (const [index, value] of Object.entries(overrides)) args[Number(index)] = value;
    handleAgentEventPayload(...(args as Parameters<typeof handleAgentEventPayload>));
    return messages;
  };

  it('clears the approval card and explains that the prompt expired', () => {
    const setPendingPermission = vi.fn();
    const messages = runHandler(
      { type: 'permission_expired', sessionId: 'sess_1', permissionId: 'perm_1' },
      { 5: setPendingPermission },
    );

    expect(setPendingPermission).toHaveBeenCalledWith(null);
    expect(messages.some(message => message.role === 'system' && /approval expired/i.test(message.text))).toBe(true);
  });

  it('clears the question card when Core expires it', () => {
    const setPendingQuestion = vi.fn();
    const setSelectedQuestionAnswers = vi.fn();
    const messages = runHandler(
      { type: 'question_expired', sessionId: 'sess_1', questionId: 'q_1' },
      { 6: setPendingQuestion, 7: setSelectedQuestionAnswers },
    );

    expect(setPendingQuestion).toHaveBeenCalledWith(null);
    expect(setSelectedQuestionAnswers).toHaveBeenCalledWith([]);
    expect(messages.some(message => message.role === 'system' && /question expired/i.test(message.text))).toBe(true);
  });
});
