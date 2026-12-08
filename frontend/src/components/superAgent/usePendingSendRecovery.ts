import { useEffect, useMemo, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { createPendingSendWatchdog, PENDING_SEND_MAX_RECOVERY_ATTEMPTS } from './pendingSendWatchdog';
import type { PendingSend } from './createSendHandler';
import type { SuperAgentMessage } from '../useSuperAgentSessions';

export interface PendingSendRecoveryOptions {
  pendingSendRef: MutableRefObject<PendingSend | null>;
  setLoading: Dispatch<SetStateAction<boolean>>;
  setToolProgressMsg: Dispatch<SetStateAction<string>>;
  setMessages: Dispatch<SetStateAction<SuperAgentMessage[]>>;
  setConnectTrigger: Dispatch<SetStateAction<number>>;
}

/**
 * Wires bounded readiness recovery into the console. A queued prompt that never
 * sees `session_lifecycle: READY` triggers fresh transports until the budget is
 * spent; the console then stops loading and says the prompt was not sent.
 */
export function usePendingSendRecovery(options: PendingSendRecoveryOptions): { onPendingSendQueued: () => void } {
  const setConnectTriggerRef = useRef(options.setConnectTrigger);
  setConnectTriggerRef.current = options.setConnectTrigger;

  const watchdog = useMemo(() => createPendingSendWatchdog({
    isPending: () => options.pendingSendRef.current !== null,
    onRecovery: (attempt) => {
      if (attempt < PENDING_SEND_MAX_RECOVERY_ATTEMPTS) {
        options.setToolProgressMsg(
          `Agent session is not ready yet — reconnecting (${attempt}/${PENDING_SEND_MAX_RECOVERY_ATTEMPTS})...`
        );
        setConnectTriggerRef.current((previous) => previous + 1);
        return;
      }
      options.pendingSendRef.current = null;
      options.setLoading(false);
      options.setToolProgressMsg('');
      options.setMessages((prev) => [...prev, {
        role: 'system',
        text: '⚠️ Agent session never became ready after 3 reconnect attempts. The prompt was not sent — check the SuperAgent Core and send it again.',
      }]);
    },
  }), []);

  useEffect(() => () => watchdog.cancel(), [watchdog]);

  return { onPendingSendQueued: () => watchdog.arm() };
}
