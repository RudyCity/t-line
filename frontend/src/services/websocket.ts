import { enqueueOutbound, type QueuedOutboundMessage } from './outboundQueue';
import { getRuntimeSearchParams } from '../utils/runtimeQuery';
import { getAuthToken, setAuthToken } from '../utils/tokenStorage';

class TerminalWebSocketManager {
  private ws: WebSocket | null = null;
  private listeners = new Map<string, (data: any) => void>();
  private messageQueue: QueuedOutboundMessage[] = [];
  private lastQueueWarning = 0;
  private token: string = '';
  private onConnectionChange: (connected: boolean) => void = () => {};
  private reconnectAttempts: number = 0;
  private reconnectTimer: any = null;
  private globalMsgListeners: Array<(payload: any) => void> = [];

  addGlobalMessageListener(cb: (payload: any) => void) {
    this.globalMsgListeners.push(cb);
  }

  removeGlobalMessageListener(cb: (payload: any) => void) {
    this.globalMsgListeners = this.globalMsgListeners.filter(l => l !== cb);
  }

  constructor() {
    this.token = getAuthToken() || '';
    // Check if token in query string (Electron bypass setup)
    const urlParams = getRuntimeSearchParams();
    const urlToken = urlParams.get('token');
    if (urlToken) {
      this.token = urlToken;
      setAuthToken(urlToken);
    }
  }

  setToken(token: string) {
    this.token = token;
  }

  setOnConnectionChange(cb: (connected: boolean) => void) {
    this.onConnectionChange = cb;
  }

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN)) {
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    // Use window.location.host, but if in dev mode (port 5773), fallback to port 5779
    let host = window.location.host;
    if (host.endsWith(':5773')) {
      host = host.slice(0, -5) + ':5779';
    }

    // The Rust gateway mounts the PTY multiplexer at /terminal. Older
    // renderer bundles still dial the pre-rewrite root path, which the
    // gateway keeps working for WebSocket upgrades.
    const wsUrl = `${protocol}//${host}/terminal`;
    console.log('Connecting terminal WebSocket to:', wsUrl);

    try {
      // Authenticate via the Sec-WebSocket-Protocol subprotocol header so the
      // bearer token is never exposed in URLs (query params leak via server
      // access logs, browser history, and proxies). The backend reads the
      // token from `sec-websocket-protocol` first and falls back to the
      // `?token=` query param for backward compatibility with older clients.
      if (this.token) {
        this.ws = new WebSocket(wsUrl, ['tline-bearer', this.token]);
      } else {
        this.ws = new WebSocket(wsUrl);
      }

      this.ws.onopen = () => {
        console.log('Terminal WebSocket Connected.');
        this.reconnectAttempts = 0;
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
        this.onConnectionChange(true);
        // Flush queue
        while (this.messageQueue.length > 0) {
          const queued = this.messageQueue.shift();
          if (queued && this.ws) this.ws.send(queued.text);
        }
      };

      this.ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          const { id } = payload;
          
          this.globalMsgListeners.forEach(listener => {
            try { listener(payload); } catch(e) {}
          });

          const listener = this.listeners.get(id);
          if (listener) {
            listener(payload);
          }
        } catch (e) {
          console.error('Error parsing WS message:', e);
        }
      };

      this.ws.onclose = () => {
        console.log('Terminal WebSocket Closed.');
        this.onConnectionChange(false);
        
        // Exponential backoff reconnect
        this.reconnectAttempts++;
        const delay = Math.min(1000 * Math.pow(1.5, this.reconnectAttempts), 15000);
        console.log(`Retrying terminal WebSocket connection in ${(delay / 1000).toFixed(1)}s (attempt ${this.reconnectAttempts})...`);
        
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => {
          this.connect();
        }, delay);
      };

      this.ws.onerror = (err) => {
        console.error('Terminal WebSocket Error:', err);
      };
    } catch (e) {
      console.error('WS Connection error:', e);
    }
  }

  disconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempts = 0;
    if (this.ws) {
      this.ws.onclose = null;
      try {
        this.ws.close();
      } catch (e) {}
      this.ws = null;
    }
    this.onConnectionChange(false);
  }

  reconnect() {
    this.disconnect();
    this.connect();
  }

  subscribe(id: string, callback: (data: any) => void) {
    this.listeners.set(id, callback);
  }

  unsubscribe(id: string) {
    this.listeners.delete(id);
    this.send(JSON.stringify({ type: 'close', id }));
  }

  removeListener(id: string) {
    this.listeners.delete(id);
  }

  send(message: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(message);
    } else {
      let type: string | undefined;
      let id: string | undefined;
      try {
        const parsed = JSON.parse(message);
        type = parsed.type;
        id = parsed.id;
      } catch { /* malformed legacy message: still bounded */ }
      if (!enqueueOutbound(this.messageQueue, { text: message, kind: type, id })) {
        const now = Date.now();
        if (now - this.lastQueueWarning > 3000) {
          this.lastQueueWarning = now;
          console.warn('[Terminal] WebSocket offline queue full; message refused.');
          window.dispatchEvent(new CustomEvent('tline-toast', {
            detail: { message: 'Terminal offline buffer is full. Check the connection before typing further.' }
          }));
        }
      }
    }
  }
}

export const wsManager = new TerminalWebSocketManager();
