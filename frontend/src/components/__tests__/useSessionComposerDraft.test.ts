import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  MAX_COMPOSER_DRAFTS,
  useSessionComposerDraft,
} from '../superAgent/useSessionComposerDraft';

interface DraftProps {
  workspace: string;
  sessionId: string;
}

function mountDraft(initialProps: DraftProps) {
  return renderHook(
    ({ workspace, sessionId }: DraftProps) => useSessionComposerDraft(workspace, sessionId),
    { initialProps },
  );
}

describe('useSessionComposerDraft', () => {
  it('restores each chat’s draft and never carries one into another chat', () => {
    const { result, rerender } = mountDraft({ workspace: 'ws-1', sessionId: 'chat-a' });
    act(() => result.current[1]('half-written prompt for A'));

    rerender({ workspace: 'ws-1', sessionId: 'chat-b' });
    expect(result.current[0]).toBe('');

    act(() => result.current[1]('half-written prompt for B'));
    rerender({ workspace: 'ws-1', sessionId: 'chat-a' });
    expect(result.current[0]).toBe('half-written prompt for A');

    rerender({ workspace: 'ws-1', sessionId: 'chat-b' });
    expect(result.current[0]).toBe('half-written prompt for B');
  });

  it('isolates equal session ids across workspaces', () => {
    const { result, rerender } = mountDraft({ workspace: 'ws-1', sessionId: 'shared-id' });
    act(() => result.current[1]('draft from workspace one'));

    rerender({ workspace: 'ws-2', sessionId: 'shared-id' });
    expect(result.current[0]).toBe('');

    rerender({ workspace: 'ws-1', sessionId: 'shared-id' });
    expect(result.current[0]).toBe('draft from workspace one');
  });

  it('supports the functional updates the composer handlers use', () => {
    const { result } = mountDraft({ workspace: 'ws-1', sessionId: 'chat-a' });
    act(() => result.current[1]('quoted block'));
    act(() => result.current[1](previous => previous + '\nappended line'));
    act(() => result.current[1](previous => previous.replace('quoted block', 'edited block')));

    expect(result.current[0]).toBe('edited block\nappended line');
  });

  it('keeps a cleared draft empty when the chat is reopened', () => {
    const { result, rerender } = mountDraft({ workspace: 'ws-1', sessionId: 'chat-a' });
    act(() => result.current[1]('typed then cleared'));
    act(() => result.current[1](''));

    rerender({ workspace: 'ws-1', sessionId: 'chat-b' });
    rerender({ workspace: 'ws-1', sessionId: 'chat-a' });
    expect(result.current[0]).toBe('');
  });

  it('evicts the least recently used draft past the per-console cap', () => {
    const { result, rerender } = mountDraft({ workspace: 'ws-1', sessionId: 'chat-0' });
    act(() => result.current[1]('oldest draft'));

    for (let index = 1; index <= MAX_COMPOSER_DRAFTS; index += 1) {
      rerender({ workspace: 'ws-1', sessionId: `chat-${index}` });
      act(() => result.current[1](`draft ${index}`));
    }

    rerender({ workspace: 'ws-1', sessionId: 'chat-0' });
    expect(result.current[0]).toBe('');

    rerender({ workspace: 'ws-1', sessionId: `chat-${MAX_COMPOSER_DRAFTS}` });
    expect(result.current[0]).toBe(`draft ${MAX_COMPOSER_DRAFTS}`);
  });
});
