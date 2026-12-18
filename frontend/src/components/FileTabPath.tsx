import { FileTypeIcon } from './fileExplorer/fileTypeIcon';

export interface FileTabPathProps {
  filePath: string;
}

/** Extension-colored glyph plus the monospace path shown in every file-viewer
 * header (code, image, PDF, video, audio, binary and fallback previews). */
export function FileTabPath({ filePath }: FileTabPathProps) {
  return (
    <>
      <FileTypeIcon name={filePath} size={14} />
      <span className="text-xs font-mono text-[var(--text-muted)] truncate" title={filePath}>
        {filePath}
      </span>
    </>
  );
}
