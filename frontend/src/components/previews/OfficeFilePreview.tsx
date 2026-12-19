import { useEffect, useState } from 'react';
import { AlertTriangle, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { FileTabPath } from '../FileTabPath';

export interface OfficeFilePreviewProps {
  filePath: string;
  token: string;
  onReveal: () => void;
}

type PreviewState =
  | { status: 'loading' }
  | { status: 'ready'; url: string }
  | { status: 'error'; message: string; code?: string };

const CODE_HINTS: Record<string, string> = {
  office_unavailable:
    'No Microsoft Office, WPS Office or LibreOffice was detected on this client, so the document cannot be converted for preview.',
  conversion_timeout:
    'The office suite did not finish converting in time. Close any dialog it opened, then retry.',
  conversion_failed:
    'The office suite could not convert this document. It may be password protected, damaged, or blocked by a first-run dialog.'
};

/** Office documents are converted to PDF by the backend (installed Office/WPS or
 * LibreOffice) and rendered in the existing PDF viewer. */
export function OfficeFilePreview({ filePath, token, onReveal }: OfficeFilePreviewProps) {
  const [state, setState] = useState<PreviewState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setState({ status: 'loading' });

    const load = async () => {
      try {
        const response = await fetch(`/api/fs/office-preview?path=${encodeURIComponent(filePath)}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => ({}) as { error?: string; code?: string });
          if (cancelled) return;
          setState({
            status: 'error',
            message: payload.error || `The document could not be converted (HTTP ${response.status}).`,
            code: payload.code
          });
          return;
        }
        const blob = await response.blob();
        objectUrl = URL.createObjectURL(blob);
        if (!cancelled) setState({ status: 'ready', url: objectUrl });
      } catch (error) {
        if (!cancelled) {
          setState({
            status: 'error',
            message: error instanceof Error ? error.message : 'The conversion request failed.'
          });
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [filePath, token, attempt]);

  const hint = state.status === 'error' && state.code ? CODE_HINTS[state.code] : undefined;

  return (
    <div className="flex flex-col flex-1 w-full h-full bg-[var(--bg-main)] overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2 bg-[var(--bg-sidebar)]/80 border-b border-[var(--border-color)] shrink-0 min-h-[36px]">
        <div className="flex items-center gap-2 truncate min-w-0 mr-2">
          <FileTabPath filePath={filePath} />
        </div>
        <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
          <span className="text-[11px] text-[var(--text-muted)] font-medium hidden sm:inline">Office Document</span>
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

      <div className="flex-1 min-h-0 w-full overflow-hidden bg-[var(--bg-main)]">
        {state.status === 'ready' ? (
          <iframe src={state.url} className="w-full h-full border-none" title="Office document preview" />
        ) : state.status === 'loading' ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-3" role="status">
            <Loader2 size={20} className="animate-spin text-[var(--color-primary)]" />
            <p className="text-xs text-[var(--text-muted)]">Converting document for preview…</p>
          </div>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center" role="alert">
            <div className="p-3 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-500 mb-3">
              <AlertTriangle size={26} />
            </div>
            <h3 className="text-sm font-semibold text-[var(--text-main)] mb-1">Preview Unavailable</h3>
            <p className="text-xs text-[var(--text-muted)] max-w-md mb-2 leading-relaxed">{state.message}</p>
            {hint && <p className="text-xs text-[var(--text-muted)] max-w-md mb-2 leading-relaxed">{hint}</p>}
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
      </div>
    </div>
  );
}
