import { useEffect, useMemo, useRef, useState } from 'react';
import { tauriInvoke } from './useBrowserRuntime';
import { FrameRateMeter } from '../../services/browserPreviewSettings';

export type BrowserPreviewStatus = 'unsupported' | 'idle' | 'live' | 'paused';

/**
 * Mirrors one verified browser target as JPEG frames for the assistant panel.
 *
 * This is a read-only mirror: no input is forwarded and nothing is written to
 * the page. Polling pauses whenever the surface is hidden, and the loop backs
 * off instead of hammering a browser that cannot produce frames while its
 * window is hidden. The measured frame rate is returned as honest live evidence.
 */
export function useBrowserPreview({
  enabled,
  profileId,
  generation,
  targetId,
  intervalMs = 550,
}: {
  enabled: boolean;
  profileId: string;
  generation: string;
  targetId: string;
  intervalMs?: number;
}): { frame: string | null; status: BrowserPreviewStatus; error: string; fps: number } {
  const invoke = useMemo(() => tauriInvoke(), []);
  const [frame, setFrame] = useState<string | null>(null);
  const [status, setStatus] = useState<BrowserPreviewStatus>(invoke ? 'idle' : 'unsupported');
  const [error, setError] = useState('');
  const [fps, setFps] = useState(0);
  const meterRef = useRef<FrameRateMeter | null>(null);
  if (!meterRef.current) meterRef.current = new FrameRateMeter();

  useEffect(() => {
    if (!invoke || !enabled || !profileId || !generation || !targetId) {
      if (!invoke) setStatus('unsupported');
      return;
    }
    let cancelled = false;
    let timer = 0;
    let failures = 0;

    const schedule = (delay: number) => {
      if (cancelled) return;
      timer = window.setTimeout(tick, delay);
    };

    const tick = async () => {
      if (cancelled) return;
      if (document.hidden) {
        setStatus(current => (current === 'live' ? 'paused' : current));
        schedule(1500);
        return;
      }
      try {
        const raw = await invoke('browser_screenshot', { profileId, generation, targetId });
        if (cancelled) return;
        if (typeof raw !== 'string' || raw.length < 128) throw new Error('Empty browser frame.');
        setFrame(`data:image/jpeg;base64,${raw}`);
        setStatus('live');
        setError('');
        const meter = meterRef.current;
        if (meter) {
          meter.record();
          setFps(meter.fps());
        }
        failures = 0;
        schedule(intervalMs);
      } catch (cause) {
        if (cancelled) return;
        failures += 1;
        setError(cause instanceof Error ? cause.message : String(cause));
        if (failures >= 2) setStatus('paused');
        schedule(Math.min(4000, intervalMs * (failures + 1)));
      }
    };

    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [invoke, enabled, profileId, generation, targetId, intervalMs]);

  return { frame, status, error, fps };
}
