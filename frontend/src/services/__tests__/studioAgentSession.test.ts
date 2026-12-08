import { describe, expect, it } from 'vitest';
import {
  buildStudioAgentSocketTarget,
  studioAgentSessionIdFor,
} from '../studioAgentSession';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('studioAgentSession', () => {
  it('keeps one stable studio-prefixed id per workspace when no project is open', () => {
    const storage = memoryStorage();
    const first = studioAgentSessionIdFor('C:/work/demo', undefined, storage);
    const second = studioAgentSessionIdFor('C:/work/demo', undefined, storage);
    expect(first).toMatch(/^studio-[0-9a-f-]{36}$/);
    expect(second).toBe(first);
    expect(studioAgentSessionIdFor('C:/work/other', undefined, storage)).not.toBe(first);
  });

  it('opens a separate conversation per project and returns to it later', () => {
    const storage = memoryStorage();
    const intro = studioAgentSessionIdFor('C:/work/demo', 'studio-intro', storage);
    const outro = studioAgentSessionIdFor('C:/work/demo', 'studio-outro', storage);

    expect(intro).not.toBe(outro);
    expect(studioAgentSessionIdFor('C:/work/demo', 'studio-intro', storage)).toBe(intro);
    expect(studioAgentSessionIdFor('C:/work/demo', 'studio-outro', storage)).toBe(outro);
    // A workspace-wide thread is not reused for a project, and vice versa.
    expect(studioAgentSessionIdFor('C:/work/demo', undefined, storage)).not.toBe(intro);
  });

  it('reuses a stored id and replaces a non-studio value', () => {
    const storage = memoryStorage();
    storage.setItem('tline.studioAgentSession.v2.C:/work/demo::@workspace', 'studio-stored-id');
    expect(studioAgentSessionIdFor('C:/work/demo', undefined, storage)).toBe('studio-stored-id');

    storage.setItem('tline.studioAgentSession.v2.C:/work/demo::@workspace', 'sess_wrong');
    expect(studioAgentSessionIdFor('C:/work/demo', undefined, storage)).toMatch(/^studio-/);
  });

  it('builds an authenticated bridge URL with the studio profile', () => {
    const target = buildStudioAgentSocketTarget('C:/work/demo', 'studio-abc', {
      protocol: 'http:',
      host: '127.0.0.1:5773',
    });
    expect(target.url.startsWith('ws://127.0.0.1:5779/api/superagent?')).toBe(true);
    const query = new URL(target.url).searchParams;
    expect(query.get('workspace')).toBe('C:/work/demo');
    expect(query.get('agentProfile')).toBe('studio');
    expect(query.get('sessionId')).toBe('studio-abc');
    expect(query.get('agentMode')).toBe('single');
  });

  it('uses wss for https hosts without rewriting other ports', () => {
    const target = buildStudioAgentSocketTarget('C:/work/demo', 'studio-abc', {
      protocol: 'https:',
      host: 'desktop.example:8443',
    });
    expect(target.url.startsWith('wss://desktop.example:8443/api/superagent?')).toBe(true);
  });
});
