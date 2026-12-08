import { describe, expect, it } from 'vitest';
import { INIT_FAILURE_NOTICE_THRESHOLD, shouldNoticeInitFailure } from '../src/superAgentInitRetryPolicy';

describe('init retry notice policy', () => {
  it('stays quiet while a cold Core is still starting', () => {
    for (let failures = 1; failures < INIT_FAILURE_NOTICE_THRESHOLD; failures += 1) {
      expect(shouldNoticeInitFailure(failures)).toBe(false);
    }
  });

  it('surfaces a permanent failure exactly once', () => {
    expect(shouldNoticeInitFailure(INIT_FAILURE_NOTICE_THRESHOLD)).toBe(true);
    expect(shouldNoticeInitFailure(INIT_FAILURE_NOTICE_THRESHOLD + 1)).toBe(false);
    expect(shouldNoticeInitFailure(0)).toBe(false);
  });

  it('lands the notice after the bounded startup backoff', () => {
    // Backoff before the fourth attempt is 0.5s + 1s + 2s, so the notice appears
    // around 3.5s - past a cold start, before the user gives up.
    expect(INIT_FAILURE_NOTICE_THRESHOLD).toBe(4);
  });
});
