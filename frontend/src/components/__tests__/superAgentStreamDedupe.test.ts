import { describe, expect, it } from 'vitest';
import { dedupeRedundantThoughts, mergeStreamChunk, StreamLikeMessage } from '../superAgentStreamDedupe';

describe('mergeStreamChunk', () => {
  it('appends genuinely new deltas in order', () => {
    expect(mergeStreamChunk('Analyzing the ', 'timeline store.')).toBe('Analyzing the timeline store.');
  });

  it('does not duplicate a replayed identical frame', () => {
    const accumulated = 'Inspecting the renderer contract.';
    expect(mergeStreamChunk(accumulated, accumulated)).toBe(accumulated);
  });

  it('accepts a cumulative snapshot instead of appending it', () => {
    expect(mergeStreamChunk('Inspecting the', 'Inspecting the renderer')).toBe('Inspecting the renderer');
  });

  it('drops a trailing replay of the last chunk', () => {
    expect(mergeStreamChunk('Inspecting the renderer', 'renderer')).toBe('Inspecting the renderer');
  });

  it('keeps interleaved duplicate frames from doubling the text', () => {
    // Two overlapping SSE subscriptions deliver every frame twice, in order.
    const frames = ['Relaying the thinking ', 'chunk through the bridge ', 'twice as reported.'];
    let text = '';
    for (const frame of frames) {
      text = mergeStreamChunk(text, frame);
      text = mergeStreamChunk(text, frame);
    }
    expect(text).toBe('Relaying the thinking chunk through the bridge twice as reported.');
  });

  it('still appends short chunks that repeat legitimately', () => {
    expect(mergeStreamChunk('very much ', 'very ')).toBe('very much very ');
  });

  it('handles empty input on either side', () => {
    expect(mergeStreamChunk('', 'Thinking')).toBe('Thinking');
    expect(mergeStreamChunk('Thinking', '')).toBe('Thinking');
  });

  describe('frames with an authoritative Core id', () => {
    it('appends a chunk that repeats the tail instead of guessing a replay', () => {
      const accumulated = 'Inspecting the renderer';

      // Fallback (no id): the suffix is assumed to be a replayed frame.
      expect(mergeStreamChunk(accumulated, 'renderer')).toBe(accumulated);
      // Known identity: duplicate ids were already dropped, so this is new text.
      expect(mergeStreamChunk(accumulated, 'renderer', { authoritativeFrame: true }))
        .toBe('Inspecting the rendererrenderer');
    });

    it('still replaces a cumulative snapshot and ignores an identical resend', () => {
      expect(mergeStreamChunk('Inspecting the', 'Inspecting the renderer', { authoritativeFrame: true }))
        .toBe('Inspecting the renderer');
      expect(mergeStreamChunk('Inspecting the renderer.', 'Inspecting the renderer.', { authoritativeFrame: true }))
        .toBe('Inspecting the renderer.');
    });

    it('appends ordinary deltas unchanged', () => {
      expect(mergeStreamChunk('Analyzing the ', 'timeline store.', { authoritativeFrame: true }))
        .toBe('Analyzing the timeline store.');
      expect(mergeStreamChunk('ha', 'ha', { authoritativeFrame: true })).toBe('haha');
    });
  });
});

describe('dedupeRedundantThoughts', () => {
  const thought = (text: string): StreamLikeMessage => ({ role: 'thought', text });

  it('collapses a thinking block persisted twice', () => {
    const messages = [thought('Locate the SSE relay.'), thought('Locate the SSE relay.')];
    expect(dedupeRedundantThoughts(messages)).toHaveLength(1);
  });

  it('keeps the fuller text when one block is a cumulative prefix', () => {
    const messages = [thought('Locate the SF'), thought('Locate the SF relay.')];
    const result = dedupeRedundantThoughts(messages);
    expect(result).toHaveLength(1);
    expect(result[0].text).toBe('Locate the SF relay.');
  });

  it('drops thinking that the assistant reply echoes verbatim', () => {
    const messages: StreamLikeMessage[] = [
      thought('No answer text was produced.'),
      { role: 'assistant', text: 'No answer text was produced.' },
    ];
    const result = dedupeRedundantThoughts(messages);
    expect(result).toHaveLength(1);
    expect(result[0].role).toBe('assistant');
  });

  it('keeps distinct thinking, tools and replies untouched', () => {
    const messages: StreamLikeMessage[] = [
      thought('Read the bridge file.'),
      { role: 'tool', text: "Tool 'read' completed." },
      thought('Patch the parser guard.'),
      { role: 'assistant', text: 'Fixed the duplicated stream.' },
    ];
    expect(dedupeRedundantThoughts(messages)).toHaveLength(4);
  });

  it('ignores messages without text', () => {
    const messages: StreamLikeMessage[] = [thought(''), thought('Real thought')];
    expect(dedupeRedundantThoughts(messages)).toHaveLength(2);
  });
});
