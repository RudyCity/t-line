import { getAuthHeader } from '../components/SuperAgentConsoleUtils';

/** Mirrors backend/src/superAgentCoreStatus.ts; one shape for both sides. */
export type CorePhase =
  | 'unconfigured'
  | 'absent'
  | 'starting'
  | 'ready'
  | 'degraded'
  | 'error'
  | 'stopped';

export interface CoreStatus {
  phase: CorePhase;
  reasonCode: string;
  message: string;
  since: number;
  attempts: number;
  nextRetryInMs: number | null;
  ready: boolean;
  autoStartAllowed: boolean;
  targetSelected: 'primary' | 'testing';
  corePort: number;
}

const PHASES: ReadonlySet<string> = new Set([
  'unconfigured', 'absent', 'starting', 'ready', 'degraded', 'error', 'stopped',
]);

function isCoreStatus(value: unknown): value is CoreStatus {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<CoreStatus>;
  return typeof candidate.phase === 'string'
    && PHASES.has(candidate.phase)
    && typeof candidate.message === 'string'
    && typeof candidate.ready === 'boolean';
}

/** Read-only. Returns null when the status cannot be read, never throws. */
export async function fetchCoreStatus(): Promise<CoreStatus | null> {
  try {
    const response = await fetch('/api/superagent/core/status', {
      headers: getAuthHeader(),
      cache: 'no-store',
    });
    if (!response.ok) return null;
    const data = await response.json();
    return isCoreStatus(data) ? data : null;
  } catch {
    return null;
  }
}
