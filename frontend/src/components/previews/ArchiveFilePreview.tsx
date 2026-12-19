import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ExternalLink, FileArchive, Folder, Loader2, RefreshCw } from 'lucide-react';
import { FileTabPath } from '../FileTabPath';

export interface ArchiveFilePreviewProps {
  filePath: string;
  token: string;
  onReveal: () => void;
}

interface ArchiveEntry {
  name: string;
  size: number | null;
  packed: number | null;
  isDir: boolean;
}

interface ArchiveListing {
  format: 'zip' | 'rar';
  truncated: boolean;
  entries: ArchiveEntry[];
}

type ListState =
  | { status: 'loading' }
  | { status: 'ready'; listing: ArchiveListing }
  | { status: 'error'; message: string; code?: string };

type EntryState =
  | { status: 'idle' }
  | { status: 'loading'; name: string }
  | { status: 'text'; name: string; text: string; truncated: boolean }
  | { status: 'image'; name: string; url: string }
  | { status: 'meta'; name: string; message: string }
  | { status: 'error'; name: string; message: string };

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg'];
const TEXT_EXTENSIONS = [
  'txt', 'md', 'markdown', 'json', 'jsonc', 'xml', 'html', 'htm', 'css', 'scss', 'js', 'mjs', 'cjs',
  'ts', 'tsx', 'jsx', 'py', 'rb', 'rs', 'go', 'java', 'c', 'h', 'cpp', 'sh', 'ps1', 'bat', 'yml',
  'yaml', 'toml', 'ini', 'cfg', 'conf', 'sql', 'graphql', 'csv', 'tsv', 'log', 'env', 'gitignore'
];

const extensionOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';

function formatBytes(value: number | null): string {
  if (value === null) return '—';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

/** Lists ZIP/RAR contents and previews one entry at a time. Entries are read into
 * memory by the backend; nothing is extracted to disk. */
export function ArchiveFilePreview({ filePath, token, onReveal }: ArchiveFilePreviewProps) {
  const [state, setState] = useState<ListState>({ status: 'loading' });
  const [entry, setEntry] = useState<EntryState>({ status: 'idle' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    setEntry({ status: 'idle' });

    const load = async () => {
      try {
        const response = await fetch(`/api/fs/archive/list?path=${encodeURIComponent(filePath)}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        const payload = await response.json().catch(() => ({}));
        if (cancelled) return;
        if (!response.ok) {
          setState({
            status: 'error',
            message: payload.error || `The archive could not be read (HTTP ${response.status}).`,
            code: payload.code
          });
          return;
        }
        setState({ status: 'ready', listing: payload as ArchiveListing });
      } catch (error) {
        if (!cancelled) {
          setState({
            status: 'error',
            message: error instanceof Error ? error.message : 'The archive request failed.'
          });
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [filePath, token, attempt]);

  const objectUrl = entry.status === 'image' ? entry.url : null;
  useEffect(() => {
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [objectUrl]);

  const openEntry = async (name: string) => {
    const extension = extensionOf(name);
    setEntry({ status: 'loading', name });
    try {
      const response = await fetch(
        `/api/fs/archive/read?path=${encodeURIComponent(filePath)}&entry=${encodeURIComponent(name)}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        setEntry({ status: 'error', name, message: payload.error || `Entry could not be read (HTTP ${response.status}).` });
        return;
      }
      if (IMAGE_EXTENSIONS.includes(extension)) {
        const blob = await response.blob();
        setEntry({ status: 'image', name, url: URL.createObjectURL(blob) });
        return;
      }
      if (TEXT_EXTENSIONS.includes(extension)) {
        const text = await response.text();
        setEntry({ status: 'text', name, text: text.slice(0, 200_000), truncated: text.length > 200_000 });
        return;
      }
      setEntry({
        status: 'meta',
        name,
        message: `Binary entry (${extension || 'no extension'}). Only text and image entries can be previewed here.`
      });
    } catch (error) {
      setEntry({
        status: 'error',
        name,
        message: error instanceof Error ? error.message : 'The entry request failed.'
      });
    }
  };

  const entries = useMemo(
    () => (state.status === 'ready' ? state.listing.entries : []),
    [state]
  );

  const toolMissing = state.status === 'error' && state.code === 'archive_tool_unavailable';

  return (
    <div className="flex flex-col flex-1 w-full h-full bg-[var(--bg-main)] overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2 bg-[var(--bg-sidebar)]/80 border-b border-[var(--border-color)] shrink-0 min-h-[36px]">
        <div className="flex items-center gap-2 truncate min-w-0 mr-2">
          <FileTabPath filePath={filePath} />
        </div>
        <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
          {state.status === 'ready' && (
            <span className="text-[11px] text-[var(--text-muted)]">
              {state.listing.format.toUpperCase()} · {entries.length} {entries.length === 1 ? 'entry' : 'entries'}
            </span>
          )}
          {state.status === 'error' && (
            <button
              type="button"
              onClick={() => setAttempt(value => value + 1)}
              className="flex items-center gap-1 rounded border border-[var(--border-color)] bg-[var(--bg-card)] px-2 py-0.5 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--surface-overlay-hover)] transition-colors cursor-pointer"
            >
              <RefreshCw size={11} />
              <span>Retry</span>
            </button>
          )}
        </div>
      </div>

      {state.status === 'loading' && (
        <div className="flex-1 flex flex-col items-center justify-center gap-3" role="status">
          <Loader2 size={20} className="animate-spin text-[var(--color-primary)]" />
          <p className="text-xs text-[var(--text-muted)]">Opening archive…</p>
        </div>
      )}

      {state.status === 'error' && (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center" role="alert">
          <div className="p-3 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-500 mb-3">
            <AlertTriangle size={26} />
          </div>
          <h3 className="text-sm font-semibold text-[var(--text-main)] mb-1">Archive Unavailable</h3>
          <p className="text-xs text-[var(--text-muted)] max-w-md mb-2 leading-relaxed">{state.message}</p>
          {toolMissing && (
            <p className="text-xs text-[var(--text-muted)] max-w-md mb-2 leading-relaxed">
              Install WinRAR or 7-Zip on this client, then retry. ZIP, TAR and GZIP archives need no extra tool.
            </p>
          )}
          <button
            type="button"
            onClick={onReveal}
            className="mt-2 flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--accent-primary)] text-white text-xs font-medium hover:opacity-90 transition-opacity cursor-pointer"
          >
            <ExternalLink size={13} />
            <span>Open in Explorer</span>
          </button>
        </div>
      )}

      {state.status === 'ready' && (
        <div className="flex-1 min-h-0 flex">
          <div className="w-64 shrink-0 border-r border-[var(--border-color)] overflow-y-auto" aria-label="Archive entries">
            {state.listing.truncated && (
              <p className="px-3 py-2 text-[10px] text-[var(--text-muted)] border-b border-[var(--border-color)]">
                Showing the first 5000 entries.
              </p>
            )}
            {entries.length === 0 ? (
              <p className="px-3 py-3 text-[11px] text-[var(--text-muted)]">This archive is empty.</p>
            ) : (
              entries.map(item => {
                const isActive = entry.status !== 'idle' && 'name' in entry && entry.name === item.name;
                return (
                  <button
                    key={item.name}
                    type="button"
                    disabled={item.isDir}
                    onClick={() => void openEntry(item.name)}
                    title={item.name}
                    className={`w-full flex items-center gap-1.5 px-3 py-1.5 text-left text-[11px] transition-colors ${
                      isActive
                        ? 'bg-[var(--color-primary-glow)] text-[var(--color-primary)]'
                        : 'text-[var(--text-main)] hover:bg-[var(--surface-overlay-hover)]'
                    } ${item.isDir ? 'cursor-default' : 'cursor-pointer'}`}
                  >
                    {item.isDir ? <Folder size={12} className="shrink-0" /> : <FileArchive size={12} className="shrink-0" />}
                    <span className="truncate flex-1">{item.name}</span>
                    <span className="text-[10px] text-[var(--text-muted)] shrink-0">{formatBytes(item.size)}</span>
                  </button>
                );
              })
            )}
          </div>

          <div className="flex-1 min-w-0 overflow-auto bg-[var(--bg-main)]">
            {entry.status === 'idle' && (
              <div className="h-full flex items-center justify-center p-8 text-center">
                <p className="text-xs text-[var(--text-muted)]">Select an entry to preview its contents.</p>
              </div>
            )}
            {entry.status === 'loading' && (
              <div className="h-full flex flex-col items-center justify-center gap-3" role="status">
                <Loader2 size={18} className="animate-spin text-[var(--color-primary)]" />
                <p className="text-xs text-[var(--text-muted)]">Reading {entry.name}…</p>
              </div>
            )}
            {entry.status === 'error' && (
              <div className="p-4 text-xs text-amber-500" role="alert">{entry.message}</div>
            )}
            {entry.status === 'text' && (
              <pre className="p-4 text-[12px] font-mono text-[var(--text-main)] whitespace-pre-wrap break-words">
                {entry.text}
                {entry.truncated && '\n\n… preview truncated at 200k characters'}
              </pre>
            )}
            {entry.status === 'image' && (
              <div className="p-4 flex items-center justify-center">
                <img src={entry.url} alt={entry.name} className="max-w-full max-h-[70vh] object-contain" />
              </div>
            )}
            {entry.status === 'meta' && (
              <div className="p-4 text-xs text-[var(--text-muted)]">{entry.message}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
