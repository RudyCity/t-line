import { CoreReconnectBanner } from '../CoreReconnectBanner';
import { CoreStatusBar } from '../CoreStatusBar';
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
 * The two runtime banners above the transcript. Extracted so the console
 * component stays inside the file-length budget.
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

  return (
    <>
      <CoreStatusBar
        status={coreStatus}
        starting={coreStarting}
        onStart={startCore}
        onRefresh={refreshCoreStatus}
      />
      <CoreReconnectBanner
        notice={reconnectNotice?.sessionId === activeSessionId ? reconnectNotice : null}
        canSend={connected}
        onCheck={() => {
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
    </>
  );
}
