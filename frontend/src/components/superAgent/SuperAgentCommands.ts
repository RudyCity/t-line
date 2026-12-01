/** Stable barrel for the SuperAgent slash-command catalog.
 *
 * The data tables, slash-command builder and sub-command builder live in
 * focused modules; every existing import site keeps importing this module.
 */
export {
  BRAIN_CLI_SUBCOMMANDS,
  BUILTIN_COMMAND_DESCRIPTIONS,
  CLI_COMMAND_PARITY,
  getCliOnlySuggestions,
  isCliOnlyCommand,
} from './superAgentCommandData';
export type { SlashCommand } from './superAgentCommandData';
export { getSlashCommands } from './superAgentSlashCommandBuilder';
export type { CommandContext } from './superAgentSlashCommandBuilder';
export { getSubCommands } from './superAgentSubCommandBuilder';
