// @vitest-environment jsdom
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { SuperAgentInputContainer } from '../SuperAgentInputContainer';

function ComposerHarness({ initialDraft }: { initialDraft: string }) {
  const [input, setInput] = useState(initialDraft);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const consoleContainerRef = useRef<HTMLDivElement>(null);

  return (
    <SuperAgentInputContainer
      input={input}
      setInput={setInput}
      handleKeyDown={vi.fn()}
      handleSend={vi.fn()}
      handleAbort={vi.fn()}
      loading={false}
      ws={{ readyState: WebSocket.OPEN } as WebSocket}
      attachments={[]}
      removeAttachment={vi.fn()}
      fileInputRef={fileInputRef}
      handleFileChange={vi.fn()}
      textareaRef={textareaRef}
      consoleContainerRef={consoleContainerRef}
      presets={{ single: [{ id: 'preset-1', name: 'Model' }] }}
      activePresetId={{ single: 'preset-1' }}
      agentMode="single"
      handlePresetChange={vi.fn()}
      getMainModelLabel={() => 'Model'}
    />
  );
}

const dispatchQuote = async (text: string) => {
  await act(async () => {
    window.dispatchEvent(new CustomEvent('tline-composer-quote', { detail: { text } }));
    await new Promise(resolve => requestAnimationFrame(() => resolve(null)));
  });
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SuperAgentInputContainer quote bridge', () => {
  it('appends a quoted block to the current draft', async () => {
    render(<ComposerHarness initialDraft="continue the refactor" />);
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;

    await dispatchQuote('Run the migration first.');

    expect(textarea.value).toBe('continue the refactor\n> Run the migration first.\n');
  });

  it('quotes every line and focuses the composer when the draft is empty', async () => {
    render(<ComposerHarness initialDraft="" />);
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;

    await dispatchQuote('line one\nline two');

    expect(textarea.value).toBe('> line one\n> line two\n');
    await waitFor(() => expect(document.activeElement).toBe(textarea));
  });

  it('ignores empty quote payloads', async () => {
    render(<ComposerHarness initialDraft="unchanged" />);
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;

    await dispatchQuote('   ');

    expect(textarea.value).toBe('unchanged');
  });
});
