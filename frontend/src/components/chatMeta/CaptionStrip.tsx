import React from 'react';

const CAPTION_STRIP_CLASSES =
  'my-1 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-1 font-mono text-[11px] tabular-nums text-[var(--text-muted)]';

interface CaptionItemProps extends React.HTMLAttributes<HTMLSpanElement> {
  emphasis?: boolean;
}

export function CaptionStrip({ className = '', children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={`${CAPTION_STRIP_CLASSES} ${className}`.trim()}>
      {children}
    </div>
  );
}

export function CaptionItem({ emphasis = false, className = '', children, ...rest }: CaptionItemProps) {
  return (
    <span
      {...rest}
      className={`whitespace-nowrap ${emphasis ? 'text-[var(--text-main)]' : ''} ${className}`.trim()}
    >
      {children}
    </span>
  );
}
