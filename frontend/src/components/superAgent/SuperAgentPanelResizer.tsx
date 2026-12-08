import React from 'react';

interface SuperAgentPanelResizerProps {
  side: 'left' | 'right';
  onMouseDown: (event: React.MouseEvent) => void;
}

/**
 * Draggable gutter between the transcript and a resizable side panel. It is
 * hidden while that panel is an overlay, because a pixel width no longer
 * describes an overlay that must fit the console canvas.
 */
export function SuperAgentPanelResizer({ side, onMouseDown }: SuperAgentPanelResizerProps) {
  return (
    <div
      onMouseDown={onMouseDown}
      className={`sa-panel-resizer sa-panel-resizer--${side} w-[4px] -ml-[2px] bg-transparent hover:bg-[var(--color-primary)]/50 active:bg-[var(--color-primary)] cursor-col-resize select-none transition-colors duration-150 h-full shrink-0 z-20`}
      title={`Drag to resize ${side === 'left' ? 'History panel' : 'Right panel'}`}
    />
  );
}
