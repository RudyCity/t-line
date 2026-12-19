import type { ReactNode } from 'react';
import { File } from 'lucide-react';
import { FileTabPath } from '../FileTabPath';

export interface BinaryFilePreviewProps {
  filePath: string;
  onReveal: () => void;
  actions?: ReactNode;
}

/** Shown for formats the viewer cannot render in place. */
export function BinaryFilePreview({ filePath, onReveal, actions }: BinaryFilePreviewProps) {
  return (
    <div className="flex flex-col flex-1 w-full h-full bg-[var(--bg-main)] overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2 bg-[var(--bg-sidebar)]/80 border-b border-[var(--border-color)] shrink-0 min-h-[36px]">
        <div className="flex items-center gap-2 truncate min-w-0 mr-2">
          <FileTabPath filePath={filePath} />
        </div>
        {actions}
      </div>

      <div className="flex-1 flex flex-col items-center justify-center p-8 bg-[var(--bg-main)] text-center">
        <div className="p-4 rounded-full bg-[var(--bg-card)] border border-[var(--border-color)] text-[var(--text-muted)] mb-4">
          <File size={32} />
        </div>
        <h3 className="text-sm font-semibold text-[var(--text-main)] mb-1">Binary File Not Supported</h3>
        <p className="text-xs text-[var(--text-muted)] max-w-sm mb-6 leading-relaxed">
          This file cannot be displayed in the editor because it is a binary file or has an unsupported format.
        </p>
        <button
          type="button"
          onClick={onReveal}
          className="px-4 py-2 bg-[var(--accent-primary)] hover:opacity-90 text-white text-xs font-medium rounded-md transition-opacity duration-150 cursor-pointer"
        >
          Reveal in Explorer
        </button>
      </div>
    </div>
  );
}
