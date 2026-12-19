/**
 * Enables "Format Document" for the file viewer.
 *
 * `monacoSetup.ts` bundles `editor.api.js`, which registers no editor
 * contributions, so Monaco's own Format Document action is absent at runtime.
 * Importing the contribution here registers it in the global
 * `EditorExtensionsRegistry`; FileViewerTab imports this module at module scope
 * so the action exists before any editor instance is constructed (Monaco reads
 * that registry once, in the editor constructor).
 */
import 'monaco-editor/esm/vs/editor/contrib/format/browser/formatActions.js';

export {
  formatTextWithPrettier,
  isFormattable,
  resolveFormatPlan,
} from './prettierFormat';
export type { FormatPlan } from './prettierFormat';
