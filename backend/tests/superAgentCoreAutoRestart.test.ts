import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  autoRestartDelayMs,
  resolveAutoRestartPolicy,
} from '../src/superAgentProcessLifecycle';

const tmp: string[] = [];
afterEach(() => {
  for (const dir of tmp.splice(0)) fs.rmSync(dir, { force: true, recursive: true });
});

function stagingProfile() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'core-auto-restart-'));
  tmp.push(root);
  const profile = path.join(root, 'core');
  fs.mkdirSync(profile);
  return { root, profile };
}

describe('SuperAgent Core automatic restart', () => {
  it('backs off exponentially and caps the delay at one minute', () => {
    expect(autoRestartDelayMs(1)).toBe(2000);
    expect(autoRestartDelayMs(2)).toBe(4000);
    expect(autoRestartDelayMs(3)).toBe(8000);
    expect(autoRestartDelayMs(5)).toBe(32000);
    expect(autoRestartDelayMs(6)).toBe(60000);
    expect(autoRestartDelayMs(50)).toBe(60000);
    expect(autoRestartDelayMs(0)).toBe(2000);
    expect(autoRestartDelayMs(Number.NaN)).toBe(2000);
  });

  it('restarts only the default primary Core', () => {
    expect(resolveAutoRestartPolicy({})).toEqual({
      enabled: true,
      reason: 'Primary Core may be started automatically.',
    });
  });

  it('respects the eager-start opt-out', () => {
    const policy = resolveAutoRestartPolicy({ TLINE_SKIP_SUPERAGENT_AUTOSTART: '1' });
    expect(policy.enabled).toBe(false);
    expect(policy.reason).toContain('TLINE_SKIP_SUPERAGENT_AUTOSTART');
  });

  it('never restarts a testing / supervised-external Core', () => {
    const { root, profile } = stagingProfile();
    const policy = resolveAutoRestartPolicy({
      TLINE_SUPERAGENT_RUNTIME: 'testing',
      TLINE_SUPERAGENT_CORE_PORT: '58922',
      TLINE_SUPERAGENT_OWNER_MODE: 'supervised-external',
      SUPERAGENT_CONFIG_DIR: profile,
    }, root);
    expect(policy.enabled).toBe(false);
    expect(policy.reason).toContain('testing');
  });

  it('never restarts a primary Core on a non-default port', () => {
    const policy = resolveAutoRestartPolicy({ TLINE_SUPERAGENT_CORE_PORT: '58922' });
    expect(policy.enabled).toBe(false);
  });

  it('fails closed when the runtime target is invalid', () => {
    const policy = resolveAutoRestartPolicy({ TLINE_SUPERAGENT_RUNTIME: 'bogus' });
    expect(policy.enabled).toBe(false);
    expect(policy.reason).toContain('not eligible');
  });
});
