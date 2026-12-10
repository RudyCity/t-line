export interface SequenceParticipant {
  id: string;
  label: string;
}

export interface SequenceMessage {
  from: string;
  to: string;
  text: string;
  dashed: boolean;
}

export interface SequenceNote {
  over: string[];
  text: string;
}

export interface SequenceFragmentStart {
  kind: 'fragment-start';
  fragment: 'alt' | 'opt';
  label: string;
}

export interface SequenceFragmentElse {
  kind: 'fragment-else';
  label: string;
}

export interface SequenceFragmentEnd {
  kind: 'fragment-end';
}

export type SequenceRow =
  | ({ kind: 'message' } & SequenceMessage)
  | ({ kind: 'note' } & SequenceNote)
  | SequenceFragmentStart
  | SequenceFragmentElse
  | SequenceFragmentEnd;

export interface SequenceFragment {
  start: number;
  end: number;
  tag: 'alt' | 'opt';
  label: string;
  depth: number;
  sections: Array<{ label: string; start: number }>;
}

export interface SequenceGraph {
  participants: SequenceParticipant[];
  rows: SequenceRow[];
}

const SEQUENCE_HEADER = /^sequenceDiagram\b/i;
const SEQUENCE_MESSAGE = /^([A-Za-z0-9_]+)\s*(-->>|->>|-->|->)\s*([A-Za-z0-9_]+)\s*:\s*(.+)$/;
const SEQUENCE_NOTE = /^note\s+(?:over|left of|right of)\s+([^:]+):\s*(.+)$/i;
const SEQUENCE_UNSUPPORTED = /^(?:par|and|rect|critical|break|activate|deactivate|autonumber|box|create|destroy)\b/i;

/**
 * Minimal Mermaid sequence subset: participant/actor declarations, solid and
 * dashed messages, notes, and single-level `alt`/`opt` fragments with `else`
 * sections. Unsupported constructs fall back to a code block instead of guessing.
 */
export function parseSequenceDiagram(source: string): SequenceGraph | null {
  const lines = source.split('\n').map(line => line.trim()).filter(Boolean);
  if (lines.length === 0 || !SEQUENCE_HEADER.test(lines[0])) return null;

  const participants = new Map<string, SequenceParticipant>();
  const rows: SequenceRow[] = [];
  const fragments: Array<{ start: number }> = [];

  const register = (id: string) => {
    if (!participants.has(id)) participants.set(id, { id, label: id });
    return participants.get(id)!;
  };

  for (const rawLine of lines.slice(1)) {
    const line = rawLine.replace(/;+$/, '').trim();
    if (!line || line.startsWith('%%') || /^title\b/i.test(line)) continue;
    if (SEQUENCE_UNSUPPORTED.test(line)) return null;

    const fragmentStart = line.match(/^(alt|opt)\b\s*(.*)$/i);
    if (fragmentStart) {
      fragments.push({ start: rows.length });
      rows.push({
        kind: 'fragment-start',
        fragment: fragmentStart[1].toLowerCase() === 'opt' ? 'opt' : 'alt',
        label: fragmentStart[2].trim(),
      });
      continue;
    }

    if (/^else\b/i.test(line)) {
      if (fragments.length === 0) return null;
      rows.push({ kind: 'fragment-else', label: line.replace(/^else\b\s*/i, '').trim() });
      continue;
    }

    if (/^end\b/i.test(line)) {
      if (fragments.length === 0) return null;
      rows.push({ kind: 'fragment-end' });
      fragments.pop();
      continue;
    }

    const declaration = line.match(/^(?:participant|actor)\s+([A-Za-z0-9_]+)(?:\s+as\s+(.+))?$/i);
    if (declaration) {
      const id = declaration[1];
      const participant = register(id);
      if (declaration[2]?.trim()) participant.label = declaration[2].trim();
      continue;
    }

    const note = line.match(SEQUENCE_NOTE);
    if (note) {
      const ids = note[1].split(',').map(value => value.trim()).filter(Boolean);
      if (ids.length === 0) return null;
      ids.forEach(register);
      rows.push({ kind: 'note', over: ids, text: note[2].trim() });
      continue;
    }

    const message = line.match(SEQUENCE_MESSAGE);
    if (message) {
      register(message[1]);
      register(message[3]);
      rows.push({
        kind: 'message',
        from: message[1],
        to: message[3],
        text: message[4].trim(),
        dashed: message[2].startsWith('--'),
      });
      continue;
    }

    return null;
  }

  if (fragments.length > 0) return null;
  if (participants.size === 0 || rows.length === 0) return null;
  return { participants: [...participants.values()], rows };
}
