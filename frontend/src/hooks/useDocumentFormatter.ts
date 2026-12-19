/**
 * Format-document state for the file viewer.
 *
 * The viewer needs the in-flight flag, the last error and one command that both
 * the toolbar button and Monaco's Shift+Alt+F can call. Keeping that in a hook
 * keeps `FileViewerTab` under the repository's line limit.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatTextWithPrettier, resolveFormatPlan } from '../components/documentFormat';
import { getLanguageFromPath } from '../utils/fileType';

/** The slice of a Monaco editor this feature touches. */
export interface FormattableEditor {
  getAction(id: string): { run(): Promise<unknown> } | null;
  getModel(): { getValue(): string; getFullModelRange(): unknown } | null;
  pushUndoStop(): void;
  executeEdits(source: string, edits: Array<{ range: unknown; text: string; forceMoveMarkers?: boolean }>): void;
}

/** The Monaco constants needed for the keyboard binding. */
export interface MonacoFormatConstants {
  KeyMod: { Shift: number; Alt: number };
  KeyCode: { KeyF: number };
}

interface FormatShortcutHost {
  addAction(action: {
    id: string;
    label: string;
    keybindings: number[];
    precondition: string;
    run: () => void;
  }): void;
}

/**
 * Markdown, MDX and YAML have no Monaco formatting provider, so the native
 * Format Document action cannot serve them. Reuse the same shortcut, gated by a
 * language precondition that is more specific than the native action's.
 */
export function registerFormatShortcut(
  editor: FormatShortcutHost,
  monaco: MonacoFormatConstants,
  format: () => void,
): void {
  editor.addAction({
    id: 'tline.formatDocumentWithPrettier',
    label: 'Format Document',
    keybindings: [monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.KeyF],
    precondition: "editorLangId == 'markdown' || editorLangId == 'mdx' || editorLangId == 'yaml'",
    run: () => format(),
  });
}

export function useDocumentFormatter(
  filePath: string,
  editorRef: { current: FormattableEditor | null },
  fallbackText: string,
) {
  const [formatting, setFormatting] = useState(false);
  const [formatError, setFormatError] = useState<string | null>(null);
  const shortcutRef = useRef<() => void>(() => {});

  const formatDocument = useCallback(async () => {
    const editor = editorRef.current;
    const plan = resolveFormatPlan(getLanguageFromPath(filePath));
    if (!editor || plan.kind === 'none') return;

    setFormatting(true);
    setFormatError(null);
    try {
      if (plan.kind === 'monaco') {
        // JSON, JS/TS, CSS and HTML are formatted inside Monaco's workers.
        const action = editor.getAction('editor.action.formatDocument');
        if (!action) throw new Error('Formatter unavailable');
        await action.run();
      } else {
        const model = editor.getModel();
        const current = model?.getValue() ?? fallbackText;
        const formatted = await formatTextWithPrettier(current, plan.parser);
        if (model && formatted !== current) {
          // A plain model edit keeps undo working and lets the debounced
          // auto-save persist the result like any other keystroke.
          editor.pushUndoStop();
          editor.executeEdits('tline-format', [
            { range: model.getFullModelRange(), text: formatted, forceMoveMarkers: true },
          ]);
          editor.pushUndoStop();
        }
      }
    } catch (error) {
      setFormatError(error instanceof Error ? error.message.split('\n')[0] : 'Formatting failed');
    } finally {
      setFormatting(false);
    }
  }, [editorRef, fallbackText, filePath]);

  useEffect(() => {
    shortcutRef.current = () => { void formatDocument(); };
  }, [formatDocument]);

  return { formatting, formatError, formatDocument, shortcutRef };
}
