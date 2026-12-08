/**
 * When a silently retried session init has to become visible.
 *
 * The bridge retries a failed or thrown `/api/init` with exponential backoff
 * because a cold Core legitimately rejects the first attempt. That retry used to
 * be silent for its whole lifetime, so a permanent failure (a thrown handler,
 * a rejecting Core) looked exactly like a slow start: no READY frame, no error
 * and an endless "waiting for the agent session" composer.
 *
 * The fourth consecutive failure is reported to the client once; retrying
 * continues, so a value that recovers late still reaches READY.
 */

export const INIT_FAILURE_NOTICE_THRESHOLD = 4;

export function shouldNoticeInitFailure(consecutiveFailures: number): boolean {
  return consecutiveFailures === INIT_FAILURE_NOTICE_THRESHOLD;
}
