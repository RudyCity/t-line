import cliCatalog from '../../generated/superagentCliCatalog.json';
import brainCliCatalog from '../../generated/brainCommandSuggestions.json';

export interface SlashCommand {
  command: string;
  description: string;
  argsHelp?: string;
  action?: (args?: string) => void;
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
export const CLI_ONLY = new Map(
  CLI_COMMAND_PARITY.filter(cmd => cmd.tlineHandler === 'cli-only')
    .map(cmd => [cmd.command.toLowerCase(), cmd])
);

/** CLI source commands that do not yet have a T-Line desktop handler. */
const UNIMPLEMENTED_UI_FORWARDERS = new Set([
  '/model', '/login', '/checkpoint', '/history', '/hallmark', '/goal',
  '/procs', '/terminal', '/memory', '/internal-hooks', '/focus',
  '/plugin', '/plugins',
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
  "/mode": "Show the agent execution mode (single agent only; multi was retired)",
  "/single": "Switch agent mode to Single Agent and restart",
  "/multi": "Explains that multi-agent mode was retired in SuperAgent",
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
  "/plugin": "Manage plugins — list, inspect, enable, or disable contributed tools, commands, events, prompts and skills",
  "/plugins": "Manage plugins (alias: /plugin)",
  "/internal-hooks": "Manage custom internal hook tools — init, dev, or select active hooks (legacy; use /plugin)",
  "/ih": "Manage custom internal hook tools (legacy alias: /internal-hooks)",
  "/status": "Check agent connection and server status",
  "/clear": "Clear local console chat messages",
  "/abort": "Abort active agent execution immediately",
  "/reset": "Reset and restart WebSocket bridge connection",
  "/explain": "Ask SuperAgent to analyze and explain codebase structure",
  "/test": "Ask SuperAgent to check and run test suite",
  "/browser": "Launch web browsing, search, or web app interaction",
  "/grill-me": "Start interactive alignment interview to resolve design decisions",
  "/teamwork-preview": "Explains that the multi-agent team preview is retired",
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
