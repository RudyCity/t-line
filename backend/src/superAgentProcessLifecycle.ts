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
import type { SuperAgentPortState } from './superAgentPortProbe';
import { resolveRuntimeTarget } from './superAgentRuntimeTarget';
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

// ---------------------------------------------------------------------------
// Automatic Core restart
//
// A verified primary Core that T-Line spawned (or adopted on 7888) must not
// stay dead until the user types again. The watchdog below observes the child
// and, when it was adopted from another process, the authenticated port probe.
// It reuses the exact spawn path, so every restart still passes the free-port
// probe and ownership checks; testing / supervised-external targets never
// restart, and no listener is adopted or killed without a verified ping.
// ---------------------------------------------------------------------------

const AUTO_RESTART_BASE_DELAY_MS = 2000;
const AUTO_RESTART_MAX_DELAY_MS = 60000;
const AUTO_RESTART_MAX_ATTEMPTS = 8;
/** A Core that stayed up this long resets the crash-loop budget. */
const CORE_STABLE_WINDOW_MS = 60000;
const CORE_WATCHDOG_INTERVAL_MS = 15000;

let shuttingDown = false;
let watchdogArmed = false;
let watchdogTimer: NodeJS.Timeout | null = null;
let restartTimer: NodeJS.Timeout | null = null;
let coreReadyAt = 0;
let restartAttempt = 0;
let restartPaused = false;
let lastObservedPortState: SuperAgentPortState | null = null;
let coreStatusListener: ((text: string) => void) | null = null;

/** Console/bridge sink for human-visible auto-restart notices. */
export function setSuperAgentCoreStatusListener(listener: ((text: string) => void) | null): void {
  coreStatusListener = listener;
}

function notifyCoreStatus(text: string): void {
  try {
    coreStatusListener?.(text);
  } catch {
    // A broken socket must never break the restart loop.
  }
}

/**
 * Auto-restart is a primary-only capability. It also respects the existing
 * eager-start opt-out and fails closed when the runtime target is invalid.
 */
export function resolveAutoRestartPolicy(
  env: NodeJS.ProcessEnv = process.env,
  stageRoot?: string,
): { enabled: boolean; reason: string } {
  if (env.TLINE_SKIP_SUPERAGENT_AUTOSTART === '1') {
    return { enabled: false, reason: 'Automatic startup is disabled by TLINE_SKIP_SUPERAGENT_AUTOSTART.' };
  }
  try {
    const target = resolveRuntimeTarget(env, stageRoot);
    if (!target.autoStartCoreAllowed) {
      return {
        enabled: false,
        reason: `Runtime target "${target.selected}" does not permit starting a Core.`,
      };
    }
    return { enabled: true, reason: 'Primary Core may be started automatically.' };
  } catch (error: any) {
    return {
      enabled: false,
      reason: `Runtime target is not eligible for auto-start: ${String(error?.message || error)}`,
    };
  }
}

/** Exponential backoff: 2s, 4s, 8s … capped at 60s. */
export function autoRestartDelayMs(attempt: number): number {
  const normalized = Number.isFinite(attempt) ? Math.max(1, Math.floor(attempt)) : 1;
  return Math.min(AUTO_RESTART_MAX_DELAY_MS, AUTO_RESTART_BASE_DELAY_MS * 2 ** (normalized - 1));
}

function observeHealthyCore(): void {
  if (!coreReadyAt) {
    coreReadyAt = Date.now();
    return;
  }
  if (Date.now() - coreReadyAt < CORE_STABLE_WINDOW_MS) return;
  coreReadyAt = Date.now();
  if (restartAttempt === 0 && !restartPaused) return;
  restartAttempt = 0;
  restartPaused = false;
  logToSuperAgentFile('[Core-AutoRestart] Core stayed healthy for 60s; restart budget reset.');
  notifyCoreStatus('SuperAgent Core is healthy again; auto-restart budget reset.');
}

/** Full spawn lock is held, so the crash happened outside a startup attempt. */
function scheduleCoreAutoRestart(trigger: string): void {
  if (shuttingDown || restartTimer || isStartingSuperAgent) return;
  if (autoSuperAgentProcess && !autoSuperAgentProcess.killed && autoSuperAgentProcess.exitCode === null) return;
  const policy = resolveAutoRestartPolicy();
  if (!policy.enabled) return;
  if (restartPaused) return;
  if (restartAttempt >= AUTO_RESTART_MAX_ATTEMPTS) {
    restartPaused = true;
    const message = `SuperAgent Core auto-restart paused after ${AUTO_RESTART_MAX_ATTEMPTS} failed attempts. Send a prompt or restart T-Line to try again.`;
    console.error(`[WS-Agent][auto-restart] ${message}`);
    logToSuperAgentFile(`[Core-AutoRestart] ${message}`);
    notifyCoreStatus(message);
    return;
  }
  restartAttempt += 1;
  const delayMs = autoRestartDelayMs(restartAttempt);
  const message = `SuperAgent Core stopped (${trigger}). Auto-restart attempt ${restartAttempt}/${AUTO_RESTART_MAX_ATTEMPTS} in ${Math.round(delayMs / 1000)}s.`;
  console.log(`[WS-Agent][auto-restart] ${message}`);
  logToSuperAgentFile(`[Core-AutoRestart] ${message}`);
  notifyCoreStatus(message);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    void runCoreAutoRestart();
  }, delayMs);
}

/** A prompt-driven start is an explicit operator retry; clear crash-loop limits. */
function resetCoreRestartBudget(): void {
  restartAttempt = 0;
  restartPaused = false;
  coreReadyAt = Date.now();
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
}

function resolveRestartCwd(): string {
  const workspace = currentWorkspacePath;
  if (!workspace || workspace.startsWith('ssh:') || workspace.startsWith('ssh://') || workspace.startsWith('chain:')) {
    return process.cwd();
  }
  return workspace;
}

async function runCoreAutoRestart(): Promise<void> {
  if (shuttingDown || isStartingSuperAgent) return;
  if (autoSuperAgentProcess && !autoSuperAgentProcess.killed && autoSuperAgentProcess.exitCode === null) return;
  const policy = resolveAutoRestartPolicy();
  if (!policy.enabled) return;

  // Same synchronous lock as the prompt path: a concurrent prompt now queues
  // behind this restart instead of spawning a second Core.
  isStartingSuperAgent = true;

  let portState: SuperAgentPortState;
  try {
    portState = await probeSuperAgentPort(resolveSuperAgentCorePort());
  } catch {
    portState = 'occupied';
  }

  if (shuttingDown) {
    isStartingSuperAgent = false;
    drainPendingCallbacks(new Error('Backend is shutting down.'));
    return;
  }
  if (portState === 'compatible') {
    isStartingSuperAgent = false;
    observeHealthyCore();
    logToSuperAgentFile('[Core-AutoRestart] A verified Core answered during restart; no spawn needed.');
    drainPendingCallbacks();
    return;
  }
  if (portState === 'occupied') {
    isStartingSuperAgent = false;
    const message = 'Core port is occupied by an unverified listener. Automatic restart refused; no process will be terminated.';
    logToSuperAgentFile(`[Core-AutoRestart] ${message}`);
    drainPendingCallbacks(new Error(message));
    return;
  }

  logToSuperAgentFile('[Core-AutoRestart] Port is free; respawning the primary Core.');
  spawnSuperAgentProcess({
    agentMode: currentAgentMode,
    customArgs: currentCustomArgs,
    cwd: resolveRestartCwd(),
    label: 'WS-Agent-AutoRestart',
    onReady: () => {
      observeHealthyCore();
      logToSuperAgentFile('[Core-AutoRestart] Core is ready after automatic restart.');
      notifyCoreStatus('SuperAgent Core auto-restart succeeded and is ready.');
    },
    onFail: () => {
      // resolveFailure already scheduled the next attempt; keep this silent.
    },
  });
}

async function runCoreWatchdogTick(): Promise<void> {
  if (shuttingDown || !resolveAutoRestartPolicy().enabled) return;
  if (restartTimer || isStartingSuperAgent) return;
  // A live child is the cheapest health signal; probe only when it is gone or
  // was never ours (a Core adopted on 7888).
  if (autoSuperAgentProcess && !autoSuperAgentProcess.killed && autoSuperAgentProcess.exitCode === null) {
    observeHealthyCore();
    return;
  }
  let portState: SuperAgentPortState;
  try {
    portState = await probeSuperAgentPort(resolveSuperAgentCorePort());
  } catch {
    portState = 'occupied';
  }
  if (shuttingDown) return;
  if (portState === 'compatible') {
    observeHealthyCore();
    if (lastObservedPortState !== 'compatible') {
      logToSuperAgentFile('[Core-AutoRestart] Verified Core is running; watchdog standing by.');
    }
    lastObservedPortState = 'compatible';
    return;
  }
  if (portState === 'occupied') {
    if (lastObservedPortState !== 'occupied') {
      logToSuperAgentFile('[Core-AutoRestart] Port is occupied by an unverified listener; not spawning.');
    }
    lastObservedPortState = 'occupied';
    return;
  }
  if (lastObservedPortState !== 'free') {
    logToSuperAgentFile('[Core-AutoRestart] Watchdog found the Core offline.');
  }
  lastObservedPortState = 'free';
  scheduleCoreAutoRestart('watchdog found the Core offline');
}

/**
 * Arms the primary-only Core watchdog. Idempotent; a no-op for testing,
 * supervised-external, non-default ports and TLINE_SKIP_SUPERAGENT_AUTOSTART.
 */
export function startSuperAgentWatchdog(): void {
  if (watchdogArmed) return;
  watchdogArmed = true;
  const policy = resolveAutoRestartPolicy();
  if (!policy.enabled) {
    logToSuperAgentFile(`[Core-AutoRestart] Watchdog not armed: ${policy.reason}`);
    return;
  }
  watchdogTimer = setInterval(() => {
    void runCoreWatchdogTick();
  }, CORE_WATCHDOG_INTERVAL_MS);
  logToSuperAgentFile('[Core-AutoRestart] Watchdog armed for the primary Core.');
}

/** Stops all timers and blocks further restart scheduling. */
export function stopSuperAgentWatchdog(): void {
  shuttingDown = true;
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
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
  // Identity of this attempt. A late exit/ready from a superseded child must
  // never clear or drain the state of the newer one.
  let child: any = null;

  function resolveReady() {
    if (resolved) return;
    resolved = true;
    isStartingSuperAgent = false;
    observeHealthyCore();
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
    if (autoSuperAgentProcess === child) autoSuperAgentProcess = null;
    const msgFailed = `Startup failed: ${reason}`;
    console.error(`[${label}] ${msgFailed}`);
    logToSuperAgentFile(`[${label}] ${msgFailed}`);
    onFail(reason);
    drainPendingCallbacks(new Error(reason));
    scheduleCoreAutoRestart('startup failed');
  }

  try {
    child = spawn(bunCmd, spawnArgs, {
      cwd,
      shell: false,
      detached: false,
      env: spawnEnv,
      stdio: ['ignore', 'pipe', 'pipe']  // capture stdout + stderr
    });
    autoSuperAgentProcess = child;

    const msgPid = `PID: ${child.pid}`;
    console.log(`[${label}][debug] ${msgPid}`);
    logToSuperAgentFile(`[${label}][debug] ${msgPid}`);

    // stdout: instant ready detection via server's startup banner
    const READY_MARKER = /running at http/i;
    if (child.stdout) {
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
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
    if (child.stderr) {
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        chunk.split(/\r?\n/).filter(Boolean).forEach(l => {
          console.log(`[${label}][stderr] ${l}`);
          logToSuperAgentFile(`[${label}][stderr] ${l}`);
        });
        stderrOutput += chunk;
        if (stderrOutput.length > 2000) stderrOutput = stderrOutput.slice(-2000);
      });
    }

    // exit: deferred ping to distinguish real crash vs shell-wrapper early exit
    child.on('exit', (code: any, signal: any) => {
      const msgExit = `Process exited: code=${code}, signal=${signal}`;
      console.log(`[${label}] ${msgExit}`);
      logToSuperAgentFile(`[${label}] ${msgExit}`);
      if (resolved) {
        // Post-startup crash: release only this attempt's reference, then let
        // the watchdog bring the primary Core back without waiting for a prompt.
        if (autoSuperAgentProcess === child) autoSuperAgentProcess = null;
        const uptimeMs = coreReadyAt ? Date.now() - coreReadyAt : 0;
        coreReadyAt = 0;
        if (uptimeMs >= CORE_STABLE_WINDOW_MS) {
          restartAttempt = 0;
          restartPaused = false;
        }
        scheduleCoreAutoRestart(`process exited (code=${code}, signal=${signal})`);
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

    child.on('error', (err: any) => {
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
          // This child never passed the authenticated readiness probe. Stop the
          // process we spawned before scheduling a retry, so a slow starter
          // cannot overlap a second Core on the same port. This targets only
          // our own unready child, never an adopted port owner.
          try {
            const pid = child?.pid;
            if (pid && os.platform() === 'win32') {
              execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' });
            } else if (child) {
              child.kill('SIGKILL');
            }
          } catch {
            // Already exited between the probe and the kill.
          }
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
  startSuperAgentWatchdog();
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
      observeHealthyCore();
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
        resetCoreRestartBudget();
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
  startSuperAgentWatchdog();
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
      observeHealthyCore();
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
  stopSuperAgentWatchdog();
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
