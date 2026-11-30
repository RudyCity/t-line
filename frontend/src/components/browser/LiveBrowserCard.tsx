import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, ChevronDown, ChevronRight, Globe, MousePointerClick, TriangleAlert } from 'lucide-react';
import { useBrowserPresence } from '../../hooks/useBrowserPresence';
import { browserTabChannel } from '../../services/browserTabChannel';
import { useBrowserPreview } from './useBrowserPreview';
import { useChatBrowserDock } from './useChatBrowserDock';

type PreviewMode = 'mirror' | 'native';

const COLLAPSED_KEY = 'tline-live-browser-collapsed';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Assistant-panel surface for the embedded real browser.
 *
 * Two deliberate modes, because the native browser owns its own window:
 * - Mirror: read-only JPEG frames, safe while the browser stays in its tab.
 * - Native: the real window is re-hosted over this panel's viewport, fully
 *   interactive, and handed back the moment the card leaves the screen.
 *
 * Both modes stay honest about attachment: the card never claims an agent is
 * driving the page unless a verified CDP claim exists.
 */
export default function LiveBrowserCard() {
  const presences = useBrowserPresence();
  const [mode, setMode] = useState<PreviewMode>('mirror');
  const [collapsed, setCollapsed] = useState<boolean>(readCollapsed);
  const viewportRef = useRef<HTMLDivElement>(null);

  const entries = useMemo(
    () => Array.from(presences.values()).sort((left, right) => right.updatedAt - left.updatedAt),
    [presences],
  );
  const active = useMemo(
    () => entries.find(entry => entry.claim !== null) ?? entries[0] ?? null,
    [entries],
  );
  const attached = active?.claim ?? null;
  const canNative = active?.docked === true && Boolean(active?.generation);
  const needsTarget = Boolean(active?.targetId);

  const mirrorEnabled = mode === 'mirror' && !collapsed && Boolean(active) && needsTarget;
  const { frame, status, error } = useBrowserPreview({
    enabled: mirrorEnabled,
    profileId: active?.profileId ?? '',
    generation: active?.generation ?? '',
    targetId: active?.targetId ?? '',
  });
  const nativeActive = useChatBrowserDock({
    enabled: mode === 'native' && !collapsed && canNative,
    profileId: active?.profileId ?? '',
    generation: active?.generation ?? '',
    viewportRef,
  });

  // A verified attachment is the moment this surface becomes worth attention.
  useEffect(() => {
    if (attached) setCollapsed(false);
  }, [attached?.agentId]);

  useEffect(() => {
    if (mode === 'native' && !canNative) setMode('mirror');
  }, [mode, canNative]);

  const toggleCollapsed = useCallback(() => {
    setCollapsed(current => {
      const next = !current;
      try {
        localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        /* storage may be unavailable in hardened embeds */
      }
      return next;
    });
  }, []);

  const focusTab = useCallback(() => {
    if (!active) return;
    setMode('mirror');
    browserTabChannel.emitAction({ type: 'focus_tab', tabId: active.tabId });
  }, [active]);

  if (!active) return null;

  const modeLabel = mode === 'native'
    ? (nativeActive ? 'Native · interactive' : 'Native · unavailable')
    : status === 'live' ? 'Mirror · live' : status === 'paused' ? 'Mirror · paused' : 'Mirror · loading';
  const badgeLabel = attached
    ? `${attached.agentId} · ${attached.mode}`
    : 'No agent attached';

  return (
    <section
      aria-label="Live browser"
      data-live-browser-card
      className="shrink-0 border-b border-[var(--border-color)] bg-[var(--bg-sidebar)]"
    >
      <div className="flex flex-wrap items-center gap-2 px-4 py-2">
        <Globe size={12} className="text-[var(--color-primary)]" aria-hidden />
        <span className="text-[11px] font-medium text-[var(--text-main)]">Live browser</span>
        <span
          aria-live="polite"
          className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border-color)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]"
        >
          {attached && <span className="tab-agent-dot text-[var(--color-primary)]" aria-hidden />}
          <span className="truncate max-w-[220px]">{badgeLabel}</span>
        </span>
        <span className="flex-1" />
        <div
          role="group"
          aria-label="Preview mode"
          className="inline-flex items-center overflow-hidden rounded-[6px] border border-[var(--border-color)]"
        >
          <button
            type="button"
            aria-pressed={mode === 'mirror'}
            onClick={() => setMode('mirror')}
            className={`inline-flex h-6 items-center gap-1 px-2 text-[10px] transition-colors duration-200 motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)] ${
              mode === 'mirror'
                ? 'bg-[var(--bg-card)] text-[var(--text-main)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
          >
            Mirror
          </button>
          <button
            type="button"
            aria-pressed={mode === 'native'}
            onClick={() => { setMode('native'); }}
            disabled={!canNative}
            title={canNative ? 'Host the real browser window in this panel' : 'Only a docked desktop browser can be hosted here'}
            className={`inline-flex h-6 items-center gap-1 border-l border-[var(--border-color)] px-2 text-[10px] transition-colors duration-200 motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)] disabled:opacity-40 ${
              mode === 'native'
                ? 'bg-[var(--bg-card)] text-[var(--text-main)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
          >
            Native
          </button>
        </div>
        <button
          type="button"
          onClick={focusTab}
          className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-[var(--color-primary)] px-2 text-[10px] text-[var(--color-primary)] transition-colors duration-200 hover:bg-[var(--color-primary)] hover:text-[var(--bg-main)] active:scale-[0.975] motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)]"
          title="Open the browser tab that owns this window"
        >
          <MousePointerClick size={11} aria-hidden /> Open tab
        </button>
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand live browser' : 'Collapse live browser'}
          className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-muted)] transition-colors duration-200 hover:text-[var(--text-main)] active:scale-[0.975] motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)]"
        >
          {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
        </button>
      </div>

      {!collapsed && (
        <div
          ref={viewportRef}
          data-live-browser-viewport
          className="relative mx-4 mb-2 h-52 overflow-hidden rounded-[6px] border border-[var(--border-color)] bg-[var(--bg-main)]"
        >
          {mode === 'native' && nativeActive ? (
            <p className="flex h-full items-center justify-center px-4 text-center text-[10px] text-[var(--text-muted)]">
              The real browser window is hosted in this panel. Hand it back with “Open tab”.
            </p>
          ) : mode === 'native' ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
              <TriangleAlert size={16} className="text-[var(--color-warning)]" aria-hidden />
              <p className="text-[11px] text-[var(--text-main)]">Native hosting is unavailable for this tab.</p>
              <p className="max-w-md text-[10px] text-[var(--text-muted)]">Switch to Mirror, or dock the browser in its own tab first.</p>
            </div>
          ) : frame ? (
            <img
              src={frame}
              alt={`Live preview of ${active.title || active.url || 'the attached browser tab'}`}
              className="h-full w-full object-contain"
              draggable={false}
            />
          ) : !needsTarget ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
              <Bot size={16} className="text-[var(--text-muted)]" aria-hidden />
              <p className="text-[11px] text-[var(--text-main)]">Waiting for an agent to claim this tab.</p>
              <p className="max-w-md text-[10px] text-[var(--text-muted)]">Use “Connect agent” in the browser tab to hand this exact target over.</p>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center" aria-busy={status === 'idle'}>
              {status === 'unsupported' ? (
                <>
                  <TriangleAlert size={16} className="text-[var(--color-warning)]" aria-hidden />
                  <p className="text-[11px] text-[var(--text-main)]">The desktop build is required for a live mirror.</p>
                </>
              ) : status === 'paused' ? (
                <>
                  <TriangleAlert size={16} className="text-[var(--color-warning)]" aria-hidden />
                  <p className="text-[11px] text-[var(--text-main)]">Mirror paused.</p>
                  <p className="max-w-md truncate text-[10px] text-[var(--text-muted)]" title={error || undefined}>
                    {error || 'The browser window is not producing frames right now.'}
                  </p>
                </>
              ) : (
                <>
                  <Bot size={16} className="text-[var(--text-muted)]" aria-hidden />
                  <p className="text-[11px] text-[var(--text-muted)]">Capturing the first frame…</p>
                </>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-2 px-4 pb-2 font-mono text-[10px] text-[var(--text-muted)]">
        <span className="truncate" title={active.url || undefined}>{active.url || 'No navigation yet'}</span>
        <span className="flex-1" />
        <span className="tabular-nums shrink-0">{modeLabel}</span>
      </div>
    </section>
  );
}
