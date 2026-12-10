import DOMPurify from 'dompurify';

const MAX_SVG_BYTES = 200_000;

/** Sanitises agent-provided SVG with the same profile the file viewer trusts. */
export function sanitizeSvg(source: string): string | null {
  if (!source.trim() || source.length > MAX_SVG_BYTES) return null;
  if (!/<svg[\s>]/i.test(source)) return null;
  const clean = DOMPurify.sanitize(source, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_ATTR: ['xlink:href'],
    FORBID_TAGS: ['script', 'foreignObject'],
  });
  return /<svg[\s>]/i.test(clean) ? clean : null;
}

export function ChatSvg({ markup, label = 'Inline diagram' }: { markup: string; label?: string }) {
  return (
    <div
      role="img"
      aria-label={label}
      className="sa-chat-svg my-2 w-full max-w-[42rem] overflow-auto rounded-xl bg-[var(--bg-card)] px-3 py-2.5 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-h-[320px] [&_svg]:max-w-full"
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}
