import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { FileViewerTab } from '../FileViewerTab';

const { layoutMock, editorMock, monacoMock } = vi.hoisted(() => {
  const layout = vi.fn();
  return {
    layoutMock: layout,
    editorMock: { layout, revealLineInCenter: vi.fn(), setPosition: vi.fn(), focus: vi.fn(), addAction: vi.fn() },
    // KeyMod/KeyCode mirror Monaco's constants; the component registers the
    // Prettier fallback shortcut through them.
    monacoMock: {
      editor: { defineTheme: vi.fn(), setTheme: vi.fn() },
      KeyMod: { Shift: 1024, Alt: 512 },
      KeyCode: { KeyF: 36 },
    },
  };
});

vi.mock('../monacoSetup', () => ({ monaco: {} }));
vi.mock('../documentFormat', () => ({
  formatTextWithPrettier: vi.fn(),
  isFormattable: () => false,
  resolveFormatPlan: () => ({ kind: 'none' }),
}));
vi.mock('@monaco-editor/react', () => ({
  loader: { config: vi.fn(), init: vi.fn(() => Promise.resolve()) },
  // The wrapper only reports the mount; the component itself must measure the
  // editor, because `automaticLayout` is disabled to keep background observers
  // off the always-mounted tab tree.
  default: ({ onMount }: { onMount?: (editor: unknown, monaco: unknown) => void }) => {
    useEffect(() => { onMount?.(editorMock, monacoMock); }, [onMount]);
    return null;
  },
}));

describe('FileViewerTab editor measurement', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    layoutMock.mockClear();
  });

  it('lays the editor out as soon as it mounts, without waiting for a tab switch', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ content: '# Cika canonical benchmark families' }),
    })));

    render(<FileViewerTab filePath="D:/workspace/benchmarks/README.md" token="test-token" isActive />);

    await waitFor(() => expect(layoutMock).toHaveBeenCalled());
  });
});
