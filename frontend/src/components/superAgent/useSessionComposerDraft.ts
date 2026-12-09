import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

/** Upper bound for retained drafts; a long console session must not hoard every chat's text. */
export const MAX_COMPOSER_DRAFTS = 50;

const DRAFT_STORAGE_PREFIX = 'tline.composer-draft.v1:';

interface ComposerDraft {
  /** `workspace::sessionId`, encoded so equal IDs in two workspaces stay isolated. */
  key: string;
  text: string;
}

interface StoredDraft {
  text: string;
  /** Epoch ms of the last write; pruning keeps the most recently typed drafts. */
  at: number;
}

/** Storage slot for one chat's draft; exported so callers can clear a deleted chat. */
export function composerDraftStorageKey(workspace: string, sessionId: string): string {
  return `${DRAFT_STORAGE_PREFIX}${encodeURIComponent(workspace)}::${encodeURIComponent(sessionId)}`;
}

/** Forget a deleted chat's draft so reopening that id cannot resurrect its text. */
export function clearComposerDraft(workspace: string, sessionId: string): void {
  writeStoredDraft(composerDraftStorageKey(workspace, sessionId), '');
}

function readStoredDraft(key: string): StoredDraft | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const { text, at } = parsed as Partial<StoredDraft>;
    if (typeof text !== 'string' || typeof at !== 'number' || !Number.isFinite(at)) return null;
    return { text, at };
  } catch {
    return null;
  }
}

function writeStoredDraft(key: string, text: string): void {
  try {
    if (!text) {
      localStorage.removeItem(key);
      return;
    }
    const stored: StoredDraft = { text, at: Date.now() };
    localStorage.setItem(key, JSON.stringify(stored));
  } catch {
    // Storage can be unavailable (quota, privacy mode); the draft still lives in memory.
  }
}

/**
 * Drafts used to mirror to `sessionStorage`, which dies with the window. Carry
 * any surviving entry into `localStorage` once so an in-place reload keeps the
 * prompt typed before the update; a newer local copy always wins.
 */
function migrateLegacyDrafts(): void {
  try {
    const legacyKeys: string[] = [];
    for (let index = 0; index < sessionStorage.length; index += 1) {
      const key = sessionStorage.key(index);
      if (key && key.startsWith(DRAFT_STORAGE_PREFIX)) legacyKeys.push(key);
    }
    for (const key of legacyKeys) {
      const legacy = sessionStorage.getItem(key);
      if (legacy && !localStorage.getItem(key)) localStorage.setItem(key, legacy);
      sessionStorage.removeItem(key);
    }
  } catch {
    // Nothing to migrate when either storage is unavailable.
  }
}

/** Drop malformed entries and keep only the most recent chats after a reload. */
function pruneStoredDrafts(): void {
  try {
    const entries: Array<StoredDraft & { key: string }> = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key || !key.startsWith(DRAFT_STORAGE_PREFIX)) continue;
      const stored = readStoredDraft(key);
      if (!stored) {
        localStorage.removeItem(key);
        index -= 1; // removal shifts the remaining keys one position left
        continue;
      }
      entries.push({ key, ...stored });
    }
    const overflow = entries.length - MAX_COMPOSER_DRAFTS;
    if (overflow <= 0) return;
    entries.sort((left, right) => left.at - right.at);
    for (const entry of entries.slice(0, overflow)) localStorage.removeItem(entry.key);
  } catch {
    // Treat an unavailable storage as an empty one.
  }
}

function rememberDraft(drafts: Map<string, string>, key: string, text: string): void {
  drafts.delete(key); // re-insert so Map order stays least-recently-used first
  if (text) drafts.set(key, text);
  while (drafts.size > MAX_COMPOSER_DRAFTS) {
    const oldest = drafts.keys().next();
    if (oldest.done) break;
    drafts.delete(oldest.value);
    // Evicting from memory must also drop the persisted copy, otherwise reloads
    // would resurrect drafts this console already discarded.
    writeStoredDraft(oldest.value, '');
  }
}

function recallDraft(drafts: Map<string, string>, key: string): string {
  const cached = drafts.get(key);
  if (cached !== undefined) return cached;
  return readStoredDraft(key)?.text ?? '';
}

/**
 * One console instance serves every chat, so a single shared input would follow
 * the operator into unrelated sessions and could be sent to the wrong one.
 * This keeps each unsent draft attached to the chat it was typed in, restores it
 * on return and after a reload or app restart, and leaves every other session's
 * draft untouched.
 */
export function useSessionComposerDraft(
  workspace: string,
  sessionId: string,
): [string, Dispatch<SetStateAction<string>>] {
  const key = composerDraftStorageKey(workspace, sessionId);
  const draftsRef = useRef<Map<string, string> | null>(null);
  if (draftsRef.current === null) {
    migrateLegacyDrafts();
    pruneStoredDrafts();
    draftsRef.current = new Map<string, string>();
  }
  const drafts = draftsRef.current;
  const [draft, setDraft] = useState<ComposerDraft>(() => ({ key, text: recallDraft(drafts, key) }));

  // Reconcile during render, not after paint: the textarea must never show the
  // previous chat's draft for a frame while the operator jumps between chats.
  if (draft.key !== key) {
    setDraft({ key, text: recallDraft(drafts, key) });
  }

  useEffect(() => {
    rememberDraft(drafts, draft.key, draft.text);
    writeStoredDraft(draft.key, draft.text);
  }, [drafts, draft]);

  const setInput = useCallback<Dispatch<SetStateAction<string>>>(update => {
    setDraft(current => ({
      key: current.key,
      text: typeof update === 'function' ? update(current.text) : update,
    }));
  }, []);

  return [draft.text, setInput];
}
