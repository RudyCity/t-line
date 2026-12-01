import type { Dispatch, SetStateAction } from 'react';
import { getSlashCommands, getCliOnlySuggestions, type SlashCommand } from './SuperAgentCommands';
import type { SuperAgentMessage } from '../useSuperAgentSessions';
import type { SendHandler } from './types';
import type { AgentChatMode, LegacyAgentChatMode } from '../agentModeSession';

export interface SlashCommandBuilderDeps {
  ws: WebSocket | null;
  workspace: string;
  agentMode: AgentChatMode;
  customArgs: string;
  setMessages: Dispatch<SetStateAction<SuperAgentMessage[]>>;
  selectAgentMode: Dispatch<SetStateAction<LegacyAgentChatMode>>;
  setCustomArgs: (args: string) => void;
  setWorkspace: (path: string) => void;
  setConnectTrigger: Dispatch<SetStateAction<number>>;
  handleSend: SendHandler;
  handleAbort: () => void;
  onOpenStudio?: () => void;
  handleAcpModelChange: (modelId: string) => void;
  acpEngine: string;
  acpModel: string;
  registeredEngines: any[];
  installedSkills: Array<{ name: string; description: string }>;
  setShowBrainExplorer: Dispatch<SetStateAction<boolean>>;
}

export function buildSlashCommands({
  ws,
  workspace,
  agentMode,
  customArgs,
  setMessages,
  selectAgentMode,
  setCustomArgs,
  setWorkspace,
  setConnectTrigger,
  handleSend,
  handleAbort,
  onOpenStudio,
  handleAcpModelChange,
  acpEngine,
  acpModel,
  registeredEngines,
  installedSkills,
  setShowBrainExplorer,
}: SlashCommandBuilderDeps): SlashCommand[] {
  return [
    ...getSlashCommands({
      ws,
      workspace,
      agentMode,
      customArgs,
      setMessages,
      setAgentMode: selectAgentMode,
      setCustomArgs,
      setWorkspace,
      setConnectTrigger,
      handleSend,
      handleAbort,
      onOpenStudio,
      onSelectModel: handleAcpModelChange,
      acpEngine,
      acpModel,
      acpEngines: registeredEngines,
      notifyUnsupported: command => {
        setMessages(prev => [...prev, {
          role: 'system',
          text: `${command} is not available as a native T-Line desktop command. Use SuperAgent CLI; no command has been executed.`
        }]);
      }
    }),
    ...getCliOnlySuggestions(command => {
      setMessages(prev => [...prev, {
        role: 'system',
        text: `${command} is currently CLI-only. Open SuperAgent CLI in a terminal; T-Line has no desktop execution adapter for it yet.`
      }]);
    }),
    {
      command: '/brain',
      argsHelp: '[subcommand]',
      description: 'Open Brain Explorer. Nested /brain actions are CLI-only.',
      action: (args?: string) => {
        if (!args) setShowBrainExplorer(true);
        else setMessages(prev => [...prev, {role:'system',text:'Nested /brain commands require SuperAgent CLI. Open Brain Explorer for native desktop task and artifact controls.'}]);
      },
    },
    {
      command: '/scratch',
      argsHelp: '[subcommand]',
      description: 'Brain Explorer alias. Nested /scratch actions are CLI-only.',
      action: (args?: string) => {
        if (!args) setShowBrainExplorer(true);
        else setMessages(prev => [...prev, {role:'system',text:'Nested /scratch commands require SuperAgent CLI. Open Brain Explorer for native desktop controls.'}]);
      },
    },
    {
      command: '/parity',
      description: 'Inspect live SuperAgent runtime capabilities (read-only)',
      action: () => { void handleSend('/parity'); },
    },
    {
      command: '/daemon',
      argsHelp: '[status]',
      description: 'Read live SuperAgent daemon status',
      action: (args?: string) => { void handleSend('/daemon ' + (args || 'status')); },
    },
    {
      command: '/gateway',
      argsHelp: '[status]',
      description: 'Read live SuperAgent gateway status',
      action: (args?: string) => { void handleSend('/gateway ' + (args || 'status')); },
    },
    ...([
      { command: '/mcp', argsHelp: '[list|status]',
        description: 'Inspect configured MCP server connectivity (read-only)', example: '/mcp list' },
      { command: '/tools', argsHelp: '[list]',
        description: 'List current SuperAgent tool names (read-only)', example: '/tools list' },
      { command: '/selfdev', argsHelp: '[status]',
        description: 'Inspect workspace selfdev metrics (read-only)', example: '/selfdev status' },
      { command: '/muse', argsHelp: '[status]',
        description: 'Inspect workspace Muse task status (read-only)', example: '/muse status' },
    ]).map(item => ({
      command: item.command, argsHelp: item.argsHelp, description: item.description,
      action: () => { void handleSend(item.example); },
    })),
    {
      command: '/tasks', argsHelp: '[status]',
      description: 'Read workspace CLI / daemon / Muse task statuses (read-only)',
      action: (args?: string) => { void handleSend('/tasks ' + (args || 'status')); },
    },
    // Dynamically inject installed skills as /skill-* commands
    ...installedSkills.map(skill => {
      const slug = skill.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
      return {
        command: `/skill-${slug}`,
        description: skill.description || `Run ${skill.name} skill`,
        action: () => { handleSend(`/skill-${slug}`); }
      };
    })
  ];
}
