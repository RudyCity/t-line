/**
 * Live Core readiness for the console.
 *
 * Combines the verified port probe with the last session-init outcome the bridge
 * observed, so the UI renders one state instead of inferring from three
 * different surfaces. Read-only: it never starts, stops, adopts or terminates
 * any process, and it carries no token or workspace data.
 */

import { resolveRuntimeTarget } from './superAgentRuntimeTarget';
import { probeSuperAgentPort } from './superAgentPortProbe';
import { resolveCoreStatus, type CoreStatus, type InitState } from './superAgentCoreStatus';
import { DEFAULT_SUPERAGENT_CORE_PORT } from './superAgentCorePort';

interface InitTracker {
  state: InitState;
  failures: number;
  since: number;
}

let tracker: InitTracker = { state: 'idle', failures: 0, since: Date.now() };

/** Called by the bridge whenever the session attach attempt changes outcome. */
export function reportCoreInitState(state: InitState, failures = 0): void {
  if (tracker.state === state) {
    tracker.failures = failures;
    return;
  }
  tracker = { state, failures, since: Date.now() };
}

/** A new transport starts from a clean slate; the Core itself may still be up. */
export function resetCoreInitTracker(): void {
  tracker = { state: 'idle', failures: 0, since: Date.now() };
}

export async function readCoreStatus(): Promise<CoreStatus> {
  const now = Date.now();
  let targetSelected: 'primary' | 'testing' = 'primary';
  let autoStartAllowed = false;
  let corePort = DEFAULT_SUPERAGENT_CORE_PORT;

  try {
    const target = resolveRuntimeTarget();
    targetSelected = target.selected;
    autoStartAllowed = target.autoStartCoreAllowed;
    corePort = target.corePort;
  } catch {
    return resolveCoreStatus({
      targetSelected,
      autoStartAllowed,
      corePort,
      portState: 'unknown',
      initState: 'idle',
      failures: 0,
      since: tracker.since,
      now,
    });
  }

  const portState = await probeSuperAgentPort(corePort);
  return resolveCoreStatus({
    targetSelected,
    autoStartAllowed,
    corePort,
    portState,
    initState: tracker.state,
    failures: tracker.failures,
    since: tracker.since,
    now,
  });
}
