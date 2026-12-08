import type { ComponentProps, MouseEvent as ReactMouseEvent } from 'react';
import { SuperAgentHistorySidebar } from '../SuperAgentHistorySidebar';
import { SuperAgentPanelResizer } from './SuperAgentPanelResizer';

export interface ConsoleHistoryPanelProps {
  visible: boolean;
  width: number;
  onResizeStart: (event: ReactMouseEvent) => void;
  sidebar: ComponentProps<typeof SuperAgentHistorySidebar>;
}

/**
 * The resizable chat-history column and its drag handle. Extracted so the
 * console component stays inside the file-length budget.
 */
export function ConsoleHistoryPanel({
  visible,
  width,
  onResizeStart,
  sidebar,
}: ConsoleHistoryPanelProps) {
  if (!visible) return null;

  return (
    <>
      <div
        style={{ width: `${width}px` }}
        className="superagent-history-panel h-full shrink-0 relative min-w-[160px] max-w-[500px]"
      >
        <SuperAgentHistorySidebar {...sidebar} />
      </div>
      <SuperAgentPanelResizer side="left" onMouseDown={onResizeStart} />
    </>
  );
}
