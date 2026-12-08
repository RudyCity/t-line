/**
 * Bounded recovery for a prompt queued behind an unready session.
 *
 * `createSendHandler` only dispatches a queued prompt after the bridge reports
 * `session_lifecycle: READY` for that exact session. When that frame never
 * arrives — a stalled Core stream, an init that never settles, or a socket that
 * was superseded while connecting — the composer kept "Waiting for agent
 * session to become ready..." indefinitely and the prompt stayed invisible.
 *
 * The watchdog bounds that wait: it asks the console to open a fresh transport,
 * which re-runs init and re-emits READY for the prompt that is still queued.
 * After a fixed number of attempts it stops and lets the caller report a
 * terminal failure, so a genuinely broken Core cannot loop forever.
 */

export const PENDING_SEND_READY_TIMEOUT_MS = 20_000;
export const PENDING_SEND_MAX_RECOVERY_ATTEMPTS = 3;

export interface PendingSendWatchdogOptions {
  /** True while the console still holds an undelivered prompt. */
  isPending: () => boolean;
  /** Called once per recovery attempt, with the 1-based attempt number. */
  onRecovery: (attempt: number) => void;
  timeoutMs?: number;
  maxAttempts?: number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface PendingSendWatchdog {
  /** Starts a fresh budget for a newly queued prompt. */
  arm(): void;
  cancel(): void;
  attempts(): number;
}

export function createPendingSendWatchdog(options: PendingSendWatchdogOptions): PendingSendWatchdog {
  const timeoutMs = Math.max(1, options.timeoutMs ?? PENDING_SEND_READY_TIMEOUT_MS);
  const maxAttempts = Math.max(1, options.maxAttempts ?? PENDING_SEND_MAX_RECOVERY_ATTEMPTS);
  const setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  let handle: unknown = null;
  let attempts = 0;

  const clear = (): void => {
    if (handle === null) return;
    clearTimer(handle);
    handle = null;
  };

  const tick = (): void => {
    handle = null;
    // The prompt was delivered, replaced, or abandoned while waiting.
    if (!options.isPending()) return;
    if (attempts >= maxAttempts) return;
    attempts += 1;
    options.onRecovery(attempts);
    // A recovery attempt reconnects rather than dispatching; keep watching the
    // same prompt until the budget is spent and the caller reports failure.
    if (attempts < maxAttempts && options.isPending()) {
      handle = setTimer(tick, timeoutMs);
    }
  };

  return {
    arm(): void {
      clear();
      attempts = 0;
      handle = setTimer(tick, timeoutMs);
    },
    cancel(): void {
      clear();
      attempts = 0;
    },
    attempts(): number {
      return attempts;
    },
  };
}
