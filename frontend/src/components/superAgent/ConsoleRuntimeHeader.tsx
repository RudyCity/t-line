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
 *
 * A failed session attach answers through both signals: the status bar reports
 * the Core process as `degraded`/`error`, and the reconnect notice states the
 * same incident for the bound session. Rendering both stacked two bars that
 * repeated one failure, so the session notice owns that case and the status bar
 * keeps only the process lifecycle it alone can act on (start, retry, config).
 */
function statusRestatesNotice(status: CoreStatus | null, notice: CoreReconnectNotice | null): boolean {
  if (!notice || notice.phase === 'connected') return false;
  return status?.phase === 'degraded' || status?.phase === 'error';
}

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
    <>
      {!statusRestatesNotice(coreStatus, notice) && (
        <CoreStatusBar
          status={coreStatus}
          starting={coreStarting}
          onStart={startCore}
          onRefresh={refreshCoreStatus}
        />
      )}
      <CoreReconnectBanner
        notice={notice}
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
