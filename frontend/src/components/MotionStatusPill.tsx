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

interface MotionStatusPillProps {
  /** Opens Settings -> Appearance. Without it the pill stays a plain readout. */
  onOpenPreferences?: () => void;
}

/** Explains a muted motion preference in the footer.
 *
 * Rendering nothing when motion is on keeps the footer unchanged for most
 * machines. When the caller supplies `onOpenPreferences` the pill becomes the
 * shortcut to the switch that owns the preference. */
export const MotionStatusPill: React.FC<MotionStatusPillProps> = ({ onOpenPreferences }) => {
  const { motion, origin } = useMotionStatus();
  if (motion !== 'off') return null;

  const description = `Ambient animation is off (${ORIGIN_LABEL[origin]}) to keep the desktop window idle and the GPU cool.`;
  const className = [
    'flex items-center gap-1 px-2 py-0.5 rounded-full font-sans text-[10px] font-semibold tracking-wider',
    onOpenPreferences
      ? 'cursor-pointer transition-colors hover:border-[var(--color-primary)]/45 hover:text-[var(--text-main)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)]'
      : 'cursor-default',
  ].join(' ');
  const style: React.CSSProperties = {
    backgroundColor: 'color-mix(in srgb, var(--color-primary) 8%, transparent)',
    borderColor: 'color-mix(in srgb, var(--color-primary) 20%, transparent)',
    borderWidth: '1px',
    color: 'var(--text-muted)',
  };
  const content = (
    <>
      <ZapOff size={10} aria-hidden style={{ color: 'var(--color-primary)' }} />
      <span>Motion off</span>
    </>
  );

  if (!onOpenPreferences) {
    return (
      <span role="status" aria-label={description} title={description} className={className} style={style}>
        {content}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={onOpenPreferences}
      aria-label={`${description} Open appearance settings.`}
      title={`${description} Click to open appearance settings.`}
      className={className}
      style={style}
    >
      {content}
    </button>
  );
};
