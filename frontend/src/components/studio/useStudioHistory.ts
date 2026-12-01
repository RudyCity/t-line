import { useCallback, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { StudioProject } from '../../services/studioApi';

type Composition = StudioProject['composition'];

/** How many prior compositions the editor keeps for undo/redo. */
const HISTORY_DEPTH = 20;

export interface StudioHistory {
  undoStack: Composition[];
  setUndoStack: Dispatch<SetStateAction<Composition[]>>;
  redoStack: Composition[];
  setRedoStack: Dispatch<SetStateAction<Composition[]>>;
  /** Snapshot the pre-edit composition and drop the redo branch. */
  record: (before: Composition) => void;
  /** Empty both stacks (new project, prompt generation, repair). */
  reset: () => void;
  /** Consume the latest undo/redo snapshot after the edit applied. */
  step: (direction: 'undo' | 'redo', before: Composition) => void;
}

export function useStudioHistory(): StudioHistory {
  const [undoStack, setUndoStack] = useState<Composition[]>([]);
  const [redoStack, setRedoStack] = useState<Composition[]>([]);

  const record = useCallback((before: Composition) => {
    setUndoStack(prev => [...prev.slice(-(HISTORY_DEPTH - 1)), before]);
    setRedoStack([]);
  }, []);

  const reset = useCallback(() => {
    setUndoStack([]);
    setRedoStack([]);
  }, []);

  const step = useCallback((direction: 'undo' | 'redo', before: Composition) => {
    if (direction === 'undo') {
      setUndoStack(prev => prev.slice(0, -1));
      setRedoStack(prev => [...prev.slice(-(HISTORY_DEPTH - 1)), before]);
    } else {
      setRedoStack(prev => prev.slice(0, -1));
      setUndoStack(prev => [...prev.slice(-(HISTORY_DEPTH - 1)), before]);
    }
  }, []);

  return { undoStack, setUndoStack, redoStack, setRedoStack, record, reset, step };
}
