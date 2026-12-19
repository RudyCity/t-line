import { Wand2 } from 'lucide-react';
import { isFormattable } from './documentFormat';
import { getLanguageFromPath } from '../utils/fileType';

interface FormatDocumentButtonProps {
  filePath: string;
  monacoReady: boolean;
  formatter: {
    formatting: boolean;
    formatError: string | null;
    formatDocument: () => Promise<void>;
  };
}

/**
 * Toolbar entry point for the formatter. Errors surface next to the button
 * instead of a toast so the offending Prettier message stays readable in place.
 */
export function FormatDocumentButton({ filePath, monacoReady, formatter }: FormatDocumentButtonProps) {
  if (!monacoReady || !isFormattable(getLanguageFromPath(filePath))) return null;

  const { formatting, formatError, formatDocument } = formatter;
  return (
    <>
      {formatError && (
        <span
          role="status"
          title={formatError}
          className="max-w-[200px] truncate text-[10px] font-semibold text-amber-400"
        >
          {formatError}
        </span>
      )}
      <button
        type="button"
        onClick={() => void formatDocument()}
        disabled={formatting}
        aria-label="Format document"
        title="Format document (Shift+Alt+F)"
        className="flex items-center gap-1 rounded border border-[var(--border-color)] bg-[var(--bg-card)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--surface-overlay-hover)] transition-colors duration-150 cursor-pointer disabled:cursor-default disabled:opacity-60"
      >
        <Wand2 size={11} className={formatting ? 'animate-spin' : undefined} />
        <span>Format</span>
      </button>
    </>
  );
}
