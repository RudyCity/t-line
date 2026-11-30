import { useEffect, useState } from 'react';
import { MOTION_CHANGE_EVENT, describeMotionOrigin, type MotionStatus } from '../utils/motionPreference';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** Read-only view of the motion preference: what it is and why. */
export function useMotionStatus(): MotionStatus {
  const [status, setStatus] = useState<MotionStatus>(describeMotionOrigin);

  useEffect(() => {
    const update = () => setStatus(describeMotionOrigin());
    update();

    window.addEventListener(MOTION_CHANGE_EVENT, update);
    const query = typeof window.matchMedia === 'function' ? window.matchMedia(REDUCED_MOTION_QUERY) : null;
    query?.addEventListener?.('change', update);

    return () => {
      window.removeEventListener(MOTION_CHANGE_EVENT, update);
      query?.removeEventListener?.('change', update);
    };
  }, []);

  return status;
}
