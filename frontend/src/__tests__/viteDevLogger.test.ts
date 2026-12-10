// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import type { Logger } from 'vite';
import {
  createDevLogger,
  isBackendNotReadyProxyError,
} from '../../viteDevLogger';

function createFakeBaseLogger() {
  const base = {
    info: vi.fn(),
    warn: vi.fn(),
    warnOnce: vi.fn(),
    error: vi.fn(),
    clearScreen: vi.fn(),
    hasErrorLogged: vi.fn(() => false),
    hasWarned: false,
  };
  return { base, logger: base as unknown as Logger };
}

function refusedError() {
  const inner = Object.assign(new Error('connect ECONNREFUSED ::1:5779'), {
    code: 'ECONNREFUSED',
  });
  return Object.assign(new Error('connect ECONNREFUSED ::1:5779'), {
    code: 'ECONNREFUSED',
    errors: [inner],
  });
}

describe('isBackendNotReadyProxyError', () => {
  const proxyMsg =
    'http proxy error: /api/system/version\nError: connect ECONNREFUSED ::1:5779';

  it('matches an aggregate ECONNREFUSED proxy error', () => {
    expect(isBackendNotReadyProxyError(proxyMsg, { error: refusedError() })).toBe(
      true,
    );
  });

  it('matches an errors[]-only aggregate without a top-level code', () => {
    const err = { errors: [{ code: 'ECONNREFUSED' }] };
    expect(isBackendNotReadyProxyError(proxyMsg, { error: err })).toBe(true);
  });

  it('does not match a proxy error with a different code', () => {
    const err = Object.assign(new Error('socket hang up'), {
      code: 'ECONNRESET',
    });
    expect(
      isBackendNotReadyProxyError(
        'http proxy error: /api/x\nError: socket hang up',
        { error: err },
      ),
    ).toBe(false);
  });

  it('treats a concrete non-refused code as authoritative over message text', () => {
    const err = Object.assign(new Error('reset'), { code: 'ECONNRESET' });
    expect(isBackendNotReadyProxyError(proxyMsg, { error: err })).toBe(false);
  });

  it('falls back to the message text when no error object is passed', () => {
    expect(isBackendNotReadyProxyError(proxyMsg)).toBe(true);
    expect(
      isBackendNotReadyProxyError(
        'http proxy error: /api/x\nError: socket hang up',
      ),
    ).toBe(false);
  });

  it('falls back to the message text for a plain Error without a code', () => {
    expect(
      isBackendNotReadyProxyError(proxyMsg, {
        error: new Error('connect ECONNREFUSED'),
      }),
    ).toBe(true);
  });

  it('does not match non-proxy messages', () => {
    expect(isBackendNotReadyProxyError('some other failure ECONNREFUSED')).toBe(
      false,
    );
  });
});

describe('createDevLogger', () => {
  it('downgrades a backend-not-ready proxy error to a one-line warning', () => {
    const { base, logger } = createFakeBaseLogger();
    const devLogger = createDevLogger(logger);
    const err = refusedError();
    const msg = `http proxy error: /api/system/version\n${err.stack ?? ''}\n    at internalConnectMultiple (node:net:1741:40)`;

    devLogger.error(msg, { error: err });

    expect(base.error).not.toHaveBeenCalled();
    expect(base.warn).toHaveBeenCalledTimes(1);
    const warnArg = String(base.warn.mock.calls[0][0]);
    expect(warnArg).toContain('backend not ready');
    expect(warnArg).toContain('/api/system/version');
    expect(warnArg).not.toContain('\n');
    expect(warnArg).not.toContain('internalConnectMultiple');
  });

  it('passes other errors through unchanged', () => {
    const { base, logger } = createFakeBaseLogger();
    const devLogger = createDevLogger(logger);
    const err = Object.assign(new Error('socket hang up'), {
      code: 'ECONNRESET',
    });
    const msg = 'http proxy error: /api/x\nError: socket hang up';

    devLogger.error(msg, { error: err });

    expect(base.error).toHaveBeenCalledWith(msg, { error: err });
    expect(base.warn).not.toHaveBeenCalled();
  });

  it('delegates info/warn/warnOnce/clearScreen/hasErrorLogged', () => {
    const { base, logger } = createFakeBaseLogger();
    const devLogger = createDevLogger(logger);

    devLogger.info('hello', { timestamp: true });
    devLogger.warn('careful');
    devLogger.warnOnce('once');
    devLogger.clearScreen('info');
    expect(devLogger.hasErrorLogged(new Error('x'))).toBe(false);

    expect(base.info).toHaveBeenCalledWith('hello', { timestamp: true });
    expect(base.warn).toHaveBeenCalledWith('careful', undefined);
    expect(base.warnOnce).toHaveBeenCalledWith('once', undefined);
    expect(base.clearScreen).toHaveBeenCalledWith('info');
    expect(base.hasErrorLogged).toHaveBeenCalledTimes(1);
  });

  it('delegates hasWarned reads and writes', () => {
    const { base, logger } = createFakeBaseLogger();
    const devLogger = createDevLogger(logger);

    devLogger.hasWarned = true;
    expect(base.hasWarned).toBe(true);

    base.hasWarned = false;
    expect(devLogger.hasWarned).toBe(false);
  });
});
