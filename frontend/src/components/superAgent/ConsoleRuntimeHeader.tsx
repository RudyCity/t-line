import { CoreRuntimeBar } from '../CoreRuntimeBar';
import type { CoreStatus } from '../../services/coreStatus';
import type { CoreReconnectNotice } from '../../services/coreReconnectNotice';

export interface ConsoleRuntimeHeaderProps {
  coreStatus: CoreStatus | null;
  coreStarting: boolean;
  startCore: () => void;
  refreshCoreStatus: () => void;
  reconnectNotice: CoreReconnectNotice | null;
  activeSessionId: string;
  ws: WebSocket | null;
  bumpConnectTrigger: () => void;
}

/**
 * The runtime bar above the transcript. Extracted so the console component stays
 * inside the file-length budget; every readiness and recovery signal for the
 * bound session is drained into this single bar (see `CoreRuntimeBar`), so a
 * broken Core never stacks a second surface on top of the transcript.
 */
export function ConsoleRuntimeHeader({
  coreStatus,
  coreStarting,
  startCore,
  refreshCoreStatus,
  reconnectNotice,
  activeSessionId,
  ws,
  bumpConnectTrigger,
}: ConsoleRuntimeHeaderProps) {
  const connected = ws?.readyState === WebSocket.OPEN;
  const notice = reconnectNotice?.sessionId === activeSessionId ? reconnectNotice : null;

  return (
    <CoreRuntimeBar
      status={coreStatus}
      notice={notice}
      starting={coreStarting}
      canSend={connected}
      onStart={startCore}
      onRefreshStatus={refreshCoreStatus}
      onCheckConnection={() => {
        if (connected) {
          ws?.send(JSON.stringify({ type: 'core_health_probe', sessionId: activeSessionId }));
        } else {
          bumpConnectTrigger();
        }
      }}
      onResume={() => ws?.send(JSON.stringify({
        type: 'resume_session',
        sessionId: activeSessionId,
        approved: true,
      }))}
    />
  );
}
