import type { ChangeEvent, Dispatch, KeyboardEvent, RefObject, SetStateAction } from 'react';
import type { SlashCommand } from './SuperAgentCommands';
import type { ComposerAttachment, SendHandler } from './types';

export interface ComposerHandlerDeps {
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  setAttachments: Dispatch<SetStateAction<ComposerAttachment[]>>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  showSuggestions: boolean;
  suggestions: SlashCommand[];
  suggestionIndex: number;
  setSuggestionIndex: Dispatch<SetStateAction<number>>;
  setShowSuggestions: Dispatch<SetStateAction<boolean>>;
  history: string[];
  historyIndex: number;
  setHistoryIndex: Dispatch<SetStateAction<number>>;
  handleSend: SendHandler;
  loading: boolean;
  handleAbort: () => void;
}

export interface ComposerHandlers {
  handleFileChange: (e: ChangeEvent<HTMLInputElement>) => void;
  removeAttachment: (id: string) => void;
  adjustHeight: () => void;
  handleKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  handleSelectSuggestion: (s: SlashCommand) => void;
}

export function createComposerHandlers({
  input,
  setInput,
  setAttachments,
  textareaRef,
  showSuggestions,
  suggestions,
  suggestionIndex,
  setSuggestionIndex,
  setShowSuggestions,
  history,
  historyIndex,
  setHistoryIndex,
  handleSend,
  loading,
  handleAbort,
}: ComposerHandlerDeps): ComposerHandlers {
  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const files = Array.from(e.target.files);
    const newAttachments = files.map(file => {
      const isImage = file.type.startsWith('image/');
      return {
        id: Math.random().toString(36).substring(7),
        file,
        type: isImage ? ('image' as const) : ('document' as const),
        previewUrl: isImage ? URL.createObjectURL(file) : undefined
      };
    });
    setAttachments(prev => [...prev, ...newAttachments]);
    e.target.value = '';
  };

  const removeAttachment = (id: string) => {
    setAttachments(prev => {
      const target = prev.find(att => att.id === id);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter(att => att.id !== id);
    });
  };

  const adjustHeight = () => {
    const textarea = textareaRef.current;
    if (textarea) {
      if (!input || input.trim() === '') {
        textarea.style.height = '36px';
        return;
      }
      textarea.style.height = '36px';
      const scrollH = textarea.scrollHeight;
      textarea.style.height = `${Math.min(scrollH, 220)}px`;
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (showSuggestions && suggestions.length > 0) {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSuggestionIndex(prev => (prev - 1 + suggestions.length) % suggestions.length);
        return;
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSuggestionIndex(prev => (prev + 1) % suggestions.length);
        return;
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        handleSelectSuggestion(suggestions[suggestionIndex]);
        return;
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setShowSuggestions(false);
        return;
      }
    }

    if (e.key === 'Enter') {
      if (!e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    } else if (e.key === 'ArrowUp') {
      const selectionStart = e.currentTarget.selectionStart;
      if (selectionStart === 0 && history.length > 0) {
        e.preventDefault();
        const nextIndex = historyIndex + 1;
        if (nextIndex < history.length) {
          setHistoryIndex(nextIndex);
          setInput(history[nextIndex]);
        }
      }
    } else if (e.key === 'ArrowDown') {
      const selectionEnd = e.currentTarget.selectionEnd;
      if (selectionEnd === e.currentTarget.value.length) {
        e.preventDefault();
        const nextIndex = historyIndex - 1;
        if (nextIndex >= 0) {
          setHistoryIndex(nextIndex);
          setInput(history[nextIndex]);
        } else {
          setHistoryIndex(-1);
          setInput('');
        }
      }
    } else if (e.key === 'Escape') {
      if (loading) {
        e.preventDefault();
        handleAbort();
        return;
      }
      setInput('');
      setHistoryIndex(-1);
    }
  };

  const handleSelectSuggestion = (s: SlashCommand) => {
    if (s.argsHelp && !s.command.includes(' ')) {
      setInput(s.command + ' ');
    } else {
      setInput(s.command);
      if (s.action) {
        const args = s.command.includes(' ') ? s.command.split(' ').slice(1).join(' ') : '';
        s.action(args);
      } else {
        const immediateCommands = ['/help', '/status', '/abort', '/clear', '/reset', '/explain', '/test', '/goal', '/browser', '/grill-me', '/teamwork-preview', '/learn'];
        if (immediateCommands.includes(s.command)) {
          handleSend(s.command);
        }
      }
    }
    setShowSuggestions(false);
  };

  return { handleFileChange, removeAttachment, adjustHeight, handleKeyDown, handleSelectSuggestion };
}
