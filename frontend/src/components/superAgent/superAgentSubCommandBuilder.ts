import type { AgentChatMode } from '../agentModeSession';
import { BRAIN_CLI_SUBCOMMANDS, type SlashCommand } from './superAgentCommandData';

export function getSubCommands(
  parentCmd: string,
  context: { workspace: string; agentMode: AgentChatMode }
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
      { command: '/mode single', description: 'Single Agent execution mode (the only mode)' }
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

  if (cleanCmd === '/plugin' || cleanCmd === '/plugins') {
    return [
      { command: `${cleanCmd} list`, description: 'List discovered plugins and their status' },
      { command: `${cleanCmd} info`, description: 'Show contributions, issues and diagnostics for one plugin' },
      { command: `${cleanCmd} enable`, description: 'Activate a plugin for this project' },
      { command: `${cleanCmd} disable`, description: 'Deactivate a plugin for this project' },
      { command: `${cleanCmd} init`, description: 'Scaffold a new plugin folder' },
      { command: `${cleanCmd} dev`, description: 'Set workspace focus and run the plugin dev loop' },
      { command: `${cleanCmd} active`, description: 'Interactive activation picker' }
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
