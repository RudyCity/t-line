import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { FileViewerTab } from '../FileViewerTab';

const { editorMock, monacoMock, formatTextWithPrettier } = vi.hoisted(() => {
  const model = {
    getValue: () => '#   Title\n',
    getFullModelRange: () => ({ startLineNumber: 1, startColumn: 1, endLineNumber: 2, endColumn: 1 }),
  };
  return {
    formatTextWithPrettier: vi.fn(async () => '# Title\n'),
    editorMock: {
      addAction: vi.fn(),
      getModel: () => model,
      pushUndoStop: vi.fn(),
      executeEdits: vi.fn(),
      layout: vi.fn(),
      revealLineInCenter: vi.fn(),
      setPosition: vi.fn(),
      focus: vi.fn(),
      getAction: vi.fn(),
    },
    monacoMock: {
      editor: { defineTheme: vi.fn(), setTheme: vi.fn() },
      KeyMod: { Shift: 1024, Alt: 512 },
      KeyCode: { KeyF: 36 },
    },
  };
});

vi.mock('../monacoSetup', () => ({ monaco: {} }));
vi.mock('../documentFormat', () => ({
  formatTextWithPrettier,
  isFormattable: () => true,
  resolveFormatPlan: () => ({ kind: 'prettier', parser: 'markdown' }),
}));
vi.mock('@monaco-editor/react', () => ({
  loader: { config: vi.fn(), init: vi.fn(() => Promise.resolve()) },
  default: ({ onMount }: { onMount?: (editor: unknown, monaco: unknown) => void }) => {
    useEffect(() => { onMount?.(editorMock, monacoMock); }, [onMount]);
    return null;
  },
}));

describe('FileViewerTab document formatting', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('formats Markdown with Prettier as one undoable model edit', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ content: '#   Title\n' }),
    })));

    render(<FileViewerTab filePath="D:/workspace/README.md" token="test-token" isActive />);

    // `addAction` runs inside onMount, so it also proves the editor ref is set
    // before the click; the header can paint one commit earlier.
    await waitFor(() => expect(editorMock.addAction).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: 'Format document' }));

    await waitFor(() => expect(formatTextWithPrettier).toHaveBeenCalledWith('#   Title\n', 'markdown'));
    await waitFor(() => expect(editorMock.executeEdits).toHaveBeenCalledTimes(1));
    expect(editorMock.executeEdits.mock.calls[0][1][0].text).toBe('# Title\n');
    expect(editorMock.pushUndoStop).toHaveBeenCalled();
  });
});
