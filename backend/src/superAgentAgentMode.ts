/**
 * Agent-mode resolution for the SuperAgent Core that T-Line drives.
 *
 * SuperAgent retired its `--multi` 3-tier orchestration; single-agent is the
 * only execution mode it still runs. T-Line UI state and older persisted
 * settings can still carry the legacy `'multi'` value, so every boundary that
 * hands a mode to Core resolves it here once instead of forwarding a value the
 * Core no longer understands (`--multi` would be parsed as prompt text).
 */

/** Legacy UI-facing mode. `'multi'` is accepted for backwards compatibility only. */
export type SuperAgentAgentMode = 'single' | 'multi';

/** The only mode Core accepts today. */
export type EffectiveSuperAgentAgentMode = 'single';

export function resolveSuperAgentAgentMode(
  legacyMode?: string | null
): EffectiveSuperAgentAgentMode {
  // Deliberately ignores its argument: nothing but single-agent is runnable.
  // The parameter is kept so call sites document that they hold a legacy value.
  void legacyMode;
  return 'single';
}

/** True when persisted state still records the retired multi-agent mode. */
export function isLegacyMultiAgentMode(legacyMode?: string | null): boolean {
  return legacyMode === 'multi';
}
