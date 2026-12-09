import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react';

/** Upper bound for retained drafts; a long console session must not hoard every chat's text. */
export const MAX_COMPOSER_DRAFTS = 50;

interface ComposerDraft {
  /** `workspace + NUL + sessionId`, so equal IDs in two workspaces stay isolated. */
  key: string;
  text: string;
}

function draftKey(workspace: string, sessionId: string): string {
  return `${workspace}\u0000${sessionId}`;
}

function rememberDraft(drafts: Map<string, string>, key: string, text: string): void {
  if (!text) {
    drafts.delete(key);
    return;
  }
  drafts.delete(key); // re-insert so Map order stays least-recently-used first
  drafts.set(key, text);
  while (drafts.size > MAX_COMPOSER_DRAFTS) {
    const oldest = drafts.keys().next();
    if (oldest.done) break;
    drafts.delete(oldest.value);
  }
}

function recallDraft(drafts: Map<string, string>, key: string): string {
  const text = drafts.get(key);
  if (!text) return '';
  drafts.delete(key);
  drafts.set(key, text);
  return text;
}

/**
 * One console instance serves every chat, so a single shared input would follow
 * the operator into unrelated sessions and could be sent to the wrong one.
 * This keeps each unsent draft attached to the chat it was typed in, restores it
 * on return, and leaves every other session's draft untouched.
 */
export function useSessionComposerDraft(
  workspace: string,
  sessionId: string,
): [string, Dispatch<SetStateAction<string>>] {
  const key = draftKey(workspace, sessionId);
  const draftsRef = useRef<Map<string, string>>(new Map());
  const [draft, setDraft] = useState<ComposerDraft>({ key, text: '' });

  // Reconcile during render, not after paint: the textarea must never show the
  // previous chat's draft for a frame while the operator jumps between chats.
  if (draft.key !== key) {
    rememberDraft(draftsRef.current, draft.key, draft.text);
    setDraft({ key, text: recallDraft(draftsRef.current, key) });
  }

  const setInput = useCallback<Dispatch<SetStateAction<string>>>(update => {
    setDraft(current => ({
      key: current.key,
      text: typeof update === 'function' ? update(current.text) : update,
    }));
  }, []);

  return [draft.text, setInput];
}
