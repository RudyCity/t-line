import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Check, Film, LayoutTemplate, MoreHorizontal, Rows, Tv } from 'lucide-react';
import type {
  StudioProject,
  StudioQueueRecovery,
  StudioSchedulerStatus,
  StudioStorageStatus,
  StudioSupervisorStatus,
} from '../../services/studioApi';
import {
  studioRenderSizeOption,
  studioRenderSizeOptions,
  type StudioRenderSizeId,
} from '../../services/studioRenderSizes';

type LayoutPreset = 'default' | 'cinema' | 'timeline';

interface Props {
  project: StudioProject | null;
  supervisor: StudioSupervisorStatus | null;
  scheduler: StudioSchedulerStatus | null;
  queueRecovery: StudioQueueRecovery | null;
  storage: StudioStorageStatus | null;
  busy: boolean;
  supervisedRender: boolean;
  layoutPreset?: LayoutPreset;
  onLayoutPreset?: (preset: LayoutPreset) => void;
  onToggleSupervisedRender: (value: boolean) => void;
  renderSize: StudioRenderSizeId;
  onChangeRenderSize: (size: StudioRenderSizeId) => void;
  onRender: () => void;
}

const item =
  'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[10px] leading-4 transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-cyan-400 disabled:opacity-40 disabled:pointer-events-none';
const sizeItem =
  'flex flex-col items-start gap-0.5 rounded border px-2 py-1 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-cyan-400 disabled:opacity-40 disabled:pointer-events-none';
const primaryItem =
  'mt-1 flex w-full items-center justify-center gap-1.5 rounded-md bg-gradient-to-r from-teal-400 to-cyan-400 px-2 py-1.5 text-[10px] leading-4 font-bold text-zinc-950 transition-all hover:brightness-110 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 disabled:pointer-events-none';
const sectionLabel =
  'px-2 pb-1 pt-1.5 text-[9px] font-semibold uppercase tracking-[0.08em] text-zinc-500';

const LAYOUTS: Array<{ id: LayoutPreset; label: string; hint: string; icon: typeof LayoutTemplate }> = [
  { id: 'default', label: 'Standard', hint: 'Balanced editor', icon: LayoutTemplate },
  { id: 'cinema', label: 'Cinema', hint: 'Maximize the canvas', icon: Tv },
  { id: 'timeline', label: 'Timeline', hint: 'Expand the NLE dock', icon: Rows },
];

const supervisorLabel = (supervisor: StudioSupervisorStatus) =>
  supervisor.leader === 'claimed_unverified'
    ? 'claim present (unverified)'
    : supervisor.leader === 'free'
    ? 'not running'
    : 'unsafe claim';

/**
 * Overflow menu for the Studio top bar. Only navigation stays in the header;
 * the render size, the render action, the workspace layout, the opt-in FIFO
 * supervisor and the read-only queue/storage diagnostics live here so the
 * action row never wraps.
 */
export function StudioHeaderMenu({
  project,
  supervisor,
  scheduler,
  queueRecovery,
  storage,
  busy,
  supervisedRender,
  layoutPreset,
  onLayoutPreset,
  onToggleSupervisedRender,
  renderSize,
  onChangeRenderSize,
  onRender,
}: Props) {
  const [open, setOpen] = useState(false);
  const recoveryAlertId = `${useId()}-recovery`;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const close = (restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onWindowBlur = () => setOpen(false);
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [open]);

  // Focus the checked size so arrow keys work immediately; keyboard users never
  // have to tab through the header again after opening the menu.
  useLayoutEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;
    const items = [...panel.querySelectorAll<HTMLElement>('[data-menu-item="true"]:not(:disabled)')];
    const active = items.find(node => node.getAttribute('aria-checked') === 'true') ?? items[0];
    // With every action disabled the panel itself holds focus so Escape still works.
    (active ?? panel).focus({ preventScroll: true });
  }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      close();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const panel = panelRef.current;
    if (!panel) return;
    const items = [...panel.querySelectorAll<HTMLElement>('[data-menu-item="true"]:not(:disabled)')];
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
        ? items.length - 1
        : event.key === 'ArrowDown'
        ? (index + 1 + items.length) % items.length
        : (index - 1 + items.length) % items.length;
    items[next].focus({ preventScroll: true });
  };

  const aspect = project?.composition ?? null;
  const sizeOptions = studioRenderSizeOptions(aspect);
  const selected = studioRenderSizeOption(renderSize, aspect);
  const recoveryActive = Boolean(queueRecovery && (queueRecovery.eligible > 0 || queueRecovery.blocked > 0));

  const statusRows: Array<{ id: string; label: string; value: string; title: string; warn?: boolean }> = [];
  if (supervisor) {
    statusRows.push({
      id: 'supervisor',
      label: 'FIFO',
      value: `${supervisor.queuedSupervised} queued · ${supervisorLabel(supervisor)}`,
      title: 'Opt-in FIFO supervisor is a separate SuperAgent process; this status never starts one',
    });
  }
  if (scheduler) {
    statusRows.push({
      id: 'queue',
      label: 'Queue',
      value: `${scheduler.queued}/${scheduler.queueLimit} queued · ${
        scheduler.slots.filter(item => item.state === 'claimed_unverified').length
      }/${scheduler.maxConcurrentRenders} rendering`,
      title: 'Workspace render queue and rendering capacity',
    });
  }
  if (queueRecovery) {
    statusRows.push({
      id: 'recovery',
      label: 'Recovery',
      value: `${queueRecovery.eligible} eligible · ${queueRecovery.blocked} blocked`,
      title: 'Read-only recovery diagnosis. Use the SuperAgent CLI and inspect worker identity before any queued job redispatch.',
      warn: recoveryActive,
    });
  }
  if (storage) {
    statusRows.push({
      id: 'storage',
      label: 'Storage',
      value: `${storage.jobs.total} jobs · ${(storage.completedArtifactBytes / (1024 * 1024)).toFixed(1)} MB · ${
        storage.maintenance.candidates
      } stale`,
      title: 'Read-only workspace render storage; existing completed exports are preserved',
    });
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        className={
          'relative inline-flex h-[26px] w-[26px] items-center justify-center rounded-md border border-[#2a2d3d] bg-[#1a1d28] text-zinc-300 transition-all hover:border-cyan-500/50 hover:bg-[#232736] hover:text-white focus-visible:outline-2 focus-visible:outline-cyan-400 ' +
          (open ? 'border-cyan-500/50 bg-[#232736] text-white' : '')
        }
        aria-label="More Studio options"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-describedby={recoveryActive ? recoveryAlertId : undefined}
        title="Render, layout, supervisor and workspace diagnostics"
        onClick={() => (open ? close() : setOpen(true))}
      >
        <MoreHorizontal size={13} />
        {recoveryActive && (
          <span
            aria-hidden="true"
            className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-400"
          />
        )}
      </button>
      {recoveryActive && (
        <span id={recoveryAlertId} className="sr-only">
          Queue recovery needs attention
        </span>
      )}

      {open && (
        <div
          ref={panelRef}
          role="menu"
          aria-label="Studio options"
          tabIndex={-1}
          onKeyDown={onKeyDown}
          className="absolute right-0 top-[calc(100%+6px)] z-50 max-h-[calc(100vh-48px)] w-72 overflow-y-auto overscroll-contain rounded-lg border border-[#2a2d3d] bg-[#12141c] p-1.5 shadow-lg shadow-black/40"
        >
          <p className={sectionLabel}>
            Export{project ? ` · ${selected.width}×${selected.height}` : ''}
          </p>
          <div role="group" aria-label="Render size" className="grid grid-cols-2 gap-0.5 px-0.5">
            {sizeOptions.map(option => {
              const active = option.id === renderSize;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  data-menu-item="true"
                  disabled={busy || !option.available}
                  title={option.available ? `${option.label} · ${option.detail}` : option.reason}
                  onClick={() => onChangeRenderSize(option.id)}
                  className={
                    sizeItem +
                    (active
                      ? ' border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
                      : ' border-transparent text-zinc-300 hover:bg-[#1c2030]')
                  }
                >
                  <span className="flex w-full items-center gap-1 text-[10px] leading-4 font-medium">
                    {option.id}
                    {active && <Check size={10} className="ml-auto text-cyan-300" />}
                  </span>
                  <span className="font-mono text-[9px] tabular-nums text-zinc-500">
                    {option.width}×{option.height}
                  </span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            role="menuitem"
            data-menu-item="true"
            disabled={!project || busy}
            title="Render the open project to an MP4 at the selected size"
            onClick={() => {
              onRender();
              close();
            }}
            className={primaryItem}
          >
            <Film size={11} className="stroke-[2.5]" />
            <span>Render MP4</span>
          </button>

          <div className="my-1 h-px bg-[#242838]" />

          <p className={sectionLabel}>Layout</p>
          <div role="group" aria-label="Workspace layout">
            {LAYOUTS.map(layout => {
              const Icon = layout.icon;
              const active = layoutPreset === layout.id;
              return (
                <button
                  key={layout.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  data-menu-item="true"
                  disabled={busy || !project || !onLayoutPreset}
                  title={layout.hint}
                  onClick={() => {
                    onLayoutPreset?.(layout.id);
                    close();
                  }}
                  className={item + (active ? ' bg-cyan-500/10 text-cyan-200' : ' text-zinc-300 hover:bg-[#1c2030]')}
                >
                  <Icon size={11} className={active ? 'text-cyan-300' : 'text-zinc-500'} />
                  <span className="flex-1">{layout.label}</span>
                  {active && <Check size={11} className="text-cyan-300" />}
                </button>
              );
            })}
          </div>

          <div className="my-1 h-px bg-[#242838]" />

          <p className={sectionLabel}>Render mode</p>
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={supervisedRender}
            data-menu-item="true"
            disabled={busy || !supervisor}
            title="Opt-in FIFO mode requires a separately running SuperAgent motion supervisor --watch process"
            onClick={() => {
              onToggleSupervisedRender(!supervisedRender);
              close();
            }}
            className={item + ' items-start text-zinc-300 hover:bg-[#1c2030]'}
          >
            <span
              aria-hidden="true"
              className={
                'mt-0.5 grid h-3.5 w-3.5 shrink-0 place-items-center rounded border ' +
                (supervisedRender ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200' : 'border-[#3a3f52]')
              }
            >
              {supervisedRender && <Check size={9} />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[10px] leading-4">FIFO supervisor</span>
              <span className="mt-0.5 block text-[10px] text-zinc-500">
                {supervisor ? 'Queued renders wait for the external supervisor' : 'No supervisor status available'}
              </span>
            </span>
          </button>

          <div className="my-1 h-px bg-[#242838]" />

          <p className={sectionLabel}>Workspace</p>
          <div role="group" aria-label="Workspace status">
            {statusRows.length === 0 ? (
              <p className="px-2 py-1.5 text-[10px] leading-4 text-zinc-500">No workspace telemetry</p>
            ) : (
              statusRows.map(row => (
                <div
                  key={row.id}
                  role="menuitem"
                  aria-disabled="true"
                  tabIndex={-1}
                  title={row.title}
                  className="flex items-baseline justify-between gap-3 rounded px-2 py-1 text-[10px] leading-4"
                >
                  <span className="text-zinc-500">{row.label}</span>
                  <span
                    className={
                      'truncate font-mono text-[10px] tabular-nums ' +
                      (row.warn ? 'text-amber-300' : 'text-zinc-300')
                    }
                  >
                    {row.value}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
