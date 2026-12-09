import { useId, useMemo } from 'react';
import DOMPurify from 'dompurify';

export interface FlowNode {
  id: string;
  label: string;
  shape: 'rect' | 'round' | 'diamond';
}

export interface FlowEdge {
  from: string;
  to: string;
  label?: string;
}

export interface FlowGraph {
  direction: 'TB' | 'LR';
  nodes: FlowNode[];
  edges: FlowEdge[];
}

const HEADER = /^(?:graph|flowchart)\s+(TB|TD|BT|LR|RL)\b/i;
const SKIP = /^(?:subgraph|end|classDef|class|style|linkStyle|click|accTitle|accDescr)\b/;
const NODE = /^([A-Za-z0-9_]+)\s*(?:\[([^\]]*)\]|\(([^)]*)\)|\{([^}]*)\})?$/;
const ARROW = /(-{2,}>|-{3}|-\.->|==>)\s*(?:\|([^|]*)\|)?\s*/;

function cleanLabel(value?: string): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim().replace(/^"|"$/g, '');
  return trimmed || undefined;
}

function readNode(chunk: string): { id: string; label?: string; shape: FlowNode['shape'] } | null {
  const spec = chunk.trim().replace(/^["']|["']$/g, '');
  if (!spec) return null;
  const match = spec.match(NODE);
  if (!match) return null;
  const shape: FlowNode['shape'] = match[4] !== undefined ? 'diamond' : match[3] !== undefined ? 'round' : 'rect';
  return { id: match[1], label: cleanLabel(match[2] ?? match[3] ?? match[4]), shape };
}

/**
 * Minimal, dependency-free Mermaid subset: `graph|flowchart TD|LR` with node
 * boxes, one or more arrows per line and `-->|label|` edge labels. Anything the
 * subset cannot represent makes the whole fence fall back to a code block.
 */
export function parseFlowchart(source: string): FlowGraph | null {
  const lines = source.split('\n').map(line => line.trim()).filter(Boolean);
  if (lines.length === 0) return null;
  const header = lines[0].match(HEADER);
  if (!header) return null;
  const direction: FlowGraph['direction'] = header[1].toUpperCase() === 'LR' ? 'LR' : 'TB';

  const nodes = new Map<string, FlowNode>();
  const edges: FlowEdge[] = [];

  const register = (spec: { id: string; label?: string; shape: FlowNode['shape'] }) => {
    const existing = nodes.get(spec.id);
    if (!existing) {
      nodes.set(spec.id, { id: spec.id, label: spec.label || spec.id, shape: spec.shape });
    } else if (spec.label && existing.label === existing.id) {
      existing.label = spec.label;
      existing.shape = spec.shape;
    }
  };

  for (const rawLine of lines.slice(1)) {
    const line = rawLine.replace(/;+$/, '').trim();
    if (!line || line.startsWith('%%') || SKIP.test(line)) continue;

    const chunks: string[] = [];
    const arrows: Array<{ label?: string }> = [];
    let rest = line;
    for (;;) {
      const match = rest.match(ARROW);
      if (!match || match.index === undefined) break;
      chunks.push(rest.slice(0, match.index));
      arrows.push({ label: cleanLabel(match[2]) });
      rest = rest.slice(match.index + match[0].length);
    }
    chunks.push(rest);

    const parsed = chunks.map(readNode);
    if (parsed.some(node => node === null)) continue;
    parsed.forEach(node => register(node!));

    for (let index = 0; index < arrows.length; index += 1) {
      const from = parsed[index]!.id;
      const to = parsed[index + 1]!.id;
      if (from !== to) edges.push({ from, to, label: arrows[index].label });
    }
  }

  if (nodes.size === 0) return null;
  return { direction, nodes: [...nodes.values()], edges };
}

const NODE_WIDTH = 152;
const NODE_HEIGHT = 40;
const GAP_X = 64;
const GAP_Y = 26;

export interface LaidOutNode extends FlowNode {
  x: number;
  y: number;
}

export interface LaidOutEdge {
  path: string;
  labelX: number;
  labelY: number;
  label?: string;
}

export interface FlowLayout {
  width: number;
  height: number;
  nodes: LaidOutNode[];
  edges: LaidOutEdge[];
}

export function layoutFlowchart(graph: FlowGraph): FlowLayout {
  const incoming = new Map<string, number>(graph.nodes.map(node => [node.id, 0]));
  for (const edge of graph.edges) {
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
  }
  const roots = graph.nodes.filter(node => (incoming.get(node.id) ?? 0) === 0);
  const startIds = (roots.length > 0 ? roots : graph.nodes.slice(0, 1)).map(node => node.id);

  const level = new Map<string, number>(graph.nodes.map(node => [node.id, 0]));
  const queue = [...startIds];
  const settled = new Set<string>();
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (settled.has(id)) continue;
    settled.add(id);
    for (const edge of graph.edges.filter(item => item.from === id)) {
      level.set(edge.to, Math.max(level.get(edge.to) ?? 0, (level.get(id) ?? 0) + 1));
      queue.push(edge.to);
    }
  }

  const byLevel = new Map<number, FlowNode[]>();
  for (const node of graph.nodes) {
    const depth = level.get(node.id) ?? 0;
    const bucket = byLevel.get(depth) ?? [];
    bucket.push(node);
    byLevel.set(depth, bucket);
  }

  const positioned: LaidOutNode[] = [];
  for (const [depth, bucket] of [...byLevel.entries()].sort((a, b) => a[0] - b[0])) {
    bucket.forEach((node, index) => {
      positioned.push({
        ...node,
        x: graph.direction === 'LR' ? depth * (NODE_WIDTH + GAP_X) : index * (NODE_WIDTH + GAP_X),
        y: graph.direction === 'LR' ? index * (NODE_HEIGHT + GAP_Y) : depth * (NODE_HEIGHT + GAP_Y),
      });
    });
  }

  const lookup = new Map(positioned.map(node => [node.id, node]));
  const edges: LaidOutEdge[] = [];
  for (const edge of graph.edges) {
    const from = lookup.get(edge.from);
    const to = lookup.get(edge.to);
    if (!from || !to) continue;
    if (graph.direction === 'LR') {
      const x1 = from.x + NODE_WIDTH;
      const y1 = from.y + NODE_HEIGHT / 2;
      const x2 = to.x;
      const y2 = to.y + NODE_HEIGHT / 2;
      edges.push({
        path: `M ${x1} ${y1} C ${x1 + 32} ${y1}, ${x2 - 32} ${y2}, ${x2} ${y2}`,
        label: edge.label,
        labelX: (x1 + x2) / 2,
        labelY: (y1 + y2) / 2 - 6,
      });
    } else {
      const x1 = from.x + NODE_WIDTH / 2;
      const y1 = from.y + NODE_HEIGHT;
      const x2 = to.x + NODE_WIDTH / 2;
      const y2 = to.y;
      edges.push({
        path: `M ${x1} ${y1} C ${x1} ${y1 + 26}, ${x2} ${y2 - 26}, ${x2} ${y2}`,
        label: edge.label,
        labelX: (x1 + x2) / 2,
        labelY: (y1 + y2) / 2,
      });
    }
  }

  const width = Math.max(...positioned.map(node => node.x)) + NODE_WIDTH;
  const height = Math.max(...positioned.map(node => node.y)) + NODE_HEIGHT;
  return { width, height, nodes: positioned, edges };
}

export function ChatMermaid({ graph }: { graph: FlowGraph }) {
  const layout = useMemo(() => layoutFlowchart(graph), [graph]);
  const markerId = `chat-flow-arrow-${useId().replace(/:/g, '')}`;

  return (
    <figure className="sa-chat-diagram my-2 w-full max-w-[42rem] overflow-x-auto rounded-xl bg-[var(--bg-card)] px-3 py-2.5">
      <div className="relative" style={{ width: layout.width, height: layout.height }}>
        <svg
          className="absolute inset-0 text-[var(--text-muted)]"
          width={layout.width}
          height={layout.height}
          role="img"
          aria-label={`Flowchart: ${graph.nodes.map(node => node.label).join(' → ')}`}
        >
          <defs>
            <marker id={markerId} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M 0 0 L 8 4 L 0 8 z" fill="currentColor" />
            </marker>
          </defs>
          {layout.edges.map((edge, index) => (
            <path
              key={`edge-${index}`}
              d={edge.path}
              fill="none"
              stroke="currentColor"
              strokeWidth="1"
              strokeOpacity="0.55"
              markerEnd={`url(#${markerId})`}
            />
          ))}
        </svg>

        {layout.nodes.map(node => (
          <div
            key={node.id}
            style={{ left: node.x, top: node.y, width: NODE_WIDTH, height: NODE_HEIGHT }}
            className={`absolute flex items-center justify-center px-2 text-center font-sans text-[10px] leading-tight text-[var(--text-main)] ${
              node.shape === 'diamond'
                ? 'rounded-md bg-[var(--color-primary-glow)]'
                : node.shape === 'round'
                  ? 'rounded-full bg-[var(--surface-overlay)]'
                  : 'rounded-md bg-[var(--surface-overlay)]'
            }`}
            title={node.label}
          >
            <span className="line-clamp-2">{node.label}</span>
          </div>
        ))}

        {layout.edges.filter(edge => edge.label).map((edge, index) => (
          <span
            key={`edge-label-${index}`}
            style={{ left: edge.labelX, top: edge.labelY }}
            className="absolute -translate-x-1/2 -translate-y-1/2 rounded bg-[var(--bg-card)] px-1 font-mono text-[9px] text-[var(--text-muted)]"
          >
            {edge.label}
          </span>
        ))}
      </div>
    </figure>
  );
}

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

const MAX_SVG_BYTES = 200_000;

/** Sanitises agent-provided SVG with the same profile the file viewer trusts. */
export function sanitizeSvg(source: string): string | null {
  if (!source.trim() || source.length > MAX_SVG_BYTES) return null;
  if (!/<svg[\s>]/i.test(source)) return null;
  const clean = DOMPurify.sanitize(source, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_ATTR: ['xlink:href'],
    FORBID_TAGS: ['script', 'foreignObject'],
  });
  return /<svg[\s>]/i.test(clean) ? clean : null;
}

export function ChatSvg({ markup, label = 'Inline diagram' }: { markup: string; label?: string }) {
  return (
    <div
      role="img"
      aria-label={label}
      className="sa-chat-svg my-2 w-full max-w-[42rem] overflow-auto rounded-xl bg-[var(--bg-card)] px-3 py-2.5 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-h-[320px] [&_svg]:max-w-full"
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}
