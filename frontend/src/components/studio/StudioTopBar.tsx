import { Minus, Plus, RefreshCw, Undo2, Redo2, X } from 'lucide-react';
import type {
  StudioProject,
  StudioProjectSummary,
  StudioSchedulerStatus,
  StudioSupervisorStatus,
  StudioStorageStatus,
  StudioQueueRecovery,
} from '../../services/studioApi';
import type { StudioRenderSizeId } from '../../services/studioRenderSizes';
import { StudioHeaderMenu } from './StudioHeaderMenu';
import { STUDIO_ZOOM_MAX, STUDIO_ZOOM_MIN } from './useStudioZoom';

interface Props {
  projects: StudioProjectSummary[];
  selectedId: string;
  onSelectProject: (id: string) => void;
  project: StudioProject | null;
  supervisor: StudioSupervisorStatus | null;
  scheduler: StudioSchedulerStatus | null;
  queueRecovery: StudioQueueRecovery | null;
  storage: StudioStorageStatus | null;
  busy: boolean;
  onRefresh: () => void;
  creating: boolean;
  onToggleCreating: () => void;
  undoDisabled: boolean;
  redoDisabled: boolean;
  onUndo: () => void;
  onRedo: () => void;
  renderSize: StudioRenderSizeId;
  onChangeRenderSize: (size: StudioRenderSizeId) => void;
  supervisedRender: boolean;
  onToggleSupervisedRender: (val: boolean) => void;
  onRender: () => void;
  projectName: string;
  onChangeProjectName: (name: string) => void;
  onCreateProject: () => void;
  onCancelCreating: () => void;
  layoutPreset?: 'default' | 'cinema' | 'timeline';
  onLayoutPreset?: (preset: 'default' | 'cinema' | 'timeline') => void;
  zoom?: number;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onZoomReset?: () => void;
}

const control = 'rounded-md border border-[#2a2d3d] bg-[#161822] px-2.5 py-1 text-[11px] leading-4 text-zinc-200 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400';
const action = 'inline-flex items-center gap-1.5 rounded-md border border-[#2a2d3d] bg-[#1a1d28] px-2.5 py-1 text-[11px] leading-4 font-medium text-zinc-200 transition-all hover:bg-[#232736] hover:border-cyan-500/50 hover:text-white focus-visible:outline-2 focus-visible:outline-cyan-400 disabled:opacity-40 disabled:pointer-events-none';
const exportActionBtn = 'inline-flex items-center gap-1.5 rounded-md bg-gradient-to-r from-teal-400 to-cyan-400 px-3 py-1 text-[11px] leading-4 font-bold text-zinc-950 shadow-md shadow-cyan-500/20 transition-all hover:brightness-110 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 disabled:pointer-events-none';
const primary = exportActionBtn;

export function StudioTopBar({
  projects,
  selectedId,
  onSelectProject,
  project,
  supervisor,
  scheduler,
  queueRecovery,
  storage,
  busy,
  onRefresh,
  creating,
  onToggleCreating,
  undoDisabled,
  redoDisabled,
  onUndo,
  onRedo,
  renderSize,
  onChangeRenderSize,
  supervisedRender,
  onToggleSupervisedRender,
  onRender,
  projectName,
  onChangeProjectName,
  onCreateProject,
  onCancelCreating,
  layoutPreset,
  onLayoutPreset,
  zoom,
  onZoomIn,
  onZoomOut,
  onZoomReset,
}: Props) {
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222533] bg-[#0e1017] px-3 py-1 shadow-sm ">
        <div className="flex min-w-0 items-center gap-3">
          {project && (
            <span className="rounded-md border border-cyan-500/30 bg-cyan-950/40 px-2 py-0.5 font-mono text-[9px] leading-4 font-bold text-cyan-300 shadow-inner">
              r{project.revision}
            </span>
          )}

          {project && (
            <span className="hidden rounded-md border border-[#2a2d3d] bg-[#161822] px-2 py-0.5 font-mono text-[9px] leading-4 text-zinc-300 md:inline-block">
              {project.composition.width}×{project.composition.height} · {Math.round(project.composition.fps.numerator / project.composition.fps.denominator)}fps
            </span>
          )}
        </div>

        {/* Right Action Tools: Project Picker, History, Render Settings & Export Button */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="motion-project-picker">Studio project</label>
          <select
            id="motion-project-picker"
            value={selectedId}
            onChange={event => onSelectProject(event.target.value)}
            className={control + ' max-w-[190px] font-medium'}
            aria-label="Select Studio project"
          >
            <option value="">Select a project</option>
            {projects.map(item => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>

          <button
            className={action}
            onClick={onRefresh}
            disabled={busy}
            aria-label="Refresh Studio projects"
            title="Refresh Studio projects"
          >
            <RefreshCw size={11} className={busy ? 'animate-spin text-cyan-400' : ''} />
          </button>

          <button
            className={action}
            onClick={onToggleCreating}
            aria-expanded={creating}
            title="Create new project"
          >
            <Plus size={11} className="text-cyan-400" /> New Project
          </button>

          <div className="mx-1 h-5 w-px bg-[#2a2d3d]" />

          {/* Undo / Redo buttons */}
          <button
            className={action}
            disabled={undoDisabled}
            aria-label="Undo scene change"
            onClick={onUndo}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 size={11} />
          </button>

          <button
            className={action}
            disabled={redoDisabled}
            aria-label="Redo scene change"
            onClick={onRedo}
            title="Redo (Ctrl+Y)"
          >
            <Redo2 size={11} />
          </button>

          {zoom !== undefined && (
            <>
              <div className="mx-1 h-5 w-px bg-[#2a2d3d]" />
              <button
                className={action}
                type="button"
                disabled={zoom <= STUDIO_ZOOM_MIN}
                aria-label="Zoom out Studio view"
                onClick={onZoomOut}
                title="Zoom out (Ctrl+-)"
              >
                <Minus size={11} />
              </button>
              <button
                className={action}
                type="button"
                aria-label="Reset Studio view zoom"
                onClick={onZoomReset}
                title="Reset zoom (Ctrl+0)"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                className={action}
                type="button"
                disabled={zoom >= STUDIO_ZOOM_MAX}
                aria-label="Zoom in Studio view"
                onClick={onZoomIn}
                title="Zoom in (Ctrl++)"
              >
                <Plus size={11} />
              </button>
            </>
          )}

          <div className="mx-1 h-5 w-px bg-[#2a2d3d]" />

          <StudioHeaderMenu
            project={project}
            supervisor={supervisor}
            scheduler={scheduler}
            queueRecovery={queueRecovery}
            storage={storage}
            busy={busy}
            supervisedRender={supervisedRender}
            layoutPreset={layoutPreset}
            onLayoutPreset={onLayoutPreset}
            onToggleSupervisedRender={onToggleSupervisedRender}
            renderSize={renderSize}
            onChangeRenderSize={onChangeRenderSize}
            onRender={onRender}
          />
        </div>
      </header>

      {creating && (
        <form
          className="flex flex-wrap items-center gap-2 border-b border-[var(--border-color)] bg-[var(--bg-card)] px-3 py-1 animate-fadeIn"
          onSubmit={event => {
            event.preventDefault();
            if (projectName.trim()) onCreateProject();
          }}
        >
          <label className="text-[11px] leading-4 font-medium text-[var(--text-main)]" htmlFor="motion-name">
            Project name
          </label>
          <input
            id="motion-name"
            className={control + ' max-w-[280px]'}
            maxLength={160}
            value={projectName}
            onChange={event => onChangeProjectName(event.target.value)}
            placeholder="Product launch intro"
            required
            autoFocus
          />
          <button className={primary} disabled={busy || !projectName.trim()} type="submit">
            Create project
          </button>
          <button className={action} type="button" onClick={onCancelCreating} aria-label="Cancel project creation">
            <X size={11} />
          </button>
        </form>
      )}
    </>
  );
}
