import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { resolveAgentChatModeSwitch, resolveAgentChatMode } from '../agentModeSession';

describe('desktop agent mode isolation', () => {
  it('normalizes the retired multi mode away instead of opening a second session', () => {
    // SuperAgent retired `--multi`; only single-agent is runnable, so a legacy
    // request resolves to single and never asks for a new session.
    expect(resolveAgentChatModeSwitch('single', 'multi')).toEqual({
      mode: 'single', createSession: false,
    });
    expect(resolveAgentChatModeSwitch('single', 'single').createSession).toBe(false);
    expect(resolveAgentChatMode('multi')).toBe('single');
    expect(resolveAgentChatMode('single')).toBe('single');
    expect(resolveAgentChatMode(undefined)).toBe('single');
  });

  it('does not terminate the shared runtime when a client switches mode', () => {
    // The spawn/ensure block moved to the process lifecycle module; the
    // invariant moved with it instead of being dropped.
    const source = readFileSync(
      path.resolve(process.cwd(), '../backend/src/superAgentProcessLifecycle.ts'), 'utf8');
    const start = source.indexOf('export function ensureSuperAgentServer(');
    const end = source.indexOf('export function startSuperAgentEager(', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const ensureFunction = source.slice(start, end);
    expect(ensureFunction).not.toContain('taskkill /pid');
    expect(ensureFunction).not.toContain('autoSuperAgentProcess.kill(');
    expect(ensureFunction).toContain('Execution mode belongs to the /api/init session');
  });
});
