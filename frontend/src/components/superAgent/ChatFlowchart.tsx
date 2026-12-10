import { useId, useMemo } from 'react';
import type { FlowGraph } from './flowchartSpec';
import { layoutFlowchart } from './flowchartSpec';

const NODE_WIDTH = 152;
const NODE_HEIGHT = 40;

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
