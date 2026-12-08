import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PENDING_SEND_MAX_RECOVERY_ATTEMPTS,
  PENDING_SEND_READY_TIMEOUT_MS,
  createPendingSendWatchdog,
} from '../superAgent/pendingSendWatchdog';

describe('pending send watchdog', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('forces a bounded number of recoveries while the prompt stays queued', () => {
    let pending = true;
    const onRecovery = vi.fn();
    const watchdog = createPendingSendWatchdog({
      isPending: () => pending,
      onRecovery,
      timeoutMs: 1000,
      maxAttempts: 3,
    });

    watchdog.arm();
    expect(onRecovery).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    expect(onRecovery).toHaveBeenCalledTimes(1);
    expect(onRecovery).toHaveBeenLastCalledWith(1);

    vi.advanceTimersByTime(1000);
    vi.advanceTimersByTime(1000);
    expect(onRecovery).toHaveBeenCalledTimes(3);

    // Terminal: a broken Core must not be reconnected forever.
    vi.advanceTimersByTime(60_000);
    expect(onRecovery).toHaveBeenCalledTimes(3);
  });

  it('stays silent when the prompt was delivered before the deadline', () => {
    let pending = true;
    const onRecovery = vi.fn();
    const watchdog = createPendingSendWatchdog({ isPending: () => pending, onRecovery, timeoutMs: 1000 });

    watchdog.arm();
    pending = false;
    vi.advanceTimersByTime(5000);

    expect(onRecovery).not.toHaveBeenCalled();
  });

  it('re-arms with a fresh budget for a newly queued prompt', () => {
    let pending = true;
    const onRecovery = vi.fn();
    const watchdog = createPendingSendWatchdog({ isPending: () => pending, onRecovery, timeoutMs: 1000, maxAttempts: 2 });

    watchdog.arm();
    vi.advanceTimersByTime(1000);
    vi.advanceTimersByTime(1000);
    expect(onRecovery).toHaveBeenCalledTimes(2);

    watchdog.arm();
    vi.advanceTimersByTime(1000);
    expect(onRecovery).toHaveBeenCalledTimes(3);
    expect(watchdog.attempts()).toBe(1);
  });

  it('cancel() disarms a watch that is no longer relevant', () => {
    const onRecovery = vi.fn();
    const watchdog = createPendingSendWatchdog({ isPending: () => true, onRecovery, timeoutMs: 1000 });

    watchdog.arm();
    watchdog.cancel();
    vi.advanceTimersByTime(10_000);

    expect(onRecovery).not.toHaveBeenCalled();
    expect(watchdog.attempts()).toBe(0);
  });

  it('defaults to a 20s budget with three attempts', () => {
    expect(PENDING_SEND_READY_TIMEOUT_MS).toBe(20_000);
    expect(PENDING_SEND_MAX_RECOVERY_ATTEMPTS).toBe(3);

    const onRecovery = vi.fn();
    const watchdog = createPendingSendWatchdog({ isPending: () => true, onRecovery });

    watchdog.arm();
    vi.advanceTimersByTime(PENDING_SEND_READY_TIMEOUT_MS - 1);
    expect(onRecovery).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onRecovery).toHaveBeenCalledTimes(1);
  });
});
