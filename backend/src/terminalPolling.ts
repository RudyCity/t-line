import { WebSocket } from 'ws';

export interface TerminalPollingDeps {
  isSessionPersisted: (termId: string) => boolean;
  getActiveProcesses: (pid: number) => Promise<any[]>;
}

export function createTerminalPolling(deps: TerminalPollingDeps) {
  // Shared per-terminal polling: one title (5s) + active-process (10s) poller
  // per terminal, broadcast to every subscribed WebSocket client. The poller
  // starts on the first subscriber and stops when the last one leaves; the
  // latest title/process state is cached and sent to new subscribers at once.
  interface TerminalPoller {
    terminal: any;
    subscribers: Set<WebSocket>;
    titleTimer: NodeJS.Timeout | null;
    processTimer: NodeJS.Timeout | null;
    lastProcessName: string;
    lastActiveProcesses: any[] | null;
    lastActiveStateStr: string;
  }

  const terminalPollers = new Map<string, TerminalPoller>();

  function stopTerminalPoller(termId: string, poller: TerminalPoller) {
    if (poller.titleTimer) clearInterval(poller.titleTimer);
    if (poller.processTimer) clearInterval(poller.processTimer);
    poller.titleTimer = null;
    poller.processTimer = null;
    if (terminalPollers.get(termId) === poller) {
      terminalPollers.delete(termId);
    }
  }

  function unsubscribeTerminalPolling(termId: string, ws: WebSocket) {
    const poller = terminalPollers.get(termId);
    if (!poller) return;
    poller.subscribers.delete(ws);
    if (poller.subscribers.size === 0) {
      stopTerminalPoller(termId, poller);
    }
  }

  function startTerminalPollerTimers(termId: string, poller: TerminalPoller) {
    const pruneClosedSubscribers = (): boolean => {
      for (const sub of poller.subscribers) {
        if (sub.readyState !== WebSocket.OPEN) {
          poller.subscribers.delete(sub);
        }
      }
      if (poller.subscribers.size === 0) {
        stopTerminalPoller(termId, poller);
        return false;
      }
      return true;
    };

    const broadcast = (payload: string) => {
      for (const sub of poller.subscribers) {
        if (sub.readyState === WebSocket.OPEN) {
          try {
            sub.send(payload);
          } catch (e) {}
        }
      }
    };

    if (!poller.titleTimer) {
      poller.titleTimer = setInterval(() => {
        if (!pruneClosedSubscribers()) return;
        if (deps.isSessionPersisted(termId)) {
          return;
        }
        try {
          let currentName = poller.terminal.getProcessName();
          if (currentName) {
            // clean it (strip .exe)
            if (currentName.toLowerCase().endsWith('.exe')) {
              currentName = currentName.slice(0, -4);
            }
            if (currentName !== poller.lastProcessName) {
              poller.lastProcessName = currentName;
              broadcast(JSON.stringify({ type: 'title', id: termId, title: currentName }));
            }
          }
        } catch (e) {
          if (poller.titleTimer) clearInterval(poller.titleTimer);
          poller.titleTimer = null;
        }
      }, 5000);
    }

    if (!poller.processTimer) {
      poller.processTimer = setInterval(async () => {
        if (!pruneClosedSubscribers()) return;
        if (deps.isSessionPersisted(termId)) {
          return;
        }
        try {
          const pid = poller.terminal.getPid();
          if (pid) {
            const activeProcesses = await deps.getActiveProcesses(pid);
            // The last subscriber may have left while awaiting the scan.
            if (terminalPollers.get(termId) !== poller || poller.subscribers.size === 0) {
              return;
            }
            const stateStr = JSON.stringify(activeProcesses);
            if (stateStr !== poller.lastActiveStateStr) {
              poller.lastActiveStateStr = stateStr;
              poller.lastActiveProcesses = activeProcesses;
              broadcast(JSON.stringify({
                type: 'activeProcesses',
                id: termId,
                processes: activeProcesses
              }));
            }
          }
        } catch (e) {
          if (poller.processTimer) clearInterval(poller.processTimer);
          poller.processTimer = null;
        }
      }, 10000);
    }
  }

  function subscribeTerminalPolling(termId: string, terminal: any, ws: WebSocket): () => void {
    let poller = terminalPollers.get(termId);
    if (!poller) {
      poller = {
        terminal,
        subscribers: new Set<WebSocket>(),
        titleTimer: null,
        processTimer: null,
        lastProcessName: '',
        lastActiveProcesses: null,
        lastActiveStateStr: '',
      };
      terminalPollers.set(termId, poller);
    } else {
      poller.terminal = terminal;
    }
    // (Re)start any timer that is not running (e.g. cleared after an error).
    startTerminalPollerTimers(termId, poller);

    poller.subscribers.add(ws);

    // Send the cached state to the new subscriber immediately (when available).
    if (ws.readyState === WebSocket.OPEN) {
      try {
        if (poller.lastProcessName) {
          ws.send(JSON.stringify({ type: 'title', id: termId, title: poller.lastProcessName }));
        }
        if (poller.lastActiveProcesses) {
          ws.send(JSON.stringify({ type: 'activeProcesses', id: termId, processes: poller.lastActiveProcesses }));
        }
      } catch (e) {}
    }

    return () => unsubscribeTerminalPolling(termId, ws);
  }

  return { subscribeTerminalPolling, unsubscribeTerminalPolling };
}
