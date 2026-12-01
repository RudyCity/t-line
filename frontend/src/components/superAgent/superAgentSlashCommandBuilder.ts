import type { AgentChatMode, LegacyAgentChatMode } from '../agentModeSession';
import {
  BUILTIN_COMMAND_DESCRIPTIONS,
  CLI_COMMAND_PARITY,
  CLI_ONLY,
  type SlashCommand,
} from './superAgentCommandData';

export interface CommandContext {
  ws: WebSocket | null;
  workspace: string;
  agentMode: AgentChatMode;
  customArgs: string;
  setMessages: React.Dispatch<React.SetStateAction<any[]>>;
  setAgentMode: (mode: LegacyAgentChatMode) => void;
  setCustomArgs: (args: string) => void;
  setWorkspace: (path: string) => void;
  setConnectTrigger: React.Dispatch<React.SetStateAction<number>>;
  handleSend: (prompt?: string) => Promise<void> | void;
  handleAbort: () => void;
  onOpenStudio?: () => void;
  notifyUnsupported: (command: string) => void;
  onSelectModel?: (modelId: string) => void;
  acpEngine?: string;
  acpModel?: string;
  acpEngines?: any[];
}

export function getSlashCommands({
  ws,
  workspace,
  customArgs,
  setMessages,
  setAgentMode,
  setCustomArgs,
  setWorkspace,
  setConnectTrigger,
  handleSend,
  handleAbort,
  onOpenStudio,
  notifyUnsupported,
  onSelectModel,
  acpEngine = 'superagent',
  acpModel,
  acpEngines = [],
}: CommandContext): SlashCommand[] {
  return [
    {
      command: '/studio',
      description: 'Open SuperAgent Studio in the current workspace',
      argsHelp: '[open|help]',
      action: (args?: string) => {
        const mode = args?.trim().toLowerCase() ?? '';
        if (!mode || mode === 'open') {
          if (onOpenStudio) onOpenStudio();
          else setMessages(prev => [...prev, { role: 'system', text: 'SuperAgent Studio is unavailable in this window.' }]);
        } else if (mode === 'help') {
          setMessages(prev => [...prev, { role: 'system',
            text: 'Use /studio to open the native SuperAgent Studio editor. For scripting: superagent studio help, superagent studio generate, or superagent studio render.' }]);
        } else {
          setMessages(prev => [...prev, { role: 'system',
            text: 'Use /studio to open the editor. CLI-only actions can be run from a terminal with superagent studio ' + mode + '.' }]);
        }
      }
    },
    {
      command: '/help',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/help'],
      action: () => {
        setMessages(prev => [
          ...prev,
          {
            role: 'system',
            text: `T-Line command menu (CLI source contains ${CLI_COMMAND_PARITY.length} static commands; ${CLI_ONLY.size} names lack local desktop handlers):\n` +
              Object.entries(BUILTIN_COMMAND_DESCRIPTIONS)
                .map(([cmd, desc]) => `${cmd} - ${desc}`)
                .join('\n')
          }
        ]);
      }
    },
    {
      command: '/model',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/model'],
      argsHelp: '[model-id|list]',
      action: (args?: string) => {
        const trimmed = args?.trim();
        const activeEngineProfile = (acpEngines || []).find((e: any) => e.id === acpEngine);
        const models = activeEngineProfile?.models || [];

        if (!trimmed || trimmed === 'list') {
          const modelListStr = models.length > 0
            ? models.map((m: any) => `  • ${m.name} (${m.id})${m.contextWindow ? ` [${m.contextWindow}]` : ''}${m.id === acpModel ? '  <-- Active' : ''}`).join('\n')
            : '  (No specific models registered for this engine)';

          setMessages(prev => [
            ...prev,
            {
              role: 'system',
              text: `Active ACP Engine: ${activeEngineProfile?.name || acpEngine}\nActive Model: ${acpModel || 'Default'}\n\nAvailable Models:\n${modelListStr}\n\nTo switch model: /model <model-id> (e.g. /model gemini-3.8-flash-high or /model claude-sonnet-4-6)`,
            },
          ]);
          return;
        }

        const match = models.find((m: any) =>
          m.id.toLowerCase() === trimmed.toLowerCase() ||
          m.name.toLowerCase().includes(trimmed.toLowerCase())
        );

        if (match) {
          onSelectModel?.(match.id);
        } else if (onSelectModel) {
          onSelectModel(trimmed);
        } else {
          notifyUnsupported('/model');
        }
      }
    },
    {
      command: '/workspace',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/workspace'],
      argsHelp: '[list|add|use|path]',
      action: (args?: string) => {
        const targetPath = args?.trim();
        if (targetPath) {
          setWorkspace(targetPath);
          localStorage.setItem('currentWorkspace', targetPath);
          setMessages(prev => [...prev, { role: 'system', text: `Workspace switched to: ${targetPath}. Restarting bridge...` }]);
          setConnectTrigger(prev => prev + 1);
        } else {
          setMessages(prev => [...prev, { role: 'system', text: 'Usage: /workspace [list|add|use|path]' }]);
        }
      }
    },
    {
      command: '/mode',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/mode'],
      argsHelp: '[single]',
      action: (args?: string) => {
        const cleanMode = args?.trim().toLowerCase();
        if (cleanMode === 'single' || cleanMode === 'multi') {
          setAgentMode('single');
          setMessages(prev => [...prev, { role: 'system', text: cleanMode === 'multi'
            ? 'Multi-agent mode was retired; running the single agent. Restarting bridge...'
            : 'Mode: single agent. Restarting bridge...' }]);
          setConnectTrigger(prev => prev + 1);
        } else {
          setMessages(prev => [...prev, { role: 'system', text: 'Usage: /mode [single]' }]);
        }
      }
    },
    {
      command: '/single',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/single'],
      action: () => {
        setAgentMode('single');
        setMessages(prev => [...prev, { role: 'system', text: 'Agent mode switched. Opened a separate chat session; other tasks remain active.' }]);
        setConnectTrigger(prev => prev + 1);
      }
    },
    {
      command: '/multi',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/multi'],
      action: () => {
        setAgentMode('single');
        setMessages(prev => [...prev, { role: 'system', text: 'Multi-agent mode was retired in SuperAgent; T-Line stays on the single agent.' }]);
      }
    },
    {
      command: '/login',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/login'],
      argsHelp: '[add|list|remove]',
      action: (args?: string) => {
        if (args) notifyUnsupported('/login');
      }
    },
    {
      command: '/checkpoint',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/checkpoint'],
      argsHelp: '[list|restore|delete]',
      action: (args?: string) => {
        if (args) notifyUnsupported('/checkpoint');
      }
    },
    {
      command: '/history',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/history'],
      argsHelp: '[stats|tag|export|backup|migrate|clean]',
      action: (args?: string) => {
        if (args) notifyUnsupported('/history');
      }
    },
    {
      command: '/hallmark',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/hallmark'],
      argsHelp: '[redesign|audit|study]',
      action: () => {
        notifyUnsupported('/hallmark');
      }
    },
    {
      command: '/goal',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/goal'],
      action: () => {
        notifyUnsupported('/goal');
      }
    },
    {
      command: '/loop',
      description: 'Activate autonomous continuous execution loop for the task',
      argsHelp: '<task description>',
      action: (args?: string) => {
        if (!args?.trim()) {
          setMessages(prev => [...prev, { role: 'system', text: 'Usage: /loop <task to run in continuous autonomous loop>' }]);
          return;
        }
        handleSend(`GOAL MODE: Your primary objective is to achieve the following goal completely and verifiably:\n\n"${args.trim()}"\n\nBegin immediately. Plan thoroughly, execute step by step, verify completion, and report back with GOAL_COMPLETE or GOAL_PARTIAL.`);
      }
    },
    {
      command: '/procs',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/procs'],
      argsHelp: '[stop|stop all]',
      action: (args?: string) => {
        if (args) notifyUnsupported('/procs');
      }
    },
    {
      command: '/terminal',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/terminal'],
      argsHelp: '[init|bg|stop|all|preset]',
      action: (args?: string) => {
        if (args) notifyUnsupported('/terminal');
      }
    },
    {
      command: '/memory',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/memory'],
      argsHelp: '[status|sync|search|add|delete]',
      action: (args?: string) => {
        if (args) notifyUnsupported('/memory');
      }
    },
    {
      command: '/plugin',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/plugin'],
      argsHelp: '[list|info|enable|disable|init|dev|active]',
      action: (args?: string) => {
        if (args) notifyUnsupported('/plugin');
      }
    },
    {
      command: '/internal-hooks',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/internal-hooks'],
      argsHelp: '[init|dev|list|active]',
      action: (args?: string) => {
        if (args) notifyUnsupported('/internal-hooks');
      }
    },
    {
      command: '/focus',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/focus'],
      argsHelp: '[off|low|medium|high|max]',
      action: (args?: string) => {
        if (args) notifyUnsupported('/focus');
      }
    },
    {
      command: '/status',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/status'],
      action: () => {
        const statusText = `WebSocket Connection: ${ws?.readyState === 1 ? 'Connected (OPEN)' : 'Disconnected'}\n` +
          `Active Workspace: ${workspace || 'None'}\n` +
          `CLI Mode: Single Agent Mode\n` +
          `Custom CLI Flags: ${customArgs || 'None'}`;
        setMessages(prev => [...prev, { role: 'system', text: statusText }]);
      }
    },
    {
      command: '/clear',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/clear'],
      action: () => {
        setMessages([{ role: 'system', text: 'Console cleared. Connected to t-line workspace context.' }]);
      }
    },
    {
      command: '/abort',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/abort'],
      action: () => {
        handleAbort();
      }
    },
    {
      command: '/reset',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/reset'],
      action: () => {
        setMessages(prev => [...prev, { role: 'system', text: 'Resetting and reconnecting WebSocket bridge...' }]);
        setConnectTrigger(prev => prev + 1);
      }
    },
    {
      command: '/resume',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/resume'],
      action: () => {
        setCustomArgs('--resume');
        setMessages(prev => [...prev, { role: 'system', text: 'Flags set to --resume. Restarting bridge...' }]);
        setConnectTrigger(prev => prev + 1);
      }
    },
    {
      command: '/explain',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/explain'],
      action: () => {
        handleSend('Please analyze and explain the codebase structure of this workspace.');
      }
    },
    {
      command: '/test',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/test'],
      action: () => {
        handleSend('Please check the test suite and run tests to verify codebase health.');
      }
    },
    {
      command: '/browser',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/browser'],
      action: () => {
        notifyUnsupported('/browser');
      }
    },
    {
      command: '/grill-me',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/grill-me'],
      action: () => {
        notifyUnsupported('/grill-me');
      }
    },
    {
      command: '/teamwork-preview',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/teamwork-preview'],
      action: () => {
        notifyUnsupported('/teamwork-preview');
      }
    },
    {
      command: '/learn',
      description: BUILTIN_COMMAND_DESCRIPTIONS['/learn'],
      action: () => {
        notifyUnsupported('/learn');
      }
    }
  ];
}