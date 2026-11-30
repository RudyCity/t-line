/**
 * SuperAgent retired its `--multi` 3-tier orchestration; single-agent is the
 * only execution mode the Core runs. T-Line therefore has exactly one chat mode.
 *
 * `'multi'` survives only as a value that older persisted UI state can still
 * contain. It is normalized at the edge by `resolveAgentChatMode` so no
 * component has to branch on a mode that cannot run.
 */
export type AgentChatMode = 'single';

/** Legacy value accepted from persisted settings or older URLs. */
export type LegacyAgentChatMode = AgentChatMode | 'multi';

export function resolveAgentChatMode(legacyMode?: string | null): AgentChatMode {
  // Deliberately ignores its argument: only single-agent is runnable. The
  // parameter is kept so call sites show they still hold a legacy value.
  void legacyMode;
  return 'single';
}

/** True when persisted state still records the retired multi-agent mode. */
export function isLegacyMultiAgentChatMode(legacyMode?: string | null): boolean {
  return legacyMode === 'multi';
}

/**
 * Modes belong to individual sessions. A mode switch must never repurpose
 * or abort a different session/agent already running in the shared core.
 * With one mode left, a switch is a no-op that never creates a new session.
 */
export function resolveAgentChatModeSwitch(
  current: AgentChatMode,
  requested: LegacyAgentChatMode
) {
  const resolved = resolveAgentChatMode(requested);
  return { mode: resolved, createSession: resolved !== current } as const;
}
