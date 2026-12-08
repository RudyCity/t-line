import { describe, expect, it } from 'vitest';
import { coreRetryDelayMs, resolveCoreStatus, type CoreStatusInput } from '../src/superAgentCoreStatus';

const base: CoreStatusInput = {
  targetSelected: 'primary',
  autoStartAllowed: true,
  corePort: 7888,
  portState: 'free',
  initState: 'idle',
  failures: 0,
  now: 1_700_000_000_000,
  since: 1_700_000_000_000,
};

describe('Core readiness matrix', () => {
  it('reports a free port as absent and offers a start when the runtime owns the Core', () => {
    const status = resolveCoreStatus({ ...base, portState: 'free' });
    expect(status.phase).toBe('absent');
    expect(status.reasonCode).toBe('PORT_FREE');
    expect(status.ready).toBe(false);
    expect(status.message).toMatch(/not running/i);
  });

  it('refuses to offer a start for an externally supervised profile', () => {
    const status = resolveCoreStatus({ ...base, autoStartAllowed: false, portState: 'free' });
    expect(status.phase).toBe('absent');
    expect(status.reasonCode).toBe('PORT_REQUIRES_EXTERNAL_START');
    expect(status.message).toContain('7888');
  });

  it('never adopts an unverified listener', () => {
    const status = resolveCoreStatus({ ...base, portState: 'occupied' });
    expect(status.phase).toBe('error');
    expect(status.reasonCode).toBe('PORT_UNVERIFIED');
    expect(status.message).toMatch(/will not adopt or terminate/i);
  });

  it('reports an unreadable runtime target as unconfigured', () => {
    const status = resolveCoreStatus({ ...base, portState: 'unknown' });
    expect(status.phase).toBe('unconfigured');
    expect(status.reasonCode).toBe('TARGET_INVALID');
  });

  it('shows a bounded attempt and the next retry while the session is attaching', () => {
    const status = resolveCoreStatus({ ...base, portState: 'compatible', initState: 'retrying', failures: 2 });
    expect(status.phase).toBe('starting');
    expect(status.reasonCode).toBe('SESSION_INIT_RETRYING');
    expect(status.message).toContain('attempt 2');
    expect(status.nextRetryInMs).toBe(coreRetryDelayMs(2));
  });

  it('keeps a running Core with a failed attach as degraded, not absent', () => {
    const status = resolveCoreStatus({ ...base, portState: 'compatible', initState: 'failed', failures: 4 });
    expect(status.phase).toBe('degraded');
    expect(status.reasonCode).toBe('SESSION_INIT_FAILED');
    expect(status.message).toMatch(/Core is running/i);
  });

  it('treats a fresh connection to a verified Core as starting, then ready', () => {
    const starting = resolveCoreStatus({ ...base, portState: 'compatible', initState: 'idle' });
    expect(starting.phase).toBe('starting');
    expect(starting.ready).toBe(false);

    const ready = resolveCoreStatus({ ...base, portState: 'compatible', initState: 'ready' });
    expect(ready.phase).toBe('ready');
    expect(ready.reasonCode).toBe('CORE_READY');
    expect(ready.ready).toBe(true);
  });

  it('honours an explicit stop over every other signal', () => {
    const status = resolveCoreStatus({ ...base, portState: 'compatible', initState: 'ready', stopped: true });
    expect(status.phase).toBe('stopped');
    expect(status.ready).toBe(false);
  });

  it('caps the retry hint the same way the bridge caps its backoff', () => {
    expect(coreRetryDelayMs(0)).toBe(500);
    expect(coreRetryDelayMs(1)).toBe(1000);
    expect(coreRetryDelayMs(3)).toBe(4000);
    expect(coreRetryDelayMs(20)).toBe(30_000);
  });
});
