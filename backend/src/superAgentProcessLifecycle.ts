/**
 * Core process lifecycle: spawning, readiness detection and shutdown cleanup.
 *
 * Extracted from `superAgentBridge` so the WebSocket dispatcher only routes
 * messages, and so the spawn path can be reasoned about on its own:
 *
 * - the primary Core is spawned only after the verified port probe says `free`;
 *   a `occupied` or unverifiable listener is never adopted or killed;
 * - readiness trusts an authenticated probe, not merely a stdout banner;
 * - one startup lock covers the eager start and every WebSocket handler, so
 *   concurrent prompts cannot spawn a second Core;
 * - the child is terminated on backend exit (Windows: `taskkill /T /F`).
 *
 * `forceKillPort7888()` deliberately stays in the bridge: unsafe port-owner
 * termination remains disabled and is not part of spawning.
 */

import fs from 'fs';
import os from 'os';
import { spawn, execSync } from 'child_process';
import type WebSocket from 'ws';
import path from 'path';
import { resolveSuperAgentCorePort } from './superAgentCorePort';
import { selectSuperAgentLaunch } from './superAgentRuntime';
import { probeSuperAgentPort } from './superAgentPortProbe';
import { getCachedBunEnv } from './superAgentBunRuntime';
import { logSuperAgentEvent, logToSuperAgentFile } from './superAgentLog';

let autoSuperAgentProcess: any = null;
let isStartingSuperAgent = false;
let currentWorkspacePath = '';
let currentAgentMode = 'single';
let currentCustomArgs = '';

function pingPort7888(): Promise<boolean> {
  return probeSuperAgentPort(resolveSuperAgentCorePort()).then(state => state === 'compatible');
}

/** Callbacks queued while a spawn is in progress. Fired once server is ready or failed. */
let pendingStartCallbacks: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];

/**
 * Drain all pending callbacks — call resolve if ok, reject(err) if startup failed.
 */
function drainPendingCallbacks(err?: Error) {
  const cbs = pendingStartCallbacks.splice(0);
  for (const cb of cbs) {
    if (err) cb.reject(err);
    else cb.resolve();
  }
}

/**
 * Shared SuperAgent spawn implementation used by both startSuperAgentEager and
 * ensureSuperAgentServer. Eliminates code duplication and provides:
 *  - stdout capture for INSTANT ready detection (no polling delay)
 *  - stderr real-time logging + accumulation for error reporting
 *  - deferred exit check to handle shell-wrapper vs actual process exit
 *  - 500ms poll loop as fallback if the stdout ready marker is missed
 */
function spawnSuperAgentProcess(opts: {
  agentMode: string;
  customArgs: string;
  cwd: string;
  label: string;
  onReady: () => void;
  onFail: (reason: string) => void;
}): void {
  const { agentMode, customArgs, cwd, label, onReady, onFail } = opts;

  let launch;
  try {
    const extraArgs = customArgs && customArgs.trim() ? customArgs.trim().split(/\s+/) : [];
    launch = selectSuperAgentLaunch(process.env.TLINE_SUPERAGENT_SOURCE_DIR, agentMode, extraArgs);
  } catch (error: any) {
    isStartingSuperAgent = false;
    autoSuperAgentProcess = null;
    const message = String(error?.message || error);
    onFail(message);
    drainPendingCallbacks(new Error(message));
    return;
  }
  // Child processes inherit the backend identity. Require a matching Windows
  // token and a genuine EACCES/EPERM probe before spawning in strict mode.
  if (process.env.SUPERAGENT_REQUIRE_OS_SANDBOX === '1') {
    let problem = '';
    try {
      const expected = process.env.SUPERAGENT_OS_RUNNER_IDENTITY?.trim();
      const probe = process.env.SUPERAGENT_OS_DENIED_PROBE_PATH?.trim();
      if (process.platform !== 'win32' || !expected || !probe) throw new Error('Windows runner identity and denied probe are required');
      const actual = execSync('whoami.exe', { encoding: 'utf8', timeout: 3000 }).trim();
      if (actual.toLowerCase() !== expected.toLowerCase()) throw new Error('T-Line backend identity does not match configured runner');
      try {
        const fd = fs.openSync(probe, 'r');
        fs.closeSync(fd);
        throw new Error('Denied probe was readable');
      } catch (error: any) {
        if (error?.code !== 'EACCES' && error?.code !== 'EPERM') throw error;
      }
    } catch (error: any) { problem = String(error?.message || error); }
    if (problem) {
      const reason = 'OS isolation verification failed: ' + problem;
      isStartingSuperAgent = false;
      autoSuperAgentProcess = null;
      onFail(reason);
      drainPendingCallbacks(new Error(reason));
      return;
    }
  }
  const spawnArgs = launch.args;
  const { cmd: bunCmd, spawnEnv } = getCachedBunEnv();
  logToSuperAgentFile(`[Runtime] Selected ${launch.runtime} ${launch.version || 'version not yet verified'}`);
  const msgSpawning = `Spawning: ${bunCmd} ${spawnArgs.join(' ')} (cwd: ${cwd})`;
  console.log(`[${label}] ${msgSpawning}`);
  logToSuperAgentFile(`[${label}] ${msgSpawning}`);

  // Sentinel: prevents double-resolve when both stdout marker and poll see ready
  let resolved = false;
  let stderrOutput = '';

  function resolveReady() {
    if (resolved) return;
    resolved = true;
    isStartingSuperAgent = false;
    const msgReady = `SuperAgent server is ready on port 7888.`;
    console.log(`[${label}] ${msgReady}`);
    logToSuperAgentFile(`[${label}] ${msgReady}`);
    onReady();
    drainPendingCallbacks();
  }

  function resolveFailure(reason: string) {
    if (resolved) return;
    resolved = true;
    isStartingSuperAgent = false;
    autoSuperAgentProcess = null;
    const msgFailed = `Startup failed: ${reason}`;
    console.error(`[${label}] ${msgFailed}`);
    logToSuperAgentFile(`[${label}] ${msgFailed}`);
    onFail(reason);
    drainPendingCallbacks(new Error(reason));
  }

  try {
    autoSuperAgentProcess = spawn(bunCmd, spawnArgs, {
      cwd,
      shell: false,
      detached: false,
      env: spawnEnv,
      stdio: ['ignore', 'pipe', 'pipe']  // capture stdout + stderr
    });

    const msgPid = `PID: ${autoSuperAgentProcess.pid}`;
    console.log(`[${label}][debug] ${msgPid}`);
    logToSuperAgentFile(`[${label}][debug] ${msgPid}`);

    // stdout: instant ready detection via server's startup banner
    const READY_MARKER = /running at http/i;
    if (autoSuperAgentProcess.stdout) {
      autoSuperAgentProcess.stdout.setEncoding('utf8');
      autoSuperAgentProcess.stdout.on('data', (chunk: string) => {
        chunk.split(/\r?\n/).filter(Boolean).forEach(l => {
          console.log(`[${label}][stdout] ${l}`);
          logToSuperAgentFile(`[${label}][stdout] ${l}`);
        });
        if (!resolved && READY_MARKER.test(chunk)) {
          // A child can print a ready banner without serving an authenticated
          // SuperAgent protocol. Trust only the verified loopback probe.
          probeSuperAgentPort(resolveSuperAgentCorePort()).then(portState => {
            if (portState === 'compatible') resolveReady();
            else logToSuperAgentFile(
              `[${label}] Ignored stdout ready marker: authenticated probe = ${portState}`
            );
          }).catch(error => {
            logToSuperAgentFile(`[${label}] Ready probe failed: ${String(error)}`);
          });
        }
      });
    }

    // stderr: log live AND accumulate for error reporting on exit
    if (autoSuperAgentProcess.stderr) {
      autoSuperAgentProcess.stderr.setEncoding('utf8');
      autoSuperAgentProcess.stderr.on('data', (chunk: string) => {
        chunk.split(/\r?\n/).filter(Boolean).forEach(l => {
          console.log(`[${label}][stderr] ${l}`);
          logToSuperAgentFile(`[${label}][stderr] ${l}`);
        });
        stderrOutput += chunk;
        if (stderrOutput.length > 2000) stderrOutput = stderrOutput.slice(-2000);
      });
    }

    // exit: deferred ping to distinguish real crash vs shell-wrapper early exit
    autoSuperAgentProcess.on('exit', (code: any, signal: any) => {
      const msgExit = `Process exited: code=${code}, signal=${signal}`;
      console.log(`[${label}] ${msgExit}`);
      logToSuperAgentFile(`[${label}] ${msgExit}`);
      if (resolved) {
        // Post-startup crash — clear ref so next prompt triggers respawn
        autoSuperAgentProcess = null;
        return;
      }
      setTimeout(() => {
        if (resolved) return;
        pingPort7888().then((running) => {
          if (resolved) return;
          if (running) {
            logToSuperAgentFile(`[${label}] Server is running on port 7888 after shell wrapper exited.`);
            resolveReady();  // shell wrapper exited but server is actually up
          } else {
            const detail = stderrOutput.trim()
              ? `\n${stderrOutput.trim().slice(0, 400)}`
              : ' No error output. Run "bun x superagent --server" to diagnose.';
            resolveFailure(`Process exited with code ${code}.${detail}`);
          }
        });
      }, 2000);
    });

    autoSuperAgentProcess.on('error', (err: any) => {
      console.error(`[${label}] Spawn error:`, err);
      logToSuperAgentFile(`[${label}][error] Spawn error: ${err.message}`);
      resolveFailure(err.message);
    });

    // poll loop: fallback if stdout ready marker was missed
    const POLL_INTERVAL_MS = 500;
    const MAX_WAIT_MS = 20000;
    const startedAt = Date.now();
    const pollReady = () => {
      if (resolved) return;
      pingPort7888().then((ready) => {
        if (resolved) return;
        const elapsed = Math.round((Date.now() - startedAt) / 100) * 100;
        const msgPing = `ping 7888 → ${ready ? 'UP ✓' : 'not yet'} (${elapsed}ms)`;
        console.log(`[${label}][debug] ${msgPing}`);
        logToSuperAgentFile(`[${label}][debug] ${msgPing}`);
        if (ready) {
          resolveReady();
        } else if (Date.now() - startedAt >= MAX_WAIT_MS) {
          resolveFailure('Timed out after 20 seconds. Run "bun x superagent --server" to diagnose.');
        } else {
          setTimeout(pollReady, POLL_INTERVAL_MS);
        }
      });
    };
    setTimeout(pollReady, POLL_INTERVAL_MS);
  } catch (e: any) {
    resolveFailure(e.message);
  }
}

/**
 * Ensures a usable Core for one WebSocket channel: reuse the running one, queue
 * behind an in-flight spawn, or spawn after the verified port probe.
 */
export function ensureSuperAgentServer(
  workspacePath: string,
  agentMode: string,
  customArgs: string,
  ws: WebSocket,
  callback: () => void
): void {
  // Execution mode belongs to the /api/init session, not this shared listener.
  // Never terminate the core process (or other sessions/agents) on mode changes.
  // Custom startup flags remain pinned until an explicit supervised restart.
  if (autoSuperAgentProcess && currentCustomArgs !== customArgs) {
    ws.send(JSON.stringify({
      type: 'status',
      text: 'Startup flags have not changed on the running shared server. Use supervised core restart to apply them.'
    }));
  }

  // A spawn is already in flight — queue this callback to be resolved when it finishes
  if (isStartingSuperAgent) {
    logToSuperAgentFile('[WS-Agent] SuperAgent server startup already in flight. Queuing callback.');
    ws.send(JSON.stringify({ type: 'status', text: 'SuperAgent server is starting up...' }));
    pendingStartCallbacks.push({
      resolve: callback,
      reject: (err: Error) => {
        ws.send(JSON.stringify({ type: 'status', text: `SuperAgent startup failed: ${err.message}` }));
      }
    });
    return;
  }

  if (autoSuperAgentProcess) {
    if (autoSuperAgentProcess.killed || autoSuperAgentProcess.exitCode !== null) {
      autoSuperAgentProcess = null;
    } else {
      callback();
      return;
    }
  }

  // Mark as starting SYNCHRONOUSLY before the async ping so any concurrent
  // ensureSuperAgentServer / startSuperAgentEager call sees the flag immediately
  // and queues itself instead of racing to spawn a second server.
  isStartingSuperAgent = true;
  console.log('[WS-Agent][debug] ensureSuperAgentServer: acquired startup lock');

  // Before spawning, ping port 7888 — it may already be running externally.
  probeSuperAgentPort(resolveSuperAgentCorePort()).then((portState) => {
    if (portState === 'free' && resolveSuperAgentCorePort() !== 7888) {
      const message = 'Configured external Core is offline. Refusing to auto-start or take over a different port.';
      isStartingSuperAgent = false;
      ws.send(JSON.stringify({ type: 'status', text: message }));
      drainPendingCallbacks(new Error(message));
      return;
    }
    if (portState === 'occupied') {
      const message = 'Port 7888 is occupied by an unverified or unauthorized HTTP service. Refusing to launch or terminate a process.';
      logToSuperAgentFile('[WS-Agent] ' + message);
      isStartingSuperAgent = false;
      ws.send(JSON.stringify({ type: 'status', text: message }));
      drainPendingCallbacks(new Error(message));
      return;
    }
    if (portState === 'compatible') {
      const msgAlready = 'SuperAgent server already running on port 7888. Skipping spawn.';
      console.log(`[WS-Agent] ${msgAlready}`);
      logToSuperAgentFile(`[WS-Agent] ${msgAlready}`);
      isStartingSuperAgent = false;
      currentWorkspacePath = workspacePath;
      currentAgentMode = agentMode;
      currentCustomArgs = customArgs;
      callback();
      drainPendingCallbacks();
      return;
    }

    ws.send(JSON.stringify({ type: 'status', text: 'Auto-starting SuperAgent server on port 7888...' }));

    currentWorkspacePath = workspacePath;
    currentAgentMode = agentMode;
    currentCustomArgs = customArgs;

    const resolvedCwd = (workspacePath.startsWith('ssh:') || workspacePath.startsWith('ssh://') || workspacePath.startsWith('chain:'))
      ? process.cwd()
      : workspacePath;

    spawnSuperAgentProcess({
      agentMode,
      customArgs,
      cwd: resolvedCwd,
      label: 'WS-Agent',
      onReady: () => {
        const workspaceLabel = workspacePath.startsWith('ssh:') || workspacePath.startsWith('chain:') 
          ? workspacePath 
          : path.basename(workspacePath);
        ws.send(JSON.stringify({ type: 'status', text: `Connected to SuperAgent server (${workspaceLabel})` }));
        callback();
      },
      onFail: (reason) => {
        ws.send(JSON.stringify({ type: 'status', text: `SuperAgent failed to start: ${reason}` }));
      }
    });
  });
}

/**
 * Eagerly starts the SuperAgent server once at backend startup.
 * No WebSocket required — status messages go to console only.
 * If the server is already running on port 7888, this is a no-op.
 * Subsequent calls from WS handlers will see the server is up and skip spawning.
 */
export function startSuperAgentEager(agentMode: string = 'single', customArgs: string = ''): void {
  // Already running or starting → skip
  if (isStartingSuperAgent || autoSuperAgentProcess) return;

  // Mark as starting SYNCHRONOUSLY before the async ping — same race-prevention
  // as ensureSuperAgentServer above.
  isStartingSuperAgent = true;
  console.log('[WS-Agent][debug] startSuperAgentEager: acquired startup lock');

  probeSuperAgentPort(resolveSuperAgentCorePort()).then((portState) => {
    if (portState === 'free' && resolveSuperAgentCorePort() !== 7888) {
      isStartingSuperAgent = false;
      drainPendingCallbacks(new Error('Configured external Core is offline. No automatic takeover on a non-default port.'));
      return;
    }
    if (portState === 'occupied') {
      const message = 'Port 7888 is occupied by an unverified/unauthorized service. Eager startup refused; no process terminated.';
      logToSuperAgentFile('[WS-Agent-Eager] ' + message);
      isStartingSuperAgent = false;
      drainPendingCallbacks(new Error(message));
      return;
    }
    if (portState === 'compatible') {
      const msgEager = 'SuperAgent server already running on port 7888 (eager check). Skipping spawn.';
      console.log(`[WS-Agent] ${msgEager}`);
      logToSuperAgentFile(`[WS-Agent] ${msgEager}`);
      isStartingSuperAgent = false;
      currentAgentMode = agentMode;
      currentCustomArgs = customArgs;
      drainPendingCallbacks();
      return;
    }

    currentAgentMode = agentMode;
    currentCustomArgs = customArgs;

    spawnSuperAgentProcess({
      agentMode,
      customArgs,
      cwd: process.cwd(),            // backend's own cwd, not a workspace path
      label: 'WS-Agent-Eager',
      onReady: () => {
        logSuperAgentEvent('system', { message: 'Eager SuperAgent server ready' });
      },
      onFail: (reason) => {
        logSuperAgentEvent('system_error', { message: 'Eager SuperAgent startup failed', reason });
      }
    });
  });
}

// Clean up child process on exit
process.on('exit', () => {
  if (autoSuperAgentProcess) {
    const isWin = os.platform() === 'win32';
    const pid = autoSuperAgentProcess.pid;
    if (pid) {
      const msgCleanup = `Cleaning up SuperAgent process (PID: ${pid}) on backend exit...`;
      console.log(`[WS-Agent] ${msgCleanup}`);
      logToSuperAgentFile(`[WS-Agent] ${msgCleanup}`);
      try {
        if (isWin) {
          execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' });
        } else {
          autoSuperAgentProcess.kill('SIGKILL');
        }
      } catch (e) {
        // Already dead or permission error
      }
    }
    autoSuperAgentProcess = null;
  }
});
