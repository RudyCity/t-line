import { resolveBackendBindHost } from './bindHost';
import { createProcessScanCache } from './processScanCache';
import { createSyncStateStore } from './syncStateStore';
import { mapWithConcurrency } from './mapWithConcurrency';
import express from 'express';
import http from 'http';
import { createJsonBodyErrorHandler, mountJsonBodyParsers } from './jsonBodyLimits';
import { WebSocketServer, WebSocket } from 'ws';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';
import os from 'os';
import { exec, spawn, execSync } from 'child_process';
import { 
  isSetupRequired, 
  setupMasterPassword, 
  verifyMasterPassword, 
  generateToken, 
  authMiddleware, 
  verifySocketToken,
  localBypassToken,
  localBypassTokenFingerprint,
  publishBypassToken
} from './auth';
import { 
  getWorkspaces, 
  addWorkspace, 
  removeWorkspace, 
  updateWorkspace,
  getWorkspaceInfo, 
  clearWorkspaceCache
} from './gitManager';
import { terminalManager, getActiveProcessesForPid } from './terminalManager';
import { tunnelManager } from './tunnelManager';
import gitRouter, { registerWorkspaceChangeCallback } from './gitRoutes';
import fsRouter, { registerFileChangeCallback } from './fsRoutes';
import { previewProxy, purgeTabProxyTarget } from './previewProxy';
import { TLINE_HELPER_CODE } from './tline-helper-code';
import { handleSuperAgentConnection, startSuperAgentEager, stopSuperAgentWatchdog } from './superAgentBridge';
import superAgentRouter from './superAgentRoutes';
import { createOrchestrationProxy } from './orchestrationProxy';
import { closeSessionDb } from './sessionManager';
import { installBackendCrashDiagnostics } from './crashDiagnostics';
import { resolveRuntimeTarget } from './superAgentRuntimeTarget';
import { capLogFile } from './logRotation';

dotenv.config();
// Freeze and validate the selected Core destination before accepting ANY
// routes/websockets. Invalid stage settings must never proxy to primary.
resolveRuntimeTarget();
installBackendCrashDiagnostics();



// Override console methods to write logs to a file in os.homedir()
const BACKEND_LOG_FILE = path.join(os.homedir(), '.tline-backend.log');

// Cache the log file size in memory so logToFile does not statSync on every
// line. The real size is re-checked only when the estimated size reaches the
// rotation threshold, or periodically (line count / time) to resync after
// external appends, deletions, or rotations.
const LOG_FILE_ROTATE_THRESHOLD_BYTES = 5 * 1024 * 1024;
const LOG_FILE_CHECK_INTERVAL_LINES = 1000;
const LOG_FILE_CHECK_INTERVAL_MS = 30_000;
let logKnownSizeBytes = 0;
let logBytesSinceCheck = 0;
let logLinesSinceCheck = 0;
let logLastCheckAt = 0;

function readLogFileSizeBytes(): number {
  try {
    return fs.existsSync(BACKEND_LOG_FILE) ? fs.statSync(BACKEND_LOG_FILE).size : 0;
  } catch (err) {
    return 0;
  }
}

function logToFile(level: 'INFO' | 'ERROR', args: any[]) {
  const timestamp = new Date().toISOString();
  const message = args.map(arg => {
    if (arg instanceof Error) return arg.stack || arg.message;
    if (typeof arg === 'object') {
      try {
        return JSON.stringify(arg);
      } catch (e) {
        return String(arg);
      }
    }
    return String(arg);
  }).join(' ');

  const logLine = `[${timestamp}] [${level}] ${message}\n`;
  try {
    logBytesSinceCheck += Buffer.byteLength(logLine);
    logLinesSinceCheck += 1;
    const estimatedSize = logKnownSizeBytes + logBytesSinceCheck;
    const now = Date.now();
    if (
      estimatedSize >= LOG_FILE_ROTATE_THRESHOLD_BYTES ||
      logLinesSinceCheck >= LOG_FILE_CHECK_INTERVAL_LINES ||
      now - logLastCheckAt >= LOG_FILE_CHECK_INTERVAL_MS
    ) {
      logLastCheckAt = now;
      logLinesSinceCheck = 0;
      logKnownSizeBytes = readLogFileSizeBytes();
      logBytesSinceCheck = 0;
      if (logKnownSizeBytes > LOG_FILE_ROTATE_THRESHOLD_BYTES) {
        capLogFile(BACKEND_LOG_FILE);
        logKnownSizeBytes = readLogFileSizeBytes();
      }
    }
    fs.appendFile(BACKEND_LOG_FILE, logLine, () => {});
  } catch (err) {}
}

const originalLog = console.log;
const originalError = console.error;
const originalWarn = console.warn;

console.log = (...args: any[]) => {
  originalLog.apply(console, args);
  logToFile('INFO', args);
};

console.error = (...args: any[]) => {
  originalError.apply(console, args);
  logToFile('ERROR', args);
};

console.warn = (...args: any[]) => {
  originalWarn.apply(console, args);
  logToFile('INFO', args);
};

console.log(`[system] Logger initialized. Writing backend logs to: ${BACKEND_LOG_FILE}`);

const app = express();
const port = Number(process.env.PORT || 5779);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Invalid backend PORT: expected an integer TCP port from 1 to 65535');
}

// Web preview proxy is now imported from ./previewProxy

// Sanitize Origin header before CORS sees it. The Tauri webview (and some
// browsers under privacy modes / sandboxed contexts) can send `Origin: null`
// or other non-URL values. `cors@2.8.5` throws "Origin header is not a valid
// URL" on those, crashing the request pipeline. Drop invalid origins so CORS
// treats the request as a non-CORS / same-origin call.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.length > 0) {
    try {
      // eslint-disable-next-line no-new
      new URL(origin);
    } catch {
      delete req.headers.origin;
    }
  } else if (origin !== undefined) {
    delete req.headers.origin;
  }
  next();
});

// Tauri-bundled production restricts cross-origin to the Tauri custom protocols
// (tauri://localhost, https://tauri.localhost). Dev keeps permissive CORS so
// the Vite dev server on :5773 can talk to the Express backend on its port.
const isTauriProduction = process.env.TAURI_PRODUCTION === '1' || process.env.NODE_ENV === 'production';
app.use(cors({
  origin: isTauriProduction
    ? ['tauri://localhost', 'https://tauri.localhost']
    : true,
  credentials: true,
}));
// The default JSON limit stays at 100 KB. Endpoints that legitimately carry more
// get a scoped parser, and body-parser failures answer with a JSON 413/400 that
// names the endpoint and its limit. See jsonBodyLimits.ts for the rule table.
mountJsonBodyParsers(app);
app.use(createJsonBodyErrorHandler());

// ----------------------------------------------------
// Open URL in System Default Browser
// ----------------------------------------------------
app.post('/api/browser/open', (req, res) => {
  const { url } = req.body as { url: string };
  if (!url) return res.status(400).json({ error: 'URL is required' });
  try {
    new URL(url); // Validate URL format
  } catch {
    return res.status(400).json({ error: 'Invalid URL' });
  }

  const { exec } = require('child_process');
  const safeUrl = url.replace(/"/g, '');

  let command: string;
  if (process.platform === 'win32') {
    command = `start "" "${safeUrl}"`;
  } else if (process.platform === 'darwin') {
    command = `open "${safeUrl}"`;
  } else {
    command = `xdg-open "${safeUrl}"`;
  }

  exec(command, (err: any) => {
    if (err) {
      console.error('[Browser] Failed to open URL:', err);
      return res.status(500).json({ error: 'Failed to open browser' });
    }
  });
  res.json({ ok: true });
});

import authRouter, {
  ipRules,
  loginBlocks,
  getClientIp,
  isTunnelRequest,
  parseUserAgent,
  recentAccesses
} from './authRoutes';

// Access Logging & Blocking Middleware
app.use((req, res, next) => {
  const ip = getClientIp(req);
  const ua = req.headers['user-agent'] || '';
  const deviceType = parseUserAgent(ua);
  
  // Log API requests
  if (req.path.startsWith('/api/')) {
    const existingIndex = recentAccesses.findIndex(a => a.ip === ip);
    if (existingIndex > -1) {
      recentAccesses[existingIndex].lastActive = Date.now();
      recentAccesses[existingIndex].path = req.path;
      if (ua) {
        recentAccesses[existingIndex].userAgent = ua;
        recentAccesses[existingIndex].deviceType = deviceType;
      }
    } else {
      recentAccesses.unshift({
        ip,
        userAgent: ua,
        deviceType,
        lastActive: Date.now(),
        path: req.path
      });
      if (recentAccesses.length > 100) recentAccesses.pop();
    }
  }

  // Block check
  if (ipRules[ip] === 'block' || loginBlocks[ip]) {
    return res.status(403).json({ error: 'Access denied: your IP has been blocked.' });
  }

  next();
});

// Serve static frontend in production if available
const frontendDistPath = path.join(__dirname, '../../frontend/dist');
if (fs.existsSync(frontendDistPath)) {
  app.use(express.static(frontendDistPath, {
    maxAge: '1d',
    setHeaders: (res, path) => {
      // Monaco assets (/vs) or built JS/CSS files can be cached long-term
      if (path.includes('/vs/') || path.endsWith('.js') || path.endsWith('.css') || path.endsWith('.woff2')) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      }
    }
  }));
}


app.use('/api', authRouter);

// Workspace & Worktree Endpoints (Protected)
app.get('/api/workspaces', authMiddleware, async (req, res) => {
  try {
    const configs = getWorkspaces();
    const workspaceInfos = await mapWithConcurrency(configs, 4, getWorkspaceInfo);
    res.json(workspaceInfos);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/workspaces', authMiddleware, (req, res) => {
  const { path: dirPath, defaultShell } = req.body;
  const isSSH = dirPath && dirPath.startsWith('ssh://');
  if (!dirPath || (!isSSH && !fs.existsSync(dirPath))) {
    return res.status(400).json({ error: 'Valid directory path is required.' });
  }
  const result = addWorkspace(dirPath, defaultShell);
  updateWorkspaceWatchers();
  res.json(result);
});

app.delete('/api/workspaces', authMiddleware, (req, res) => {
  const { path: dirPath } = req.body;
  if (!dirPath) {
    return res.status(400).json({ error: 'Directory path is required.' });
  }
  const result = removeWorkspace(dirPath);
  updateWorkspaceWatchers();
  res.json(result);
});

app.put('/api/workspaces', authMiddleware, (req, res) => {
  const { path: dirPath, defaultShell, name } = req.body;
  if (!dirPath) {
    return res.status(400).json({ error: 'Directory path is required.' });
  }
  const result = updateWorkspace(dirPath, { defaultShell, name });
  if (result.success) {
    updateWorkspaceWatchers();
    res.json(result);
  } else {
    res.status(404).json({ error: 'Workspace not found.' });
  }
});

app.get('/api/preview-proxy/tline-helper.js', (req, res) => {
  res.setHeader('Content-Type', 'application/javascript');
  res.send(TLINE_HELPER_CODE);
});

app.post('/api/preview-proxy/event', (req, res) => {
  const { type, payload, tabId } = req.body;
  console.log(`[Proxy Event] Received event: ${type}, tabId: ${tabId}, payload keys: ${payload ? Object.keys(payload) : 'none'}`);
  let wsCount = 0;
  for (const ws of activeWebSockets) {
    if (ws.readyState === WebSocket.OPEN) {
      wsCount++;
      ws.send(JSON.stringify({
        type: 'tline-preview-event',
        tabId,
        eventType: type,
        payload
      }));
    }
  }
  console.log(`[Proxy Event] Broadcasted to ${wsCount} active WebSockets`);
  res.json({ ok: true });
});

app.delete('/api/preview-proxy/purge-tab/:tabId', (req, res) => {
  const { tabId } = req.params;
  const purged = purgeTabProxyTarget(tabId);
  res.json({ ok: true, purged });
});

app.use('/api/preview-proxy', previewProxy);

app.get('/tline-helper.js', (req, res) => {
  res.setHeader('Content-Type', 'application/javascript');
  res.send(TLINE_HELPER_CODE);
});

app.use('/api/superagent', superAgentRouter);
app.use('/api/orchestration', createOrchestrationProxy());

app.use('/api', gitRouter);
app.use('/api/fs', fsRouter);

// ----------------------------------------------------
// Cloudflare Tunnel Endpoints (Protected)
// ----------------------------------------------------

app.get('/api/tunnel/status', authMiddleware, (req, res) => {
  res.json(tunnelManager.getStatus());
});

app.post('/api/tunnel/start', authMiddleware, (req, res) => {
  const { type, token, target, port: customPort } = req.body;
  
  if (!tunnelManager.isCloudflaredInstalled()) {
    return res.status(400).json({ 
      error: 'cloudflared is not installed or not in system PATH. Please install it to use tunnels.' 
    });
  }

  const broadcastStatus = () => {
    // Optional WebSocket status broadcast, here we let status API handle queries
  };

  if (target === 'custom') {
    if (!customPort) {
      return res.status(400).json({ error: 'Port is required for custom port tunnel.' });
    }
    const portNum = Number(customPort);
    const activeTarget = tunnelManager.getOrCreateCustomTunnel(portNum);
    if (type === 'quick') {
      activeTarget.startQuick(portNum, broadcastStatus);
      res.json({ success: true, message: `Quick tunnel starting for port ${portNum}...` });
    } else if (type === 'token') {
      if (!token) {
        return res.status(400).json({ error: 'Token is required for named tunnels.' });
      }
      activeTarget.startToken(token, broadcastStatus);
      res.json({ success: true, message: `Token-based tunnel starting for port ${portNum}...` });
    } else {
      res.status(400).json({ error: 'Invalid tunnel type.' });
    }
  } else {
    const activeTarget = tunnelManager.getTlineTunnel();
    const portToUse = Number(port);
    if (type === 'quick') {
      activeTarget.startQuick(portToUse, broadcastStatus);
      res.json({ success: true, message: `Quick tunnel starting for t-line...` });
    } else if (type === 'token') {
      if (!token) {
        return res.status(400).json({ error: 'Token is required for named tunnels.' });
      }
      activeTarget.startToken(token, broadcastStatus);
      res.json({ success: true, message: `Token-based tunnel starting for t-line...` });
    } else {
      res.status(400).json({ error: 'Invalid tunnel type.' });
    }
  }
});

app.post('/api/tunnel/stop', authMiddleware, (req, res) => {
  const { target, port: customPort } = req.body;
  if (target === 'custom') {
    if (!customPort) {
      return res.status(400).json({ error: 'Port is required to stop custom tunnel.' });
    }
    tunnelManager.stopCustomTunnel(Number(customPort));
    res.json({ success: true, message: `Tunnel for port ${customPort} stopped.` });
  } else {
    tunnelManager.getTlineTunnel().stop();
    res.json({ success: true, message: 'Tunnel for t-line stopped.' });
  }
});

// Active terminals listing endpoint for remote sync
app.get('/api/terminals/active', authMiddleware, (req, res) => {
  res.json(terminalManager.listTerminals());
});

app.get('/api/terminal/shells/availability', authMiddleware, async (_req, res) => {
  const isWin = process.platform === 'win32';
  const fsMod = require('fs');
  const exists = (p: string) => { try { return fsMod.existsSync(p); } catch { return false; } };
  let wslAvailable = false;
  if (isWin) {
    try {
      const cp = require('node:child_process');
      wslAvailable = await new Promise<boolean>((resolve) => {
        cp.exec('wsl.exe --status', { timeout: 3000 }, (err: any) => resolve(!err));
      });
    } catch { wslAvailable = false; }
  }
  res.json({
    powershell: true,
    cmd: true,
    gitbash: isWin
      ? exists('C:\\Program Files\\Git\\bin\\bash.exe') || exists('C:\\Program Files\\Git\\git-bash.exe')
      : exists('/bin/bash'),
    wsl: wslAvailable
  });
});

app.get('/api/system/stats', authMiddleware, (_req, res) => {
  const memoryUsage = process.memoryUsage();
  res.json({
    backend: {
      rss: memoryUsage.rss,
      heapUsed: memoryUsage.heapUsed,
      heapTotal: memoryUsage.heapTotal,
    },
    system: {
      total: os.totalmem(),
      free: os.freemem(),
      platform: os.platform(),
    }
  });
});

app.get('/api/system/version', (_req, res) => {
  try {
    const pkgPath = path.join(__dirname, '../package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      return res.json({ version: pkg.version || '1.3.632' });
    }
  } catch (e) {}
  res.json({ version: '1.3.632' });
});

// Centralized tab and quick-launch state sync
const SYNC_FILE = path.join(os.homedir(), '.tline-sync.json');
const syncStateStore = createSyncStateStore(SYNC_FILE);

app.get('/api/sync/state', authMiddleware, async (_req, res) => {
  try {
    const parsed = await syncStateStore.read() as any;
    if (parsed) {
      if (parsed.tabs && Array.isArray(parsed.tabs)) {
        parsed.tabs = parsed.tabs.map((t: any) => {
          if (t.type === 'browser' && t.url) {
            if (t.url.startsWith('http://localhost:3000')) {
              t.url = t.url.replace('http://localhost:3000', 'http://localhost:4333');
            } else if (t.url.startsWith('http://127.0.0.1:3000')) {
              t.url = t.url.replace('http://127.0.0.1:3000', 'http://localhost:4333');
            }
          }
          return t;
        });
      }
      return res.json(parsed);
    }
    return res.json({ tabs: [], terminalInstances: {}, savedPrompts: [] });
  } catch (err: any) {
    console.error('Failed to read sync file:', err);
    res.status(500).json({ error: 'Failed to read sync state.' });
  }
});

app.post('/api/sync/state', authMiddleware, async (req, res) => {
  try {
    const { tabs, terminalInstances, savedPrompts } = req.body;
    const state = {
      tabs: tabs || [],
      terminalInstances: terminalInstances || {},
      savedPrompts: savedPrompts || []
    };
    const changed = await syncStateStore.save(state);

    // Broadcast updated state to all connected clients
    const payload = JSON.stringify({
      id: 'sync_state',
      type: 'sync_update',
      state
    });
    if (changed) {
      for (const ws of activeWebSockets) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(payload);
        }
      }
    }

    res.json({ success: true });
  } catch (err: any) {
    console.error('Failed to write sync file:', err);
    res.status(500).json({ error: 'Failed to save sync state.' });
  }
});

// Fallback handler for unmatched host-relative requests from the preview proxy
app.use((req, res, next) => {
  const referer = req.headers.referer || '';
  const cookies = req.headers.cookie || '';
  const hasProxyCookie = cookies.includes('tline_proxy_target=');
  const isFromPreviewProxy = referer.includes('/api/preview-proxy') || hasProxyCookie;

  if (isFromPreviewProxy && !req.path.startsWith('/api') && req.path !== '/tline-helper.js') {
    req.url = `/api/preview-proxy${req.url}`;
    req.originalUrl = `/api/preview-proxy${req.originalUrl}`;
    return previewProxy(req, res, next);
  }
  next();
});

// Serve frontend routing fallback in production
if (fs.existsSync(frontendDistPath)) {
  app.get('*', (req, res) => {
    res.sendFile(path.join(frontendDistPath, 'index.html'));
  });
}

// Create HTTP server
const server = http.createServer(app);

// ----------------------------------------------------
// WebSocket Server (PTY Multiplexer)
// ----------------------------------------------------
const wss = new WebSocketServer({ noServer: true });
const agentWss = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  const urlParams = new URL(request.url || '', `http://${request.headers.host}`);
  const pathname = urlParams.pathname;

  // Intercept preview proxy websocket upgrades (for HMR, etc.)
  if (pathname.startsWith('/api/preview-proxy')) {
    (previewProxy as any).upgrade(request, socket, head);
    return;
  }

  // IP block check for WebSocket
  const cfIp = request.headers['cf-connecting-ip'];
  let ip = 'unknown';
  if (cfIp && typeof cfIp === 'string') {
    ip = cfIp;
  } else {
    const forwardIp = request.headers['x-forwarded-for'];
    if (forwardIp && typeof forwardIp === 'string') {
      ip = forwardIp.split(',')[0].trim();
    } else {
      ip = request.socket.remoteAddress || 'unknown';
    }
  }

  if (ipRules[ip] === 'block' || loginBlocks[ip]) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    socket.destroy();
    return;
  }

  // Prefer authenticating via the Sec-WebSocket-Protocol subprotocol header
  // so the bearer token is never exposed in the URL (query params leak via
  // server access logs, browser history, and reverse proxies). The expected
  // client format is: `new WebSocket(url, ['tline-bearer', token])`, which
  // causes the browser to send `Sec-WebSocket-Protocol: tline-bearer, <token>`.
  // Fall back to the legacy `?token=` query param for backward compatibility
  // with older client builds that have not yet adopted the subprotocol.
  const protocolHeader = request.headers['sec-websocket-protocol'];
  const protocols = typeof protocolHeader === 'string'
    ? protocolHeader.split(',').map((p) => p.trim())
    : [];
  let token: string | null = null;
  if (protocols.length >= 2 && protocols[0] === 'tline-bearer') {
    token = protocols[1];
  }
  if (!token) {
    token = urlParams.searchParams.get('token');
  }

  const isTunnel = isTunnelRequest(request as any);
  if (!verifySocketToken(token || '', isTunnel)) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }

  if (pathname === '/api/superagent') {
    agentWss.handleUpgrade(request, socket, head, (ws) => {
      agentWss.emit('connection', ws, request);
    });
    return;
  }

  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit('connection', ws, request);
  });
});

const cachedActiveProcesses = createProcessScanCache(getActiveProcessesForPid, 3000);
const activeWebSockets = new Set<WebSocket>();
const fsWatchers = new Map<string, fs.FSWatcher>();
// One filesystem rebuild may touch thousands of files. Broadcast a single
// coalesced refresh per window rather than scheduling a timer per pathname.
let fileChangeRefreshTimer: NodeJS.Timeout | null = null;
let latestChangedFile = '';

function handleFileChange(filename: string) {
  latestChangedFile = filename;
  if (fileChangeRefreshTimer) return;
  fileChangeRefreshTimer = setTimeout(() => {
    fileChangeRefreshTimer = null;
    clearWorkspaceCache();
    const payload = JSON.stringify({ id: 'global', type: 'fs-change', filename: latestChangedFile });
    for (const ws of activeWebSockets) {
      if (ws.readyState === WebSocket.OPEN) ws.send(payload);
    }
  }, 600);
}

async function updateWorkspaceWatchers() {
  try {
    const workspaces = getWorkspaces();
    const pathsToKeep = new Set<string>();

    for (const ws of workspaces) {
      if (ws.path.startsWith('ssh://')) continue;
      pathsToKeep.add(path.normalize(ws.path));
      try {
        const info = await getWorkspaceInfo(ws);
        if (info.worktrees) {
          for (const wt of info.worktrees) {
            if (wt.path.startsWith('ssh://')) continue;
            pathsToKeep.add(path.normalize(wt.path));
          }
        }
      } catch (err) {
        console.error(`Failed to get workspace info for ${ws.path}:`, err);
      }
    }

    for (const watchedPath of fsWatchers.keys()) {
      if (!pathsToKeep.has(watchedPath)) {
        fsWatchers.get(watchedPath)?.close();
        fsWatchers.delete(watchedPath);
      }
    }

    for (const normalized of pathsToKeep) {
      if (!fsWatchers.has(normalized) && fs.existsSync(normalized)) {
        try {
          const watcher = fs.watch(normalized, { recursive: true }, (event, filename) => {
            if (filename) {
              const normalizedFilename = filename.replace(/\\/g, '/');
              const parts = normalizedFilename.split('/');
              if (['node_modules', 'dist', 'dist-exe', '.agents'].some(p => parts.includes(p))) return;
              if (parts.includes('.git')) {
                const isGitTrigger = parts.includes('index') || parts.includes('HEAD') || parts.includes('refs');
                if (!isGitTrigger) return;
              }
              handleFileChange(filename);
            }
          });
          fsWatchers.set(normalized, watcher);
        } catch (err) {
          console.error(`Failed to watch path ${normalized}:`, err);
        }
      }
    }
  } catch (err) {
    console.error('Error updating workspace watchers:', err);
  }
}

// Register worktree/workspace change callback to update watchers
registerWorkspaceChangeCallback(() => {
  updateWorkspaceWatchers().catch(err => console.error(err));
});

// Register file change callback from filesystem router
registerFileChangeCallback((filename: string) => {
  handleFileChange(filename);
});

// Session change events (superagent-sessions-changed) are broadcast by SuperAgent
// via its SSE stream and relayed to all WebSocket clients by superAgentBridge.ts.
// No direct fs.watch on ~/.superagent-r needed.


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
      if (terminalManager.isSessionPersisted(termId)) {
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
      if (terminalManager.isSessionPersisted(termId)) {
        return;
      }
      try {
        const pid = poller.terminal.getPid();
        if (pid) {
          const activeProcesses = await cachedActiveProcesses(pid);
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

wss.on('connection', (ws: WebSocket) => {
  activeWebSockets.add(ws);
  const activeTerminals = new Set<string>();
  console.log(`[WS] Client connection established. Active clients: ${activeWebSockets.size}`);

  ws.on('message', (message: string) => {
    try {
      const payload = JSON.parse(message);
      const { type, id } = payload;

      if (type === 'init') {
        const { cwd, cols, rows, shellType } = payload;
        
        const existingTerm = terminalManager.getTerminal(id);
        
        if (existingTerm) {
          activeTerminals.add(id);
          console.log(`[WS] Re-attaching to existing PTY session: id=${id}, PID=${existingTerm.getPid()}, size=${cols}x${rows}`);

          // Ensure the existing terminal process size matches the client's current grid dimensions
          if (cols && rows) {
            try {
              existingTerm.resize(cols, rows);
            } catch (err) {
              console.error(`Failed to resize existing terminal ${id}:`, err);
            }
          }

          const stopPolling = subscribeTerminalPolling(id, existingTerm, ws);

          terminalManager.setSender(
            id,
            ws,
            (data) => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'data', id, data }));
              }
            },
            (code) => {
              activeTerminals.delete(id);
              stopPolling();
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'exit', id, code }));
              }
            }
          );

          // Replay output buffer so client sees what was missed while detached
          const buffer = terminalManager.getOutputBuffer(id);

          if (ws.readyState === WebSocket.OPEN) {
            // Send PID immediately
            ws.send(JSON.stringify({ type: 'pid', id, pid: existingTerm.getPid() }));
            
            if (buffer) {
              // Viewport-Only Replay: split buffer at nearest newline near last 4KB to prevent ANSI seq cutting
              let splitIdx = Math.max(0, buffer.length - 4000);
              const nextNewline = buffer.indexOf('\n', splitIdx);
              if (nextNewline !== -1 && nextNewline < buffer.length - 100) {
                splitIdx = nextNewline + 1;
              }

              const scrollback = buffer.slice(0, splitIdx);
              const viewport = buffer.slice(splitIdx);

              // Send viewport first for instant screen render
              ws.send(JSON.stringify({ type: 'replay', id, data: viewport, isViewport: true }));

              // Lazy-load the remaining scrollback history
              if (scrollback) {
                setTimeout(() => {
                  if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type: 'replay', id, data: scrollback, isScrollback: true }));
                  }
                }, 60);
              }
            }
            
            // Then show re-attach indicator immediately
            ws.send(JSON.stringify({
              type: 're-attached',
              id
            }));
          }
        } else {
          console.log(`[WS] Creating new PTY session: id=${id}, cwd=${cwd}, shellType=${shellType}, size=${cols}x${rows}`);
          const term = terminalManager.createTerminal(id, cwd, cols, rows, shellType);
          activeTerminals.add(id);
          const stopPolling = subscribeTerminalPolling(id, term, ws);

          terminalManager.setSender(
            id,
            ws,
            (data) => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'data', id, data }));
              }
            },
            (code) => {
              activeTerminals.delete(id);
              stopPolling();
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'exit', id, code }));
              }
            }
          );

          // Send PID immediately
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'pid', id, pid: term.getPid() }));
          }
        }

      } else if (type === 'data') {
        const { data } = payload;
        const term = terminalManager.getTerminal(id);
        if (term) {
          term.write(data);
        }
      } else if (type === 'resize') {
        const { cols, rows } = payload;
        const resized = terminalManager.resizeTerminal(id, cols, rows);
        if (resized) {
          const session = (terminalManager as any).sessions.get(id);
          if (session) {
            const payloadStr = JSON.stringify({ type: 'resize_broadcast', id, cols, rows });
            for (const [wsKey, sender] of session.senders.entries()) {
              if (wsKey !== ws && wsKey.readyState === WebSocket.OPEN) {
                try {
                  wsKey.send(payloadStr);
                } catch (e) {}
              }
            }
          }
        }
      } else if (type === 'close') {
        console.log(`[WS] Received close command for terminal: id=${id}`);
        terminalManager.removeTerminal(id);
        activeTerminals.delete(id);
        unsubscribeTerminalPolling(id, ws);
      } else if (type === 'suspend') {
        console.log(`[WS] Received suspend command for terminal: id=${id}`);
        terminalManager.setSender(id, ws, null);
      } else if (type === 'prewarm') {
        const term = terminalManager.getTerminal(id);
        if (term) {
          const pid = term.getPid();
          if (pid) {
            cachedActiveProcesses(pid).catch(() => {});
            try { term.getProcessName(); } catch (e) {}
          }
        }
      }
    } catch (e) {
      console.error('WS Message parsing error:', e);
    }
  });

  ws.on('close', () => {
    activeWebSockets.delete(ws);
    console.log(`[WS] Client connection closed. Remaining active clients: ${activeWebSockets.size}`);
    // Put active terminals spawned by this connection into detached state (keep-alive)
    for (const termId of activeTerminals) {
      console.log(`[WS] Detaching terminal session: id=${termId}`);
      terminalManager.detachSession(termId, ws);
      unsubscribeTerminalPolling(termId, ws);
    }
    activeTerminals.clear();
  });
});

// SuperAgent Agent WebSocket Server handler
agentWss.on('connection', handleSuperAgentConnection);

// Periodic garbage collection to keep memory usage low (triggered when Bun/Node exposes global.gc)
if (typeof global.gc === 'function') {
  const gcFn = global.gc;
  setInterval(() => {
    try {
      gcFn();
    } catch (e) {}
  }, 60000);
}

// Safety net: prevent backend crash on unhandled errors
process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught Exception (process kept alive):', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[FATAL] Unhandled Rejection (process kept alive):', reason);
});

// Graceful shutdown: stop Core auto-restart before the process exit hook kills
// the child, then close the SQLite DB connection.
process.on('SIGINT', () => { stopSuperAgentWatchdog(); closeSessionDb(); process.exit(0); });
process.on('SIGTERM', () => { stopSuperAgentWatchdog(); closeSessionDb(); process.exit(0); });

// Start Server
server.listen(port, resolveBackendBindHost(process.env), () => {
  // Only the process that actually owns the port may publish the bypass token, so
  // a backend that loses the bind race cannot poison desktop identity verification.
  publishBypassToken();
  console.log(`========================================`);
  console.log(`t-line Workspace Server running on port ${port}`);
  console.log(
    `Local bypass token published (fingerprint ${localBypassTokenFingerprint()}, pid ${process.pid}); value intentionally omitted.`,
  );
  console.log(`========================================`);
  updateWorkspaceWatchers();
  // Pre-warm the SuperAgent server so it is ready before the first WS connection.
  // Uses the global process singleton — subsequent WS handlers will see it's already up.
  if (process.env.TLINE_SKIP_SUPERAGENT_AUTOSTART !== '1') {
    startSuperAgentEager();
  }
});
