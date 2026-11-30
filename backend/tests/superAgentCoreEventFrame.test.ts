import { describe, expect, it } from 'vitest';
import {
  CORE_EVENT_ID_FIELD,
  withCoreEventId,
} from '../src/superAgentCoreEventFrame';

describe('withCoreEventId', () => {
  it('appends the Core event id without touching the existing frame', () => {
    const frame = JSON.stringify({ type: 'agent_event', event: { type: 'text_delta', text: 'x' } });
    const forwarded = JSON.parse(withCoreEventId(frame, '41'));

    expect(forwarded).toEqual({
      type: 'agent_event',
      event: { type: 'text_delta', text: 'x' },
      [CORE_EVENT_ID_FIELD]: '41',
    });
    // An older client keeps parsing the original fields.
    expect(forwarded.type).toBe('agent_event');
    expect(forwarded.event.text).toBe('x');
  });

  it('returns the payload untouched when there is no usable id', () => {
    const frame = '{"type":"permission_required"}';
    expect(withCoreEventId(frame)).toBe(frame);
    expect(withCoreEventId(frame, '')).toBe(frame);
    expect(withCoreEventId(frame, '   ')).toBe(frame);
    expect(withCoreEventId(frame, null)).toBe(frame);
  });

  it('leaves non-object and non-JSON payloads byte-identical', () => {
    expect(withCoreEventId('not json', '7')).toBe('not json');
    expect(withCoreEventId('[1,2]', '7')).toBe('[1,2]');
    expect(withCoreEventId('"text"', '7')).toBe('"text"');
    expect(withCoreEventId('null', '7')).toBe('null');
  });

  it('serialises numeric ids as strings', () => {
    expect(JSON.parse(withCoreEventId('{"a":1}', 12))).toEqual({ a: 1, [CORE_EVENT_ID_FIELD]: '12' });
  });
});
