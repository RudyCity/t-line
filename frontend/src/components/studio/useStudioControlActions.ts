import { useEffect, useRef } from 'react';
import { studioControlChannel } from '../../services/studioControlChannel';
import type { StudioControlAction } from '../../services/studioControlTypes';
import type { useStudioState } from './useStudioState';

type StudioState = ReturnType<typeof useStudioState>;
export type StudioControlPanel = Extract<StudioControlAction, { type: 'select_panel' }>['panel'];

interface Options {
  workspacePath: string;
  state: StudioState;
  onSelectClip: (clipId: string | null) => void;
  onSelectPanel: (panel: StudioControlPanel) => void;
}

/**
 * Applies typed desktop Studio control actions dispatched by the assistant.
 * The channel can only prove that a handler ran, so the UI separately reports
 * delivery; this hook owns the actual project/selection/playhead side effects.
 */
export function useStudioControlActions({ workspacePath, state, onSelectClip, onSelectPanel }: Options): void {
  const stateRef = useRef(state);
  stateRef.current = state;
  const { project, fps } = state;

  useEffect(() => {
    const revealTimeline = () => {
      const dock = document.querySelector<HTMLElement>('[data-studio-timeline-dock]');
      if (dock && typeof dock.scrollIntoView === 'function') dock.scrollIntoView({ block: 'nearest' });
    };
    return studioControlChannel.onAction(act => {
      const current = stateRef.current;
      if (act.workspacePath !== workspacePath) return;

      const switchProject = (projectId: string) => {
        if (projectId !== 'active' && projectId !== current.project?.id) {
          current.setSelectedId(projectId);
        }
      };

      if (act.type === 'open_project') {
        current.setSelectedId(act.projectId);
      } else if (act.type === 'seek_timecode') {
        switchProject(act.projectId);
        if (act.frame !== undefined) {
          current.setPlaying(false);
          current.setFrame(act.frame);
        } else if (act.timeSeconds !== undefined && current.fps > 0) {
          current.setPlaying(false);
          current.setFrame(Math.round(act.timeSeconds * current.fps));
        }
        revealTimeline();
      } else if (act.type === 'select_clip') {
        switchProject(act.projectId);
        if (act.clipId) {
          onSelectClip(act.clipId);
          const clip = current.project?.composition.tracks
            ?.flatMap(track => track.clips)
            .find(item => item.id === act.clipId);
          if (clip?.layerId) current.setSelectedLayer(clip.layerId);
        }
        if (act.layerId) current.setSelectedLayer(act.layerId);
        revealTimeline();
      } else if (act.type === 'select_panel') {
        onSelectPanel(act.panel);
        revealTimeline();
      } else if (act.type === 'focus_studio') {
        revealTimeline();
      }
    }, { replayRecent: true });
  }, [workspacePath, fps, project?.id, project?.composition.tracks, onSelectClip, onSelectPanel]);
}
