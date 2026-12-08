import { useEffect, useState } from 'react';

/**
 * Whole seconds since the active run started. The value resets whenever a run
 * ends, so a new turn starts its timer at zero instead of inheriting the last
 * one. Timer text is decorative for assistive technology; the progress notice
 * hides it from the live region.
 */
export function useRunElapsedSeconds(active: boolean): number {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    if (!active) {
      setSeconds(0);
      return;
    }
    const startedAt = Date.now();
    setSeconds(0);
    const timer = window.setInterval(() => {
      setSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [active]);

  return seconds;
}
