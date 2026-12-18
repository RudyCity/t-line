const { spawn, execSync } = require('child_process');
const net = require('net');
const http = require('http');

const runner = 'bun';

const target = process.argv[2]; // 'backend', 'frontend', 'tauri', or undefined (both)

console.log(`[t-line] Starting dev servers using ${runner}...`);

function checkPort(port) {
  return new Promise((resolve) => {
    const client = net.connect({ port, host: '127.0.0.1' }, () => {
      client.end();
      resolve(true);
    });
    client.on('error', () => {
      const client6 = net.connect({ port, host: '::1' }, () => {
        client6.end();
        resolve(true);
      });
      client6.on('error', () => {
        resolve(false);
      });
    });
  });
}

/** PIDs currently listening on a local port (Windows only; best effort). */
function listWindowsListenerPids(port) {
  if (process.platform !== 'win32') return [];
  try {
    const { execSync } = require('child_process');
    const out = execSync(
      `powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique"`,
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    return [...new Set(out.split(/\s+/).map(Number).filter(n => Number.isInteger(n) && n > 0))];
  } catch {
    return [];
  }
}

/** PIDs of dev desktop windows (the debug binary only, never unrelated "app" processes). */
function listWindowsDevDesktopPids() {
  if (process.platform !== 'win32') return [];
  try {
    const { execSync } = require('child_process');
    const out = execSync(
      'powershell -NoProfile -Command "Get-Process -Name \'app\' -ErrorAction SilentlyContinue | Where-Object { $_.Path -like \'*\\desktop-tauri\\src-tauri\\target\\debug\\app.exe\' } | Select-Object -ExpandProperty Id"',
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    return [...new Set(out.split(/\s+/).map(Number).filter(n => Number.isInteger(n) && n > 0))];
  } catch {
    return [];
  }
}

/** Parent pid for every process, or an empty map when the query fails. */
function readProcessParents() {
  if (process.platform !== 'win32') return new Map();
  try {
    const out = execSync(
      `powershell -NoProfile -Command "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1}' -f $_.ProcessId, $_.ParentProcessId }"`,
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000 },
    );
    const parents = new Map();
    for (const line of String(out).split(/\r?\n/)) {
      const match = line.trim().match(/^(\d+)\s+(\d+)$/);
      if (match) parents.set(Number(match[1]), Number(match[2]));
    }
    return parents;
  } catch {
    return new Map();
  }
}

/**
 * Pids inside this script's own process tree. The cleanup must never reach a
 * replacement stack started by another tool (`tauri:dev` replaces a standalone
 * Vite, and the old wrapper's exit used to sweep the freshly started server).
 */
function listOwnedTreePids(parents = readProcessParents(), rootPid = process.pid) {
  const owned = new Set();
  for (const pid of parents.keys()) {
    let current = pid;
    for (let depth = 0; depth < 12 && current > 0; depth++) {
      if (current === rootPid) {
        owned.add(pid);
        break;
      }
      current = parents.get(current) ?? 0;
    }
  }
  return owned;
}

/** Resolve with the elapsed milliseconds once the backend answers a non-5xx response. */
function waitForHealth(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    let settled = false;
    const retry = () => {
      if (settled) return;
      if (Date.now() - startedAt >= timeoutMs) {
        settled = true;
        reject(new Error(`timed out after ${timeoutMs}ms waiting for ${url}`));
        return;
      }
      setTimeout(probe, 250);
    };
    const probe = () => {
      if (settled) return;
      const req = http.get(url, (res) => {
        res.resume();
        if (settled) return;
        if (res.statusCode && res.statusCode < 500) {
          settled = true;
          resolve(Date.now() - startedAt);
        } else {
          retry();
        }
      });
      req.on('error', retry);
      req.setTimeout(2000, () => req.destroy(new Error('health probe timeout')));
    };
    probe();
  });
}

async function main() {
  const runBackend = !target || target === 'backend' || target === 'tauri';
  // `tauri dev` runs tauri.conf.json's beforeDevCommand, which already owns the
  // Vite server on 5773. Starting one here too left a duplicate process fighting
  // for the same port. Only the plain frontend target starts Vite now.
  const runFrontend = !target || target === 'frontend';
  const runTauri = target === 'tauri';
  // The port must still be freed before Tauri starts even though this script no
  // longer owns the Vite process in `tauri` mode.
  const freeFrontendPort = !target || target === 'frontend' || target === 'tauri';

  const processes = [];

  // Snapshot what the cleanup is about to replace so the log proves the stack was
  // actually reset instead of silently reusing stale processes.
  const stale = {
    backend: runBackend ? listWindowsListenerPids(5779) : [],
    frontend: freeFrontendPort ? listWindowsListenerPids(5773) : [],
    desktop: listWindowsDevDesktopPids(),
  };

  // Clean up previous processes on ports 5773, 5779 and any running desktop instances
  console.log('[t-line] Cleaning up previous processes...');
  try {
    const { execSync } = require('child_process');
    if (process.platform === 'win32') {
      if (runBackend) {
        execSync('powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 5779 -State Listen -ErrorAction SilentlyContinue | Foreach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }"');
      }
      if (freeFrontendPort) {
        execSync('powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 5773 -State Listen -ErrorAction SilentlyContinue | Foreach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }"');
      }
      // Kill any running t-line desktop app instances
      execSync('powershell -NoProfile -Command "Get-Process -Name \'t-line*\' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue"');
      // Dev builds run as `app.exe` inside target\debug, so the name-based kill
      // above never matched an instance left over from a previous dev:tauri run.
      // Match the exact debug binary path to avoid touching unrelated "app" processes.
      execSync('powershell -NoProfile -Command "Get-Process -Name \'app\' -ErrorAction SilentlyContinue | Where-Object { $_.Path -like \'*\\desktop-tauri\\src-tauri\\target\\debug\\app.exe\' } | Stop-Process -Force -ErrorAction SilentlyContinue"');
    } else {
      if (runBackend) execSync('lsof -t -i:5779 | xargs kill -9 2>/dev/null || true');
      if (freeFrontendPort) execSync('lsof -t -i:5773 | xargs kill -9 2>/dev/null || true');
      // Kill any running t-line desktop app instances
      execSync('pkill -9 t-line 2>/dev/null || true');
      execSync('pkill -9 -f "desktop-tauri/src-tauri/target/debug/app" 2>/dev/null || true');
    }
    // Brief pause to allow OS to free ports
    await new Promise(resolve => setTimeout(resolve, 800));
  } catch (e) {
    // Ignore errors
  }

  const replaced = [];
  if (stale.backend.length) replaced.push(`backend :5779 pid ${stale.backend.join(',')}`);
  if (stale.frontend.length) replaced.push(`frontend :5773 pid ${stale.frontend.join(',')}`);
  if (stale.desktop.length) replaced.push(`desktop pid ${stale.desktop.join(',')}`);
  console.log(
    replaced.length
      ? `[t-line] Replaced previous stack: ${replaced.join(' | ')}`
      : '[t-line] No previous dev stack was running.',
  );

  if (runBackend) {
    const active = await checkPort(5779);
    if (active) {
      console.log('[t-line] Backend dev server is already running on port 5779.');
    } else {
      console.log('[t-line] Starting backend dev server...');
      // The TypeScript `backend/` workspace is gone; the Rust gateway is the
      // only backend. Keep the manifest path relative and the working
      // directory explicit so a workspace path with spaces cannot break the
      // `shell: true` command line.
      const backendArgs = ['run', '--manifest-path', 'backend-rs/Cargo.toml'];
      const backend = spawn('cargo', backendArgs, { stdio: 'inherit', shell: true, cwd: __dirname });
      processes.push(backend);
      backend.on('exit', (code) => {
        console.log(`[t-line] Backend process exited with code ${code}`);
        handleExit(code);
      });
    }
  }

  if (runFrontend) {
    const active = await checkPort(5773);
    if (active) {
      console.log('[t-line] Frontend dev server is already running on port 5773.');
    } else {
      console.log('[t-line] Starting frontend dev server...');
      const frontendArgs = ['run', '--cwd', 'frontend', 'dev'];
      const frontend = spawn(runner, frontendArgs, { stdio: 'inherit', shell: true });
      processes.push(frontend);
      frontend.on('exit', (code) => {
        console.log(`[t-line] Frontend process exited with code ${code}`);
        handleExit(code);
      });
    }
  }

  if (runTauri) {
    // Tauri attaches to the local backend before loading the authenticated desktop
    // view. Waiting for /api/health here makes startup deterministic: the window no
    // longer races a backend that is still installing dependencies or binding the
    // port, and a backend that never comes up fails loudly instead of silently.
    try {
      const elapsed = await waitForHealth('http://127.0.0.1:5779/api/health', 60000);
      const backendPids = listWindowsListenerPids(5779);
      console.log(
        `[t-line] Backend ready in ${elapsed}ms${backendPids.length ? ` (pid ${backendPids.join(',')})` : ''}.`,
      );
      console.log('[t-line] Stack ready: backend :5779 · vite :5773 (tauri-managed) · app (tauri-managed)');
    } catch (err) {
      console.error(`[t-line] Backend never became ready, aborting Tauri launch: ${err.message}`);
      handleExit(1);
      return;
    }

    console.log('[t-line] Starting Tauri dev...');
    const tauriArgs = ['run', '--cwd', 'desktop-tauri', 'tauri', 'dev'];
    const tauri = spawn(runner, tauriArgs, { stdio: 'inherit', shell: true });
    processes.push(tauri);
    tauri.on('exit', (code) => {
      console.log(`[t-line] Tauri process exited with code ${code}`);
      handleExit(code);
    });
  }

  let exiting = false;
  function handleExit(code) {
    if (exiting) return;
    exiting = true;
    for (const proc of processes) {
      killProcessTree(proc);
    }
    // Belt and braces: a backend grandchild can outlive its wrapper even
    // after a tree kill (e.g. the wrapper was already gone). Sweep the dev
    // ports so the next run never inherits an orphaned backend on 5779 — the
    // Rust shell refuses to attach to (or kill) an unverified occupant, which
    // is exactly how `tauri dev` used to dead-end on the error page.
    sweepDevPorts();
    process.exit(code || 0);
  }

  /**
   * Kill a spawned child and its whole tree. On Windows the children are
   * spawned through a shell (`shell: true`), so `proc.kill()` only signals
   * the `bun` wrapper and leaves `bun --watch src/server.ts` orphaned.
   */
  function killProcessTree(proc) {
    if (!proc || proc.pid == null) return;
    try {
      if (process.platform === 'win32') {
        execSync(`taskkill /PID ${proc.pid} /T /F`, { stdio: 'ignore' });
      } else {
        process.kill(-proc.pid, 'SIGTERM');
      }
    } catch (e) {
      try { proc.kill(); } catch (err) {}
    }
  }

  /** Terminate whatever still listens on the dev ports (best effort). */
  function sweepDevPorts() {
    if (process.platform !== 'win32') return;
    const owned = listOwnedTreePids();
    for (const port of [5779, 5773]) {
      for (const pid of listWindowsListenerPids(port)) {
        // Another tool may have replaced this stack already; only our own
        // children (including reparented grandchildren) are safe to kill.
        if (!owned.has(pid)) continue;
        try {
          execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' });
        } catch (e) {}
      }
    }
  }

  process.on('SIGINT', () => handleExit(0));
  process.on('SIGTERM', () => handleExit(0));
}

main().catch(err => {
  console.error('[t-line] Error starting servers:', err);
  process.exit(1);
});
