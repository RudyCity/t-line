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
    // The spawn/ensure block lives in the Rust gateway; the invariant moved with
    // it instead of being dropped: mode changes never kill a shared Core.
    const source = readFileSync(
      path.resolve(process.cwd(), '../backend-rs/src/superagent_start.rs'), 'utf8');
    const start = source.indexOf('pub async fn ensure_core');
    const end = source.indexOf('async fn wait_ready', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const ensureFunction = source.slice(start, end);
    expect(ensureFunction).not.toContain('taskkill');
    expect(ensureFunction).not.toContain('.kill(');
    expect(ensureFunction).toContain('auto_start_core_allowed');
  });
});
