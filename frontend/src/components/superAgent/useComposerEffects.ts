import type { AgentChatMode } from '../agentModeSession';
import { useEffect } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { getSubCommands, type SlashCommand } from './SuperAgentCommands';

export interface ComposerEffectsDeps {
  consoleContainerRef: RefObject<HTMLDivElement | null>;
  setShowSuggestions: Dispatch<SetStateAction<boolean>>;
  input: string;
  setSuggestions: Dispatch<SetStateAction<SlashCommand[]>>;
  setSuggestionIndex: Dispatch<SetStateAction<number>>;
  slashCommands: SlashCommand[];
  workspace: string;
  agentMode: AgentChatMode;
  adjustHeight: () => void;
}

export function useComposerEffects({
  consoleContainerRef,
  setShowSuggestions,
  input,
  setSuggestions,
  setSuggestionIndex,
  slashCommands,
  workspace,
  agentMode,
  adjustHeight,
}: ComposerEffectsDeps): void {
  // Close suggestions when clicking outside
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (consoleContainerRef.current && !consoleContainerRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, []);

  // Monitor input to show/hide suggestions (supports sub-commands & skills)
  useEffect(() => {
    if (input.startsWith('/')) {
      const trimmed = input.slice(1);
      const spaceIndex = trimmed.indexOf(' ');

      if (spaceIndex === -1) {
        // Top-level command matching
        const query = trimmed.toLowerCase();
        const filtered = slashCommands.filter(c => c.command.slice(1).toLowerCase().startsWith(query));
        setSuggestions(filtered);
        setShowSuggestions(filtered.length > 0);
        setSuggestionIndex(0);
      } else {
        // Sub-command matching (e.g. /workspace ..., /mode ..., /hallmark ...)
        const parentCmd = '/' + trimmed.slice(0, spaceIndex).toLowerCase();
        const argQuery = trimmed.slice(spaceIndex + 1).toLowerCase();

        const subCmds = getSubCommands(parentCmd, { workspace, agentMode }).filter(sc =>
          sc.command.toLowerCase().includes(argQuery) || (sc.argsHelp && sc.argsHelp.toLowerCase().includes(argQuery))
        );

        setSuggestions(subCmds);
        setShowSuggestions(subCmds.length > 0);
        setSuggestionIndex(0);
      }
    } else {
      setShowSuggestions(false);
      setSuggestions([]);
    }
  }, [input, workspace, agentMode]);

  useEffect(() => {
    adjustHeight();
  }, [input]);
}
