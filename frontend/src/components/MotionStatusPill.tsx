import React from 'react';
import { ZapOff } from 'lucide-react';
import { useMotionStatus } from '../hooks/useMotionStatus';
import type { MotionOrigin } from '../utils/motionPreference';

const ORIGIN_LABEL: Record<MotionOrigin, string> = {
  preference: 'saved preference',
  'reduced-motion': 'reduced motion',
  battery: 'running on battery',
  desktop: 'device default',
};

/** Explains a muted motion preference in the footer.
 *
 * Display-only: the switch itself lives in Settings -> Appearance. Rendering
 * nothing when motion is on keeps the footer unchanged for most machines. */
export const MotionStatusPill: React.FC = () => {
  const { motion, origin } = useMotionStatus();
  if (motion !== 'off') return null;

  const description = `Ambient animation is off (${ORIGIN_LABEL[origin]}) to keep the desktop window idle and the GPU cool.`;

  return (
    <span
      role="status"
      aria-label={description}
      title={description}
      className="flex items-center gap-1 px-2 py-0.5 rounded-full font-sans text-[10px] font-semibold tracking-wider cursor-default"
      style={{
        backgroundColor: 'color-mix(in srgb, var(--color-primary) 8%, transparent)',
        borderColor: 'color-mix(in srgb, var(--color-primary) 20%, transparent)',
        borderWidth: '1px',
        color: 'var(--text-muted)',
      }}
    >
      <ZapOff size={10} aria-hidden style={{ color: 'var(--color-primary)' }} />
      <span>Motion off</span>
    </span>
  );
};
