import type { Logger } from 'vite';

/**
 * Dev-server logger wrapper that keeps backend-startup noise out of the
 * Vite console.
 *
 * In Tauri dev the page is served by Vite before the Bun backend has
 * finished listening on :5779, so early /api requests fail with
 * ECONNREFUSED and Vite's default proxy error handler prints a full
 * stack trace. That failure is expected and transient — the Tauri shell
 * reloads the page once the backend is verified — so it is downgraded
 * to a single warning line. Every other error keeps the default
 * behaviour (full stack trace, error level).
 *
 * A proxy `configure` hook cannot do this: Vite registers its own
 * error handler after calling `configure`, so both handlers would run.
 * The logger is the supported interception point.
 */
export function isBackendNotReadyProxyError(
  msg: string,
  options?: { error?: unknown },
): boolean {
  if (!msg.includes('http proxy error:')) return false;

  const err = options?.error;
  if (err && typeof err === 'object') {
    const code = (err as { code?: unknown }).code;
    if (code === 'ECONNREFUSED') return true;
    // A concrete non-refused code (e.g. ECONNRESET) is authoritative.
    if (typeof code === 'string') return false;
    const errors = (err as { errors?: unknown }).errors;
    if (Array.isArray(errors)) {
      return errors.some(
        (e) =>
          e != null &&
          typeof e === 'object' &&
          (e as { code?: unknown }).code === 'ECONNREFUSED',
      );
    }
  }

  // Fallback for callers that only pass the formatted message.
  return msg.includes('ECONNREFUSED');
}

export function createDevLogger(base: Logger): Logger {
  return {
    info: (msg, options) => base.info(msg, options),
    warn: (msg, options) => base.warn(msg, options),
    warnOnce: (msg, options) => base.warnOnce(msg, options),
    error: (msg, options) => {
      if (isBackendNotReadyProxyError(msg, options)) {
        const firstLine = msg.split('\n')[0];
        base.warn(
          `[vite] backend not ready yet, proxy connection refused: ${firstLine}`,
        );
        return;
      }
      base.error(msg, options);
    },
    clearScreen: (type) => base.clearScreen(type),
    hasErrorLogged: (error) => base.hasErrorLogged(error),
    get hasWarned() {
      return base.hasWarned;
    },
    set hasWarned(value: boolean) {
      base.hasWarned = value;
    },
  };
}
