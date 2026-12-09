import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileImage, X } from 'lucide-react';

type ImageSource =
  | { kind: 'remote'; url: string }
  | { kind: 'file'; path: string };

/** Remote URLs render inline; local paths become a chip that opens the file tab. */
export function classifyImageUrl(raw: string): ImageSource | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^(https?:\/\/|data:image\/)/i.test(value)) return { kind: 'remote', url: value };

  const stripped = value.startsWith('file:///')
    ? value.slice(8)
    : value.startsWith('file://')
      ? value.slice(7)
      : value;
  const withoutLeadingSlash = /^\/[a-zA-Z]:/.test(stripped) ? stripped.slice(1) : stripped;
  try {
    return { kind: 'file', path: decodeURIComponent(withoutLeadingSlash) };
  } catch {
    return { kind: 'file', path: withoutLeadingSlash };
  }
}

export interface ChatImageProps {
  alt: string;
  url: string;
  onOpenFile?: (filePath: string, fileName?: string) => void;
}

export function ChatImage({ alt, url, onOpenFile }: ChatImageProps) {
  const source = classifyImageUrl(url);
  const [preview, setPreview] = useState(false);

  useEffect(() => {
    if (!preview) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPreview(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [preview]);

  if (!source) return null;

  if (source.kind === 'file') {
    const fileName = source.path.split(/[/\\]/).pop() || source.path;
    const label = alt || fileName;
    if (!onOpenFile) {
      return (
        <span className="my-1 inline-flex items-center gap-1.5 rounded-md bg-[var(--bg-card)] px-2 py-1 font-mono text-[10px] text-[var(--text-muted)]">
          <FileImage className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {label}
        </span>
      );
    }
    return (
      <button
        type="button"
        onClick={() => onOpenFile(source.path, label)}
        title={`Open ${source.path}`}
        className="my-1 inline-flex items-center gap-1.5 rounded-md bg-[var(--bg-card)] px-2 py-1 font-mono text-[10px] text-[var(--text-main)] transition-colors hover:bg-[var(--surface-overlay-hover)] hover:text-[var(--color-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-primary)] cursor-pointer">
        <FileImage className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {label}
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setPreview(true)}
        aria-label={`Open image preview: ${alt || 'image'}`}
        className="my-1 inline-flex max-w-full rounded-lg align-middle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)] cursor-zoom-in">
        <img
          src={source.url}
          alt={alt}
          loading="lazy"
          className="max-h-64 max-w-full rounded-lg object-contain"
        />
      </button>

      {preview && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label={alt ? `Image preview: ${alt}` : 'Image preview'}
          onClick={() => setPreview(false)}
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 p-6 backdrop-blur-[2px]">
          <button
            type="button"
            autoFocus
            onClick={() => setPreview(false)}
            aria-label="Close image preview"
            className="absolute right-4 top-4 rounded-full bg-[var(--bg-card)] p-1.5 text-[var(--text-main)] transition-colors hover:text-[var(--color-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)] cursor-pointer">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
          <img
            src={source.url}
            alt={alt}
            onClick={event => event.stopPropagation()}
            className="max-h-full max-w-full rounded-xl object-contain"
          />
        </div>,
        document.body,
      )}
    </>
  );
}
