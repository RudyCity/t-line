import cliCatalog from '../../generated/superagentCliCatalog.json';
import brainCliCatalog from '../../generated/brainCommandSuggestions.json';

export interface SlashCommand {
  command: string;
  description: string;
  argsHelp?: string;
  action?: (args?: string) => void;
}

interface CommandContext {
  ws: WebSocket | null;
  workspace: string;
  agentMode: 'single' | 'multi';
  customArgs: string;
  setMessages: React.Dispatch<React.SetStateAction<any[]>>;
  setAgentMode: (mode: 'single' | 'multi') => void;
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

/** T-Line advertises the existing SuperAgent CLI Brain tree as discoverable
 * completions only. Nested commands remain CLI-only; the bare /brain or
 * /scratch command opens the native desktop Brain Explorer.
 */
export const BRAIN_CLI_SUBCOMMANDS = brainCliCatalog.commands.map(entry => ({
  name: entry.command.slice('/brain '.length),
  description: entry.description,
}));

export const CLI_COMMAND_PARITY = cliCatalog.commands;
const CLI_ONLY = new Map(
  CLI_COMMAND_PARITY.filter(cmd => cmd.tlineHandler === 'cli-only')
    .map(cmd => [cmd.command.toLowerCase(), cmd])
);

/** CLI source commands that do not yet have a T-Line desktop handler. */
const UNIMPLEMENTED_UI_FORWARDERS = new Set([
  '/model', '/login', '/checkpoint', '/history', '/hallmark', '/goal',
  '/procs', '/terminal', '/memory', '/internal-hooks', '/focus',
  '/browser', '/grill-me', '/teamwork-preview', '/learn'
]);
export function isCliOnlyCommand(input: string): boolean {
  const name = input.trim().split(/\s+/, 1)[0].toLowerCase();
  return CLI_ONLY.has(name) || UNIMPLEMENTED_UI_FORWARDERS.has(name);
}

export function getCliOnlySuggestions(onUnsupported: (command: string) => void): SlashCommand[] {
  return [...CLI_ONLY.values()].filter(cmd =>
    !['/daemon', '/gateway', '/mcp', '/tools', '/selfdev', '/muse', '/brain'].includes(cmd.command)).map(cmd => ({
    command: cmd.command,
    description: `CLI only — ${cmd.description}`,
    action: () => onUnsupported(cmd.command),
  }));
}

export const BUILTIN_COMMAND_DESCRIPTIONS: Record<string, string> = {
  "/help": "Show available commands and usage instructions",
  "/model": "Switch active LLM model or configure per-tier models",
  "/workspace": "Manage project workspaces (list, add, use)",
  "/w": "Manage project workspaces (alias: /workspace)",
  "/mode": "Switch agent execution mode (single or multi)",
  "/single": "Switch agent mode to Single Agent and restart",
  "/multi": "Switch agent mode to Multi-Agent Master (--multi) and restart",
  "/login": "Add API credentials or switch active provider",
  "/resume": "Resume a previous session from history",
  "/checkpoint": "Save or restore a session state snapshot",
  "/history": "Manage SQLite history database — export, backup, or migrate sessions",
  "/skills": "Browse all installed automation skills",
  "/skill": "Browse all installed automation skills",
  "/hallmark": "Anti-AI-slop design skill for greenfield pages, audits, redesigns & study",
  "/goal": "Activate Goal Mode for long-running overnight tasks",
  "/procs": "Display active background processes",
  "/processes": "Display active background processes",
  "/terminal": "Spawn a visible terminal window or run presets",
  "/memory": "Manage persistent agent memory and scenes",
  "/internal-hooks": "Manage custom internal hook tools — init, dev, or select active hooks",
  "/ih": "Manage custom internal hook tools (alias: /internal-hooks)",
  "/status": "Check agent connection and server status",
  "/clear": "Clear local console chat messages",
  "/abort": "Abort active agent execution immediately",
  "/reset": "Reset and restart WebSocket bridge connection",
  "/explain": "Ask SuperAgent to analyze and explain codebase structure",
  "/test": "Ask SuperAgent to check and run test suite",
  "/browser": "Launch web browsing, search, or web app interaction",
  "/grill-me": "Start interactive alignment interview to resolve design decisions",
  "/teamwork-preview": "Preview multi-agent team collaborative execution",
  "/learn": "Persist user corrections or complex setup for future tasks",
  "/focus": "Set reasoning focus depth level (off, low, medium, high, max)",
  "/setting-focus": "Set reasoning focus depth level (alias: /focus)",
  "/setting-auto-vision": "Enable or disable automatic vision token saving (on or off)",
  "/setting-vision-threshold": "Set characters threshold for auto vision token saving",
  "/setting-hide-timeline": "Hide or show the timeline lines connecting turns (on or off)",
  "/setting-advisor": "Enable or disable the Real-Time Execution Advisor (on or off)",
  "/setting-classifier": "Enable or disable multi-category request classifier (on or off)",
  "/setting-classifier-threshold": "Set classifier heuristic confidence threshold (high, medium, low)",
};

export function getSlashCommands({
  ws,
  workspace,
  agentMode,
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
      argsHelp: '[single|multi]',
      action: (args?: string) => {
        const cleanMode = args?.trim().toLowerCase();
        if (cleanMode === 'single' || cleanMode === 'multi') {
          setAgentMode(cleanMode as 'single' | 'multi');
          setMessages(prev => [...prev, { role: 'system', text: `Mode switched to: ${cleanMode}. Restarting bridge...` }]);
          setConnectTrigger(prev => prev + 1);
        } else {
          setMessages(prev => [...prev, { role: 'system', text: 'Usage: /mode [single|multi]' }]);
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
        setAgentMode('multi');
        setMessages(prev => [...prev, { role: 'system', text: 'Multi-agent mode selected in a separate chat session; other tasks remain active.' }]);
        setConnectTrigger(prev => prev + 1);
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
          `CLI Mode: ${agentMode === 'multi' ? 'Multi-Agent Master (--multi)' : 'Single Agent Mode'}\n` +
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

export function getSubCommands(
  parentCmd: string,
  context: { workspace: string; agentMode: 'single' | 'multi' }
): SlashCommand[] {
  const cleanCmd = parentCmd.toLowerCase().trim();

  if (cleanCmd === '/brain' || cleanCmd === '/scratch') {
    return BRAIN_CLI_SUBCOMMANDS.map(sub => ({
      command: cleanCmd + ' ' + sub.name,
      description: sub.description + ' (CLI-only; desktop has a separate Brain Explorer UI.)',
    }));
  }

  if (cleanCmd === '/studio') {
    return [
      { command: '/studio open', description: 'Open SuperAgent Studio editor' },
      { command: '/studio status', description: 'Check SuperAgent Studio motion engine status (read-only)' },
      { command: '/studio projects', description: 'List Studio projects (read-only)' },
      { command: '/studio help', description: 'Show Studio command usage' },
    ];
  }

  if (cleanCmd === '/model') {
    return [
      { command: '/model preset', description: 'Configure or switch model presets' },
      { command: '/model master', description: 'Configure primary master agent model' },
      { command: '/model superagent', description: 'Configure superagent model' },
      { command: '/model subagent', description: 'Configure subagent worker model' },
      { command: '/model google/gemini-2.5-flash', description: 'Fast Flash model' },
      { command: '/model google/gemini-2.5-pro', description: 'High reasoning Pro model' },
      { command: '/model anthropic/claude-3-5-sonnet', description: 'Claude 3.5 Sonnet' },
      { command: '/model openai/gpt-4o', description: 'OpenAI GPT-4o' }
    ];
  }

  if (cleanCmd === '/workspace' || cleanCmd === '/w') {
    return [
      { command: `${cleanCmd} list`, description: 'List all trusted project workspaces' },
      { command: `${cleanCmd} add`, description: 'Add a new directory to trusted workspaces' },
      { command: `${cleanCmd} use`, description: 'Switch to a specific workspace by index' },
      { command: `${cleanCmd} ${context.workspace}`, description: 'Current active workspace' }
    ];
  }

  if (cleanCmd === '/mode') {
    return [
      { command: '/mode single', description: 'Single Agent execution mode' },
      { command: '/mode multi', description: 'Multi-Agent Master mode (--multi)' }
    ];
  }

  if (cleanCmd === '/login') {
    return [
      { command: '/login add', description: 'Add provider API credentials (openrouter, openai, gemini, anthropic)' },
      { command: '/login list', description: 'List configured API key providers' },
      { command: '/login remove', description: 'Remove configured API key provider' }
    ];
  }

  if (cleanCmd === '/checkpoint') {
    return [
      { command: '/checkpoint list', description: 'List session state snapshots' },
      { command: '/checkpoint restore', description: 'Restore session state snapshot' },
      { command: '/checkpoint delete', description: 'Delete session state snapshot' }
    ];
  }

  if (cleanCmd === '/history') {
    return [
      { command: '/history stats', description: 'Show history statistics' },
      { command: '/history tag', description: 'Add tag to current session' },
      { command: '/history export', description: 'Export session history to JSON/Markdown' },
      { command: '/history backup', description: 'Backup SQLite history database' },
      { command: '/history migrate', description: 'Migrate legacy history database' },
      { command: '/history clean', description: 'Clean up old history logs' }
    ];
  }

  if (cleanCmd === '/terminal') {
    return [
      { command: '/terminal init', description: 'Initialize terminal session' },
      { command: '/terminal bg', description: 'Run command in background terminal' },
      { command: '/terminal stop', description: 'Stop active background terminal' },
      { command: '/terminal stop all', description: 'Stop all background terminals' },
      { command: '/terminal preset', description: 'Run terminal preset script' }
    ];
  }

  if (cleanCmd === '/procs' || cleanCmd === '/processes') {
    return [
      { command: `${cleanCmd} stop`, description: 'Stop background process' },
      { command: `${cleanCmd} stop all`, description: 'Stop all background processes' }
    ];
  }

  if (cleanCmd === '/focus' || cleanCmd === '/setting-focus') {
    return [
      { command: `${cleanCmd} off`, description: 'Turn off reasoning focus' },
      { command: `${cleanCmd} low`, description: 'Low depth reasoning focus' },
      { command: `${cleanCmd} medium`, description: 'Medium depth reasoning focus' },
      { command: `${cleanCmd} high`, description: 'High depth reasoning focus' },
      { command: `${cleanCmd} max`, description: 'Maximum depth reasoning focus' }
    ];
  }

  if (cleanCmd === '/memory') {
    return [
      { command: '/memory status', description: 'Show persistent memory status' },
      { command: '/memory sync', description: 'Sync memory database' },
      { command: '/memory search', description: 'Search through persistent memories' },
      { command: '/memory add', description: 'Add item to persistent memory' },
      { command: '/memory delete', description: 'Delete item from persistent memory' }
    ];
  }

  if (cleanCmd === '/internal-hooks' || cleanCmd === '/ih') {
    return [
      { command: `${cleanCmd} init`, description: 'Initialize custom internal hook tool' },
      { command: `${cleanCmd} dev`, description: 'Develop internal hook tool' },
      { command: `${cleanCmd} list`, description: 'List available internal hook tools' },
      { command: `${cleanCmd} active`, description: 'Show active internal hook tools' }
    ];
  }

  if (cleanCmd === '/hallmark') {
    return [
      { command: '/hallmark redesign', description: 'Redesign visual UI structure within existing boundaries' },
      { command: '/hallmark audit', description: 'Score UI against anti-pattern list & return ranked punch list' },
      { command: '/hallmark study', description: 'Extract design DNA from screenshot or live URL' }
    ];
  }

  return [];
}
