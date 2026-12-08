import { describe, expect, it } from 'vitest';
import {
  isStudioAgentSessionId,
  resolveStudioAgentProfile,
  validateStudioAgentProfileQuery,
} from '../src/studioAgentSession';

describe('studioAgentSession (backend)', () => {
  it('accepts only the studio profile and studio-prefixed ids', () => {
    expect(resolveStudioAgentProfile('studio')).toBe('studio');
    expect(resolveStudioAgentProfile('Studio ')).toBe('studio');
    expect(resolveStudioAgentProfile('other')).toBeUndefined();
    expect(isStudioAgentSessionId('studio-12345678-abcd')).toBe(true);
    expect(isStudioAgentSessionId('sess_12345678')).toBe(false);
  });

  it('refuses a studio profile without a studio session id', () => {
    expect(validateStudioAgentProfileQuery('studio', 'studio-12345678-abcd')).toBeNull();
    expect(validateStudioAgentProfileQuery('studio', 'regular-chat-1')).toMatch(/studio-/);
    expect(validateStudioAgentProfileQuery('studio', undefined)).toMatch(/studio-/);
    expect(validateStudioAgentProfileQuery(undefined, 'regular-chat-1')).toBeNull();
  });
});
