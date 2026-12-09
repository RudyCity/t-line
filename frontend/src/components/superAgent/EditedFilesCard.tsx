import { useState } from 'react';
import { ChevronDown, ChevronRight, FileCode2 } from 'lucide-react';
import { editedFilesTotals, type EditedFile } from './editedFiles';

export interface EditedFilesCardProps {
  files: EditedFile[];
  onOpenDiff?: (filePath: string) => void;
}

/**
 * Per-turn receipt of every file the agent touched. Collapses to one line so a
 * long editing turn never turns into a wall of file rows; the rows open the
 * working-tree diff in a tab when the host provides a handler.
 */
export function EditedFilesCard({ files, onOpenDiff }: EditedFilesCardProps) {
  const [expanded, setExpanded] = useState(() => files.length <= 3);
  if (files.length === 0) return null;

  const totals = editedFilesTotals(files);

  return (
    <section
      aria-label="Edited files"
      className="sa-edited-files-card w-full max-w-[42rem] rounded-xl bg-[var(--bg-card)] px-2 py-1.5 font-mono text-[11px] text-[var(--text-main)]"
    >
      <button
        type="button"
        onClick={() => setExpanded(value => !value)}
        aria-expanded={expanded}
        aria-label={expanded ? 'Collapse edited files' : 'Expand edited files'}
        className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-overlay-hover)] hover:text-[var(--text-main)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-primary)] cursor-pointer">
        {expanded
          ? <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          : <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
        <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[var(--color-primary)]" aria-hidden="true" />
        <span className="font-sans font-medium">
          Edited {files.length} file{files.length === 1 ? '' : 's'}
        </span>
        {totals.hasKnownChurn && (
          <span className="ml-auto flex shrink-0 items-center gap-2 font-mono tabular-nums">
            {totals.additions > 0 && <span className="text-emerald-500">+{totals.additions}</span>}
            {totals.deletions > 0 && <span className="text-rose-500">&minus;{totals.deletions}</span>}
          </span>
        )}
      </button>

      {expanded && (
        <ul className="mt-1 space-y-0.5">
          {files.map(file => {
            const churn = (
              <span className="ml-auto flex shrink-0 items-center gap-2 font-mono tabular-nums">
                {file.additions !== null && <span className="text-emerald-500">+{file.additions}</span>}
                {file.deletions !== null && file.deletions > 0 && <span className="text-rose-500">&minus;{file.deletions}</span>}
              </span>
            );
            const label = (
              <>
                <span className="shrink-0 text-[var(--text-muted)]" aria-hidden="true">•</span>
                <span className="truncate text-[var(--text-main)]">{file.name}</span>
                {file.dir && <span className="truncate text-[var(--text-muted)]/80">{file.dir}</span>}
                {churn}
              </>
            );

            return (
              <li key={file.path}>
                {onOpenDiff ? (
                  <button
                    type="button"
                    onClick={() => onOpenDiff(file.path)}
                    aria-label={`Open diff for ${file.path}`}
                    title={`Open diff for ${file.path}`}
                    className="flex w-full items-center gap-2 rounded-md px-1 py-0.5 text-left transition-colors hover:bg-[var(--surface-overlay-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-primary)] cursor-pointer">
                    {label}
                  </button>
                ) : (
                  <div className="flex w-full items-center gap-2 px-1 py-0.5" title={file.path}>
                    {label}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
