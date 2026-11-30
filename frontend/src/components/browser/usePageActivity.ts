import { useEffect, useMemo, useState } from 'react';
import { tauriInvoke } from './useBrowserRuntime';

export interface PageActivity {
  url: string;
  title: string;
  readyState: 'loading' | 'interactive' | 'complete';
  inputKind: '' | 'click' | 'typing' | 'scroll';
  inputAgeMs: number;
  mutations: number;
}

export type PageActivityState =
  | { status: 'unsupported' | 'idle' }
  | { status: 'live'; activity: PageActivity; mutationRate: number }
  | { status: 'error'; error: string };

const INPUT_KINDS = ['', 'click', 'typing', 'scroll'] as const;
const READY_STATES = ['loading', 'interactive', 'complete'] as const;

function isActivity(value: unknown): value is PageActivity {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<PageActivity>;
  return typeof item.url === 'string' && item.url.length <= 2048 &&
    typeof item.title === 'string' && item.title.length <= 256 &&
    typeof item.readyState === 'string' && (READY_STATES as readonly string[]).includes(item.readyState) &&
    typeof item.inputKind === 'string' && (INPUT_KINDS as readonly string[]).includes(item.inputKind) &&
    typeof item.inputAgeMs === 'number' && Number.isFinite(item.inputAgeMs) &&
    typeof item.mutations === 'number' && Number.isFinite(item.mutations);
}

/**
 * Polls the read-only page-activity probe while the card is visible.
 *
 * Deliberately reports *page* activity: Chromium marks CDP-dispatched input and
 * real human input identically, so this never claims the agent did it.
 */
export function usePageActivity({
  enabled,
  profileId,
  generation,
  targetId,
  intervalMs = 1000,
}: {
  enabled: boolean;
  profileId: string;
  generation: string;
  targetId: string;
  intervalMs?: number;
}): PageActivityState {
  const invoke = useMemo(() => tauriInvoke(), []);
  const [state, setState] = useState<PageActivityState>(
    invoke ? { status: 'idle' } : { status: 'unsupported' },
  );

  useEffect(() => {
    if (!invoke) {
      setState({ status: 'unsupported' });
      return;
    }
    if (!enabled || !profileId || !generation || !targetId) {
      setState({ status: 'idle' });
      return;
    }
    let cancelled = false;
    let timer = 0;
    let previous: { mutations: number; at: number } | null = null;

    const tick = async () => {
      if (cancelled) return;
      if (document.hidden) {
        timer = window.setTimeout(tick, intervalMs * 2);
        return;
      }
      try {
        const raw = await invoke('browser_page_activity', { profileId, generation, targetId });
        if (cancelled) return;
        if (!isActivity(raw)) throw new Error('Invalid page activity snapshot.');
        const now = Date.now();
        let mutationRate = 0;
        if (previous && now > previous.at && raw.mutations >= previous.mutations) {
          mutationRate = ((raw.mutations - previous.mutations) * 1000) / (now - previous.at);
        }
        previous = { mutations: raw.mutations, at: now };
        setState({ status: 'live', activity: raw, mutationRate });
      } catch (cause) {
        if (cancelled) return;
        previous = null;
        setState({ status: 'error', error: cause instanceof Error ? cause.message : String(cause) });
      }
      if (!cancelled) timer = window.setTimeout(tick, intervalMs);
    };

    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [invoke, enabled, profileId, generation, targetId, intervalMs]);

  return state;
}

/** Short, honest label for the activity chip. */
export function activityLabel(state: PageActivityState): string {
  if (state.status === 'live') {
    const { activity, mutationRate } = state;
    if (activity.readyState !== 'complete') return 'Loading page';
    if (activity.inputAgeMs >= 0) {
      const seconds = Math.max(0, Math.round(activity.inputAgeMs / 1000));
      if (seconds <= 8) {
        const verb = activity.inputKind === 'typing' ? 'Typing'
          : activity.inputKind === 'scroll' ? 'Scrolling'
          : activity.inputKind === 'click' ? 'Clicking'
          : 'Input';
        return `${verb} ${seconds}s`;
      }
    }
    if (mutationRate >= 2) return 'Page updating';
    return 'Page idle';
  }
  if (state.status === 'error') return 'Activity unavailable';
  return 'Activity idle';
}
