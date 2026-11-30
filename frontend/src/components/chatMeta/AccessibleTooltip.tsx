import React, { cloneElement, useEffect, useId, useState } from 'react';

interface AccessibleTooltipProps {
  content: React.ReactNode;
  children: React.ReactElement;
}

interface TooltipTriggerProps {
  className?: string;
  tabIndex?: number;
  'aria-describedby'?: string;
}

const TRIGGER_FOCUS_CLASSES =
  'rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)]';

const TOOLTIP_CLASSES =
  'absolute left-1/2 bottom-full z-30 mb-1 w-max max-w-[320px] -translate-x-1/2 rounded-md border border-[var(--border-color)] bg-[var(--bg-card)] px-2 py-1 font-mono text-[11px] leading-relaxed text-[var(--text-main)] pointer-events-none transition-[opacity,transform] duration-[180ms] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none';

export function AccessibleTooltip({ content, children }: AccessibleTooltipProps) {
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    if (!open) {
      setRevealed(false);
      return;
    }
    if (typeof requestAnimationFrame !== 'function') {
      setRevealed(true);
      return;
    }
    const frame = requestAnimationFrame(() => setRevealed(true));
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  const trigger = cloneElement(children as React.ReactElement<TooltipTriggerProps>, {
    tabIndex: 0,
    'aria-describedby': open ? tooltipId : undefined,
    className: [children.props?.className, TRIGGER_FOCUS_CLASSES].filter(Boolean).join(' '),
  });

  return (
    <div
      className="relative inline-flex"
      onPointerEnter={() => setOpen(true)}
      onPointerLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {trigger}
      {open && (
        <span
          role="tooltip"
          id={tooltipId}
          className={`${TOOLTIP_CLASSES} ${revealed ? 'translate-y-0 opacity-100' : 'translate-y-0.5 opacity-0'}`}
        >
          {content}
        </span>
      )}
    </div>
  );
}
