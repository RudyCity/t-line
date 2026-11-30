import path from 'path';
import fs from 'fs';
import os from 'os';
import { execSync } from 'child_process';
import { logToSuperAgentFile } from './superAgentLog';

let cachedBunEnv: { cmd: string; spawnEnv: NodeJS.ProcessEnv } | null = null;

/**
 * Resolves the bun executable and returns a spawn-safe { cmd, env } pair.
 *
 * Problem: bun installs to ~/.bun/bin which is in the user's interactive PATH
 * but not necessarily in the PATH inherited by Node child processes.
 * We resolve the absolute path at runtime so spawn always works.
 */
export function resolveBunEnv(): { cmd: string; spawnEnv: NodeJS.ProcessEnv } {
  const isWin = os.platform() === 'win32';
  // Installed T-Line ships its own Bun binary. Reuse this exact executable
  // when launching SuperAgent, even on PCs with no global Bun or Node.
  const bundled = process.env.TLINE_BUN_RUNTIME
    || ((process.versions as any).bun ? process.execPath : '');
  if (bundled && fs.existsSync(bundled)) {
    const dir = path.dirname(bundled);
    const patchedPath = dir + path.delimiter + (process.env.PATH || '');
    return { cmd: bundled, spawnEnv: {
      ...process.env, PATH: patchedPath, TLINE_BUN_RUNTIME: bundled
    } };
  }

  const msgPlatform = `resolveBunEnv() — platform=${os.platform()}`;
  console.log(`[WS-Agent][debug] ${msgPlatform}`);
  logToSuperAgentFile(`[debug] ${msgPlatform}`);

  const msgPath = `process.env.PATH = ${process.env.PATH}`;
  console.log(`[WS-Agent][debug] ${msgPath}`);
  logToSuperAgentFile(`[debug] ${msgPath}`);

  // 1. Try to find bun via where / which (uses inherited PATH)
  try {
    const whereCmd = isWin ? 'where bun 2>nul' : 'which bun 2>/dev/null';
    console.log(`[WS-Agent][debug] Trying: ${whereCmd}`);
    logToSuperAgentFile(`[debug] Trying: ${whereCmd}`);

    const found = execSync(
      whereCmd,
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).split(/\r?\n/)[0].trim();

    const msgResult = `where/which result: "${found}" — exists=${fs.existsSync(found)}`;
    console.log(`[WS-Agent][debug] ${msgResult}`);
    logToSuperAgentFile(`[debug] ${msgResult}`);

    if (found && fs.existsSync(found)) {
      const msgResolved = `Resolved bun via PATH: ${found}`;
      console.log(`[WS-Agent][debug] ${msgResolved}`);
      logToSuperAgentFile(`[debug] ${msgResolved}`);
      return { cmd: found, spawnEnv: { ...process.env } };
    }
  } catch (e: any) {
    const msgFailed = `where/which failed: ${e.message}`;
    console.log(`[WS-Agent][debug] ${msgFailed}`);
    logToSuperAgentFile(`[debug] ${msgFailed}`);
  }

  // 2. Check the default bun install location: ~/.bun/bin/bun[.exe]
  const bunBinDir = path.join(os.homedir(), '.bun', 'bin');
  const bunExe = path.join(bunBinDir, isWin ? 'bun.exe' : 'bun');
  const msgChecking = `Checking fallback path: ${bunExe} — exists=${fs.existsSync(bunExe)}`;
  console.log(`[WS-Agent][debug] ${msgChecking}`);
  logToSuperAgentFile(`[debug] ${msgChecking}`);

  if (fs.existsSync(bunExe)) {
    const sep = isWin ? ';' : ':';
    const patchedPath = `${bunBinDir}${sep}${process.env.PATH || ''}`;
    const msgFallback = `Resolved bun via fallback: ${bunExe}`;
    console.log(`[WS-Agent][debug] ${msgFallback}`);
    logToSuperAgentFile(`[debug] ${msgFallback}`);

    const msgPatchedPath = `Patched PATH = ${patchedPath}`;
    console.log(`[WS-Agent][debug] ${msgPatchedPath}`);
    logToSuperAgentFile(`[debug] ${msgPatchedPath}`);

    return { cmd: bunExe, spawnEnv: { ...process.env, PATH: patchedPath } };
  }

  // 3. Last resort — just use 'bun' and hope the OS can resolve it
  const msgLastResort = 'Could not resolve bun path anywhere. Falling back to plain "bun".';
  console.warn(`[WS-Agent][debug] ${msgLastResort}`);
  logToSuperAgentFile(`[warn] ${msgLastResort}`);
  return { cmd: 'bun', spawnEnv: { ...process.env } };
}

/** Returns cached bun env; resolves and caches on first call. */
export function getCachedBunEnv(): { cmd: string; spawnEnv: NodeJS.ProcessEnv } {
  if (!cachedBunEnv) cachedBunEnv = resolveBunEnv();
  return cachedBunEnv;
}
