import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchCoreStatus, type CoreStatus } from '../../services/coreStatus';

const NOT_READY_POLL_MS = 5_000;
const READY_POLL_MS = 20_000;

/**
 * One readiness source for the console. Polls the read-only status endpoint and
 * exposes the explicit start action; it never starts or stops anything by itself.
 */
export function useCoreStatus(ws: WebSocket | null): {
  status: CoreStatus | null;
  starting: boolean;
  startCore: () => void;
  refresh: () => void;
} {
  const [status, setStatus] = useState<CoreStatus | null>(null);
  const [starting, setStarting] = useState(false);
  const timerRef = useRef<number | null>(null);
  const disposedRef = useRef(false);
  const startingTimerRef = useRef<number | null>(null);

  const poll = useCallback(function pollOnce() {
    void fetchCoreStatus().then((next) => {
      if (disposedRef.current) return;
      if (next) setStatus(next);
      const delay = next?.ready ? READY_POLL_MS : NOT_READY_POLL_MS;
      timerRef.current = window.setTimeout(pollOnce, delay);
    });
  }, []);

  useEffect(() => {
    disposedRef.current = false;
    poll();
    return () => {
      disposedRef.current = true;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      if (startingTimerRef.current !== null) window.clearTimeout(startingTimerRef.current);
    };
  }, [poll]);

  const refresh = useCallback(() => {
    void fetchCoreStatus().then((next) => {
      if (!disposedRef.current && next) setStatus(next);
    });
  }, []);

  const startCore = useCallback(() => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    setStarting(true);
    ws.send(JSON.stringify({ type: 'core_start' }));
    // The success path is visible through the polled status; this only expires
    // a request that produced no transition at all.
    if (startingTimerRef.current !== null) window.clearTimeout(startingTimerRef.current);
    startingTimerRef.current = window.setTimeout(() => setStarting(false), 25_000);
  }, [ws]);

  return { status, starting, startCore, refresh };
}
