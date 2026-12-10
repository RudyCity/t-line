import { useId, useMemo } from 'react';
import type { SequenceFragment, SequenceGraph, SequenceMessage } from './sequenceSpec';

const SEQUENCE_COLUMN = 148;
const SEQUENCE_GAP = 28;
const SEQUENCE_HEADER_HEIGHT = 46;
const SEQUENCE_ROW = 42;
const SEQUENCE_PAD = 6;

function sequenceLayout(graph: SequenceGraph) {
  const columns = new Map<string, number>();
  graph.participants.forEach((participant, index) => {
    columns.set(participant.id, index);
  });
  const width = SEQUENCE_PAD * 2
    + graph.participants.length * SEQUENCE_COLUMN
    + (graph.participants.length - 1) * SEQUENCE_GAP;
  const height = SEQUENCE_HEADER_HEIGHT + graph.rows.length * SEQUENCE_ROW;
  const center = (id: string) => {
    const index = columns.get(id) ?? 0;
    return SEQUENCE_PAD + index * (SEQUENCE_COLUMN + SEQUENCE_GAP) + SEQUENCE_COLUMN / 2;
  };
  const rowY = (index: number) => SEQUENCE_HEADER_HEIGHT + index * SEQUENCE_ROW + SEQUENCE_ROW / 2;

  const fragments: SequenceFragment[] = [];
  const open: Array<{ start: number; tag: 'alt' | 'opt'; label: string; depth: number; sections: SequenceFragment['sections'] }> = [];
  graph.rows.forEach((row, index) => {
    if (row.kind === 'fragment-start') {
      open.push({ start: index, tag: row.fragment, label: row.label, depth: open.length, sections: [] });
      return;
    }
    if (row.kind === 'fragment-else') {
      const current = open[open.length - 1];
      if (current) current.sections.push({ label: row.label, start: index });
      return;
    }
    if (row.kind === 'fragment-end') {
      const current = open.pop();
      if (current) {
        fragments.push({ start: current.start, end: index, tag: current.tag, label: current.label, depth: current.depth, sections: current.sections });
      }
    }
  });

  return { width, height, center, rowY, fragments };
}

export function ChatSequence({ graph }: { graph: SequenceGraph }) {
  const layout = useMemo(() => sequenceLayout(graph), [graph]);
  const markerId = `chat-seq-arrow-${useId().replace(/:/g, '')}`;

  return (
    <figure
      className="sa-chat-sequence my-2 w-full max-w-[42rem] overflow-x-auto rounded-xl bg-[var(--bg-card)] px-3 py-2.5"
      role="img"
      aria-label={`Sequence: ${graph.rows
        .filter((row): row is { kind: 'message' } & SequenceMessage => row.kind === 'message')
        .map(row => `${row.from} to ${row.to}: ${row.text}`)
        .join('; ') || 'diagram'}`}
    >
      <div className="relative" style={{ width: layout.width, height: layout.height }}>
        <svg width={layout.width} height={layout.height} className="absolute inset-0 text-[var(--text-muted)]" aria-hidden="true">
          <defs>
            <marker id={markerId} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M 0 0 L 8 4 L 0 8 z" fill="currentColor" />
            </marker>
          </defs>
          {graph.participants.map((participant, index) => {
            const x = SEQUENCE_PAD + index * (SEQUENCE_COLUMN + SEQUENCE_GAP) + SEQUENCE_COLUMN / 2;
            return (
              <line
                key={`lifeline-${participant.id}`}
                x1={x}
                y1={32}
                x2={x}
                y2={layout.height}
                stroke="currentColor"
                strokeOpacity="0.25"
                strokeWidth="1"
                strokeDasharray="3 4"
              />
            );
          })}
          {graph.rows.map((row, index) => {
            if (row.kind !== 'message') return null;
            const y = layout.rowY(index);
            const fromX = layout.center(row.from);
            const toX = layout.center(row.to);
            return (
              <line
                key={`message-${index}`}
                x1={fromX}
                y1={y}
                x2={toX}
                y2={y}
                stroke="currentColor"
                strokeWidth="1"
                strokeDasharray={row.dashed ? '4 3' : undefined}
                markerEnd={`url(#${markerId})`}
              />
            );
          })}
        </svg>

        {layout.fragments.map((fragment, index) => {
          const top = SEQUENCE_HEADER_HEIGHT + fragment.start * SEQUENCE_ROW;
          const inset = 2 + fragment.depth * 10;
          return (
            <div
              key={`fragment-${index}`}
              style={{
                left: SEQUENCE_PAD + inset,
                top,
                width: Math.max(layout.width - (SEQUENCE_PAD + inset) * 2, 80),
                height: (fragment.end - fragment.start + 1) * SEQUENCE_ROW,
              }}
              className="pointer-events-none absolute rounded-md border border-[var(--border-color)]/45 bg-[var(--surface-overlay)]/15"
              aria-hidden="true">
              <span className="absolute -top-2 left-2 rounded bg-[var(--bg-card)] px-1 font-mono text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                {fragment.tag}{fragment.label ? ` ${fragment.label}` : ''}
              </span>
              {fragment.sections.map((section, sectionIndex) => (
                <span
                  key={`fragment-${index}-section-${sectionIndex}`}
                  style={{ top: (section.start - fragment.start) * SEQUENCE_ROW - 8, left: 2 }}
                  className="absolute rounded bg-[var(--bg-card)] px-1 font-mono text-[9px] text-[var(--text-muted)]">
                  else{section.label ? ` ${section.label}` : ''}
                </span>
              ))}
            </div>
          );
        })}

        {graph.participants.map((participant, index) => (
          <div
            key={`participant-${participant.id}`}
            style={{
              left: SEQUENCE_PAD + index * (SEQUENCE_COLUMN + SEQUENCE_GAP),
              top: 0,
              width: SEQUENCE_COLUMN,
              height: 30,
            }}
            className="absolute flex items-center justify-center truncate rounded-md bg-[var(--surface-overlay)] px-2 font-sans text-[10px] text-[var(--text-main)]"
            title={participant.label}
          >
            {participant.label}
          </div>
        ))}

        {graph.rows.map((row, index) => {
          const y = layout.rowY(index);
          if (row.kind === 'note') {
            const xs = row.over.map(id => layout.center(id));
            const left = Math.min(...xs);
            const right = Math.max(...xs);
            return (
              <div
                key={`note-${index}`}
                style={{ left: left - 40, top: y - 12, width: Math.max(right - left + 80, 120) }}
                className="absolute rounded-md bg-[var(--color-primary-glow)] px-2 py-1 text-center font-sans text-[9px] italic text-[var(--text-main)]"
              >
                {row.text}
              </div>
            );
          }
          if (row.kind !== 'message') return null;
          const midX = (layout.center(row.from) + layout.center(row.to)) / 2;
          return (
            <span
              key={`message-label-${index}`}
              style={{ left: midX, top: y - 17 }}
              className="absolute max-w-[220px] -translate-x-1/2 truncate rounded bg-[var(--bg-card)] px-1 font-mono text-[9px] text-[var(--text-muted)]"
              title={row.text}
            >
              {row.text}
            </span>
          );
        })}
      </div>
    </figure>
  );
}
