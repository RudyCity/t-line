import { describe, expect, it, vi } from 'vitest';
import type { KeyboardEvent } from 'react';
import { createComposerHandlers, type ComposerHandlerDeps } from '../superAgent/createComposerHandlers';
import type { SlashCommand } from '../superAgent/SuperAgentCommands';

function setup(overrides: Partial<ComposerHandlerDeps> = {}) {
  const setInput = vi.fn();
  const setHistoryIndex = vi.fn();
  const setShowSuggestions = vi.fn();
  const handleAbort = vi.fn();
  const handleSend = vi.fn();
  const handleKeyDown = createComposerHandlers({
    input: 'draft in progress',
    setInput,
    setAttachments: vi.fn(),
    textareaRef: { current: null },
    showSuggestions: false,
    suggestions: [],
    suggestionIndex: 0,
    setSuggestionIndex: vi.fn(),
    setShowSuggestions,
    history: [],
    historyIndex: -1,
    setHistoryIndex,
    handleSend,
    loading: false,
    handleAbort,
    ...overrides,
  }).handleKeyDown;
  return { handleKeyDown, setInput, setHistoryIndex, setShowSuggestions, handleAbort, handleSend };
}

function escape(): KeyboardEvent<HTMLTextAreaElement> {
  return {
    key: 'Escape',
    preventDefault: vi.fn(),
    currentTarget: { selectionStart: 0, selectionEnd: 0, value: '' },
  } as unknown as KeyboardEvent<HTMLTextAreaElement>;
}

describe('composer Escape contract', () => {
  it('stops the running turn instead of wiping the draft', () => {
    const { handleKeyDown, handleAbort, setInput } = setup({ loading: true });

    handleKeyDown(escape());

    expect(handleAbort).toHaveBeenCalledOnce();
    expect(setInput).not.toHaveBeenCalled();
  });

  it('clears the draft when no turn is running', () => {
    const { handleKeyDown, handleAbort, setInput, setHistoryIndex } = setup();

    handleKeyDown(escape());

    expect(handleAbort).not.toHaveBeenCalled();
    expect(setInput).toHaveBeenCalledWith('');
    expect(setHistoryIndex).toHaveBeenCalledWith(-1);
  });

  it('closes the command popover before it can stop the turn', () => {
    const suggestions: SlashCommand[] = [
      { command: '/abort', description: 'Abort active agent execution immediately' },
    ];
    const { handleKeyDown, handleAbort, setShowSuggestions, setInput } = setup({
      loading: true,
      showSuggestions: true,
      suggestions,
    });

    handleKeyDown(escape());

    expect(setShowSuggestions).toHaveBeenCalledWith(false);
    expect(handleAbort).not.toHaveBeenCalled();
    expect(setInput).not.toHaveBeenCalled();
  });
});
