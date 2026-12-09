import { Film, Plus, RefreshCw, Undo2, Redo2, X } from 'lucide-react';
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
import { StudioRenderSizeSelect } from './StudioRenderSizeSelect';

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
}

const control = 'rounded-md border border-[#2a2d3d] bg-[#161822] px-3 py-2 text-xs text-zinc-200 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400';
const action = 'inline-flex items-center gap-2 rounded-md border border-[#2a2d3d] bg-[#1a1d28] px-3 py-2 text-xs font-medium text-zinc-200 transition-all hover:bg-[#232736] hover:border-cyan-500/50 hover:text-white focus-visible:outline-2 focus-visible:outline-cyan-400 disabled:opacity-40 disabled:pointer-events-none';
const exportActionBtn = 'inline-flex items-center gap-2 rounded-md bg-gradient-to-r from-teal-400 to-cyan-400 px-4 py-2 text-xs font-bold text-zinc-950 shadow-md shadow-cyan-500/20 transition-all hover:brightness-110 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 disabled:pointer-events-none';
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
}: Props) {
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222533] bg-[#0e1017] px-5 py-3 shadow-sm select-none">
        <div className="flex min-w-0 items-center gap-3">
          {project && (
            <span className="rounded-md border border-cyan-500/30 bg-cyan-950/40 px-2.5 py-1 font-mono text-[10px] font-bold text-cyan-300 shadow-inner">
              r{project.revision}
            </span>
          )}

          {project && (
            <span className="hidden rounded-md border border-[#2a2d3d] bg-[#161822] px-2.5 py-1 font-mono text-[10px] text-zinc-300 md:inline-block">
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
            <RefreshCw size={12} className={busy ? 'animate-spin text-cyan-400' : ''} />
          </button>

          <button
            className={action}
            onClick={onToggleCreating}
            aria-expanded={creating}
            title="Create new project"
          >
            <Plus size={12} className="text-cyan-400" /> New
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
            <Undo2 size={12} />
          </button>

          <button
            className={action}
            disabled={redoDisabled}
            aria-label="Redo scene change"
            onClick={onRedo}
            title="Redo (Ctrl+Y)"
          >
            <Redo2 size={12} />
          </button>

          <div className="mx-1 h-5 w-px bg-[#2a2d3d]" />

          <StudioRenderSizeSelect
            value={renderSize}
            aspect={project?.composition ?? null}
            disabled={busy}
            onChange={onChangeRenderSize}
          />

          {/* Primary Render/Export Button */}
          <button
            className={exportActionBtn}
            onClick={onRender}
            disabled={!project || busy}
            title="Render MP4 video"
          >
            <Film size={13} className="text-zinc-950 stroke-[2.5]" />
            <span>Render MP4</span>
          </button>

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
          />
        </div>
      </header>

      {creating && (
        <form
          className="flex flex-wrap items-center gap-2.5 border-b border-[var(--border-color)] bg-[var(--bg-card)] px-5 py-3 animate-fadeIn"
          onSubmit={event => {
            event.preventDefault();
            if (projectName.trim()) onCreateProject();
          }}
        >
          <label className="text-xs font-medium text-[var(--text-main)]" htmlFor="motion-name">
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
            <X size={13} />
          </button>
        </form>
      )}
    </>
  );
}
