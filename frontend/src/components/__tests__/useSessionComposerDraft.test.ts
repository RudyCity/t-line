import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  clearComposerDraft,
  composerDraftStorageKey,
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

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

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

  it('keeps the draft through a reload, which unmounts and remounts the console', () => {
    const first = mountDraft({ workspace: 'ws-1', sessionId: 'chat-a' });
    act(() => first.result.current[1]('survives a reload'));
    first.unmount();

    const second = mountDraft({ workspace: 'ws-1', sessionId: 'chat-a' });
    expect(second.result.current[0]).toBe('survives a reload');
  });

  it('isolates equal session ids across workspaces, before and after a reload', () => {
    const { result, rerender } = mountDraft({ workspace: 'ws-1', sessionId: 'shared-id' });
    act(() => result.current[1]('draft from workspace one'));

    rerender({ workspace: 'ws-2', sessionId: 'shared-id' });
    expect(result.current[0]).toBe('');

    rerender({ workspace: 'ws-1', sessionId: 'shared-id' });
    expect(result.current[0]).toBe('draft from workspace one');

    const first = renderHook(() =>
      useSessionComposerDraft('ws-1', 'shared-id'),
    );
    expect(first.result.current[0]).toBe('draft from workspace one');
    expect(localStorage.getItem(composerDraftStorageKey('ws-2', 'shared-id'))).toBeNull();
  });

  it('supports the functional updates the composer handlers use', () => {
    const { result } = mountDraft({ workspace: 'ws-1', sessionId: 'chat-a' });
    act(() => result.current[1]('quoted block'));
    act(() => result.current[1](previous => previous + '\nappended line'));
    act(() => result.current[1](previous => previous.replace('quoted block', 'edited block')));

    expect(result.current[0]).toBe('edited block\nappended line');
  });

  it('keeps a cleared draft empty when the chat is reopened', () => {
    const first = mountDraft({ workspace: 'ws-1', sessionId: 'chat-a' });
    act(() => first.result.current[1]('typed then cleared'));
    act(() => first.result.current[1](''));
    first.unmount();

    expect(localStorage.getItem(composerDraftStorageKey('ws-1', 'chat-a'))).toBeNull();
    const second = mountDraft({ workspace: 'ws-1', sessionId: 'chat-a' });
    expect(second.result.current[0]).toBe('');
  });

  it('evicts the least recently used draft past the per-console cap', () => {
    const { result, rerender, unmount } = mountDraft({ workspace: 'ws-1', sessionId: 'chat-0' });
    act(() => result.current[1]('oldest draft'));

    for (let index = 1; index <= MAX_COMPOSER_DRAFTS; index += 1) {
      rerender({ workspace: 'ws-1', sessionId: `chat-${index}` });
      act(() => result.current[1](`draft ${index}`));
    }

    rerender({ workspace: 'ws-1', sessionId: 'chat-0' });
    expect(result.current[0]).toBe('');
    rerender({ workspace: 'ws-1', sessionId: `chat-${MAX_COMPOSER_DRAFTS}` });
    expect(result.current[0]).toBe(`draft ${MAX_COMPOSER_DRAFTS}`);
    unmount();

    // The evicted chat must stay gone after a reload instead of resurfacing from storage.
    expect(localStorage.getItem(composerDraftStorageKey('ws-1', 'chat-0'))).toBeNull();
    const reloaded = mountDraft({ workspace: 'ws-1', sessionId: 'chat-0' });
    expect(reloaded.result.current[0]).toBe('');
  });

  it('ignores and prunes a corrupt persisted draft instead of crashing', () => {
    const corruptKey = composerDraftStorageKey('ws-1', 'chat-a');
    localStorage.setItem(corruptKey, 'not json at all');

    const { result } = mountDraft({ workspace: 'ws-1', sessionId: 'chat-a' });
    expect(result.current[0]).toBe('');
    expect(localStorage.getItem(corruptKey)).toBeNull();
  });

  it('prunes storage to the most recently typed drafts on mount', () => {
    const seeded = MAX_COMPOSER_DRAFTS + 5;
    for (let index = 0; index < seeded; index += 1) {
      localStorage.setItem(
        composerDraftStorageKey('ws-1', `chat-${index}`),
        JSON.stringify({ text: `draft ${index}`, at: index }),
      );
    }

    mountDraft({ workspace: 'ws-1', sessionId: `chat-${seeded - 1}` });

    expect(localStorage.getItem(composerDraftStorageKey('ws-1', 'chat-0'))).toBeNull();
    expect(localStorage.getItem(composerDraftStorageKey('ws-1', 'chat-4'))).toBeNull();
    expect(localStorage.getItem(composerDraftStorageKey('ws-1', 'chat-5'))).not.toBeNull();
    expect(localStorage.getItem(composerDraftStorageKey('ws-1', `chat-${seeded - 1}`)))
      .not.toBeNull();
  });

  it('migrates a legacy session draft once and lets a newer local copy win', () => {
    const legacyOnly = composerDraftStorageKey('ws-1', 'legacy-chat');
    sessionStorage.setItem(legacyOnly, JSON.stringify({ text: 'typed before the update', at: 1 }));

    const migrated = mountDraft({ workspace: 'ws-1', sessionId: 'legacy-chat' });
    expect(migrated.result.current[0]).toBe('typed before the update');
    expect(sessionStorage.getItem(legacyOnly)).toBeNull();
    expect(localStorage.getItem(legacyOnly)).not.toBeNull();

    const conflicted = composerDraftStorageKey('ws-1', 'conflicted-chat');
    localStorage.setItem(conflicted, JSON.stringify({ text: 'newer local draft', at: 2 }));
    sessionStorage.setItem(conflicted, JSON.stringify({ text: 'stale window draft', at: 1 }));

    const winner = mountDraft({ workspace: 'ws-1', sessionId: 'conflicted-chat' });
    expect(winner.result.current[0]).toBe('newer local draft');
    expect(sessionStorage.getItem(conflicted)).toBeNull();
  });

  it('forgets a deleted chat’s draft through clearComposerDraft', () => {
    const first = mountDraft({ workspace: 'ws-1', sessionId: 'chat-to-delete' });
    act(() => first.result.current[1]('draft that must not outlive its chat'));
    first.unmount();

    clearComposerDraft('ws-1', 'chat-to-delete');
    expect(localStorage.getItem(composerDraftStorageKey('ws-1', 'chat-to-delete'))).toBeNull();

    const reopened = mountDraft({ workspace: 'ws-1', sessionId: 'chat-to-delete' });
    expect(reopened.result.current[0]).toBe('');
  });
});
