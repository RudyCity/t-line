/**
 * One honest answer to "is the assistant's Core usable right now?".
 *
 * Before this the composer, the reconnect banner and the system messages each
 * described a different slice of the same failure: a Core that was never
 * started, a Core that was starting, a running Core whose session init kept
 * failing, and an unverified listener all ended up as "waiting" with no
 * actionable state. This resolver is pure so the matrix is testable without a
 * Core, a port or a socket.
 */

import type { SuperAgentPortState } from './superAgentPortProbe';

export type CorePhase =
  | 'unconfigured'
  | 'absent'
  | 'starting'
  | 'ready'
  | 'degraded'
  | 'error'
  | 'stopped';

export type CoreReasonCode =
  | 'TARGET_INVALID'
  | 'PORT_FREE'
  | 'PORT_REQUIRES_EXTERNAL_START'
  | 'PORT_UNVERIFIED'
  | 'SESSION_INIT_RETRYING'
  | 'SESSION_INIT_FAILED'
  | 'CORE_READY'
  | 'STOPPED';

export interface CoreStatus {
  phase: CorePhase;
  reasonCode: CoreReasonCode;
  message: string;
  /** Epoch ms when this phase was first observed. */
  since: number;
  attempts: number;
  nextRetryInMs: number | null;
  ready: boolean;
  autoStartAllowed: boolean;
  targetSelected: 'primary' | 'testing';
  corePort: number;
}

export type InitState = 'idle' | 'retrying' | 'failed' | 'ready';

export interface CoreStatusInput {
  targetSelected: 'primary' | 'testing';
  autoStartAllowed: boolean;
  corePort: number;
  portState: SuperAgentPortState | 'unknown';
  initState: InitState;
  failures: number;
  stopped?: boolean;
  since?: number;
  now?: number;
}

const RETRY_BASE_MS = 500;
const RETRY_CAP_MS = 30_000;

/** Mirrors the bridge backoff so the UI can show the next attempt honestly. */
export function coreRetryDelayMs(attempt: number): number {
  const bounded = Math.max(0, Math.min(attempt, 6));
  return Math.min(RETRY_CAP_MS, RETRY_BASE_MS * (2 ** bounded));
}

export function resolveCoreStatus(input: CoreStatusInput): CoreStatus {
  const now = input.now ?? Date.now();
  const since = input.since ?? now;
  const base = {
    since,
    attempts: input.failures,
    nextRetryInMs: null as number | null,
    ready: false,
    autoStartAllowed: input.autoStartAllowed,
    targetSelected: input.targetSelected,
    corePort: input.corePort,
  };

  if (input.stopped) {
    return {
      ...base,
      phase: 'stopped',
      reasonCode: 'STOPPED',
      message: 'Core supervision is stopped. Restart T-Line to supervise it again.',
    };
  }

  if (input.portState === 'unknown') {
    return {
      ...base,
      phase: 'unconfigured',
      reasonCode: 'TARGET_INVALID',
      message: 'The SuperAgent runtime target is invalid or unreadable. Fix the runtime configuration before sending prompts.',
    };
  }

  if (input.portState === 'free') {
    if (input.autoStartAllowed) {
      return {
        ...base,
        phase: 'absent',
        reasonCode: 'PORT_FREE',
        message: 'The SuperAgent Core is not running. Start it to use the assistant.',
      };
    }
    return {
      ...base,
      phase: 'absent',
      reasonCode: 'PORT_REQUIRES_EXTERNAL_START',
      message: `The SuperAgent Core is not running on port ${input.corePort}. This profile expects an externally supervised Core; T-Line will not start one.`,
    };
  }

  if (input.portState === 'occupied') {
    return {
      ...base,
      phase: 'error',
      reasonCode: 'PORT_UNVERIFIED',
      message: `Port ${input.corePort} is held by an unverified or unauthorised service. T-Line will not adopt or terminate it.`,
    };
  }

  // Port answers as a verified Core from here on.
  if (input.initState === 'failed') {
    return {
      ...base,
      phase: 'degraded',
      reasonCode: 'SESSION_INIT_FAILED',
      message: `The Core is running but the session could not be initialised after ${input.failures} attempts. Retrying continues from the console.`,
    };
  }

  if (input.initState === 'retrying') {
    return {
      ...base,
      phase: 'starting',
      reasonCode: 'SESSION_INIT_RETRYING',
      message: `The Core is running; attaching to the session (attempt ${Math.max(1, input.failures)}).`,
      nextRetryInMs: coreRetryDelayMs(input.failures),
    };
  }

  if (input.initState === 'idle') {
    return {
      ...base,
      phase: 'starting',
      reasonCode: 'SESSION_INIT_RETRYING',
      message: 'The Core is running; opening the session.',
    };
  }

  return {
    ...base,
    phase: 'ready',
    reasonCode: 'CORE_READY',
    message: 'The Core and the session are ready.',
    ready: true,
  };
}
