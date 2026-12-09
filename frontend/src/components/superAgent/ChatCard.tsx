import { progressPercent, type CardItem, type CardSpec } from './cardSpec';

function Sparkline({ trend }: { trend: number[] }) {
  const min = Math.min(...trend);
  const max = Math.max(...trend);
  const span = max - min || 1;
  const step = trend.length > 1 ? 100 / (trend.length - 1) : 0;
  const points = trend.map((value, index) => `${+(index * step).toFixed(2)},${+(100 - ((value - min) / span) * 92 - 4).toFixed(2)}`);
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-10 w-24 shrink-0" aria-hidden="true">
      <polyline
        points={points.join(' ')}
        fill="none"
        stroke="var(--color-primary)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function DeltaChip({ delta }: { delta: string }) {
  const numeric = Number.parseFloat(delta.replace(/[^0-9.-]/g, ''));
  const positive = Number.isFinite(numeric) ? numeric >= 0 : true;
  return (
    <span className={`font-mono text-[11px] tabular-nums ${positive ? 'text-emerald-500' : 'text-rose-500'}`}>
      {positive ? '▲' : '▼'} {delta}
    </span>
  );
}

function StatBody({ spec }: { spec: CardSpec }) {
  return (
    <div className="flex items-end justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-end gap-2">
          <span className="font-mono text-2xl font-semibold leading-none tabular-nums text-[var(--text-main)]">
            {spec.value}
          </span>
          {spec.unit && <span className="pb-0.5 text-[11px] text-[var(--text-muted)]">{spec.unit}</span>}
        </div>
        {spec.delta && <div className="mt-1"><DeltaChip delta={spec.delta} /></div>}
      </div>
      {spec.trend && <Sparkline trend={spec.trend} />}
    </div>
  );
}

function ProgressBody({ spec }: { spec: CardSpec }) {
  return (
    <ul className="space-y-2">
      {spec.items.map((item, index) => {
        const percent = progressPercent(item);
        return (
          <li key={`${index}-${item.label}`}>
            <div className="mb-1 flex items-baseline justify-between gap-2 text-[10px]">
              <span className="truncate font-sans text-[var(--text-main)]">{item.label}</span>
              <span className="shrink-0 font-mono tabular-nums text-[var(--text-muted)]">
                {item.value}{spec.unit && !String(item.value || '').includes('%') ? ` ${spec.unit}` : ''}
              </span>
            </div>
            <div
              className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-color)]/35"
              role="progressbar"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`${item.label}: ${percent}%`}
            >
              <div className="h-full rounded-full bg-[var(--color-primary)]" style={{ width: `${percent}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function ComparisonBody({ spec }: { spec: CardSpec }) {
  const columns = spec.items.slice(0, 4);
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.max(columns.length, 1)}, minmax(0, 1fr))` }}>
      {columns.map((item, index) => (
        <div key={`${index}-${item.label}`} className="rounded-lg bg-[var(--surface-overlay)] px-2.5 py-2">
          <div className="truncate font-sans text-[10px] text-[var(--text-muted)]">{item.label}</div>
          <div className="mt-0.5 flex items-baseline gap-1">
            <span className="font-mono text-base font-semibold tabular-nums text-[var(--text-main)]">{item.value}</span>
            {spec.unit && <span className="text-[9px] text-[var(--text-muted)]">{spec.unit}</span>}
          </div>
          {item.delta && <div className="mt-0.5"><DeltaChip delta={item.delta} /></div>}
          {item.detail && <div className="mt-0.5 font-sans text-[9px] text-[var(--text-muted)]">{item.detail}</div>}
        </div>
      ))}
    </div>
  );
}

function TimelineBody({ spec }: { spec: CardSpec }) {
  return (
    <ol className="relative space-y-2.5 pl-4">
      <span className="absolute bottom-1.5 left-[5px] top-1.5 w-px bg-[var(--border-color)]/50" aria-hidden="true" />
      {spec.items.map((item, index) => {
        const state = item.state ?? (index === 0 ? 'done' : 'pending');
        return (
          <li key={`${index}-${item.label}`} className="relative">
            <span
              className={`absolute -left-4 top-1 h-2 w-2 rounded-full ${
                state === 'done'
                  ? 'bg-[var(--color-primary)]'
                  : state === 'active'
                    ? 'bg-[var(--color-primary)] ring-2 ring-[var(--color-primary)]/25'
                    : 'bg-[var(--border-color)]'
              }`}
              aria-hidden="true"
            />
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate font-sans text-[11px] text-[var(--text-main)]">{item.label}</span>
              {item.value && <span className="shrink-0 font-mono text-[9px] tabular-nums text-[var(--text-muted)]">{item.value}</span>}
            </div>
            {item.detail && <p className="font-sans text-[10px] leading-snug text-[var(--text-muted)]">{item.detail}</p>}
          </li>
        );
      })}
    </ol>
  );
}

function FactsBody({ spec }: { spec: CardSpec }) {
  return (
    <dl className="grid grid-cols-[minmax(72px,auto)_1fr] gap-x-4 gap-y-1">
      {spec.items.map((item: CardItem, index) => (
        <div key={`${index}-${item.label}`} className="contents">
          <dt className="truncate font-mono text-[10px] text-[var(--text-muted)]">{item.label}</dt>
          <dd className="truncate font-mono text-[10px] text-[var(--text-main)]">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

const TYPE_LABEL: Record<CardSpec['type'], string> = {
  stat: 'metric',
  progress: 'progress',
  comparison: 'comparison',
  timeline: 'timeline',
  facts: 'facts',
};

export function ChatCard({ spec }: { spec: CardSpec }) {
  return (
    <section
      aria-label={`${spec.title || TYPE_LABEL[spec.type]} card`}
      className="sa-chat-card my-2 w-full max-w-[42rem] rounded-xl bg-[var(--bg-card)] px-3 py-2.5"
    >
      {spec.title && (
        <header className="mb-2 flex items-baseline justify-between gap-2">
          <h4 className="truncate font-sans text-[11px] font-medium text-[var(--text-main)]">{spec.title}</h4>
          <span className="shrink-0 font-mono text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
            {TYPE_LABEL[spec.type]}
          </span>
        </header>
      )}

      {spec.type === 'stat' && <StatBody spec={spec} />}
      {spec.type === 'progress' && <ProgressBody spec={spec} />}
      {spec.type === 'comparison' && <ComparisonBody spec={spec} />}
      {spec.type === 'timeline' && <TimelineBody spec={spec} />}
      {spec.type === 'facts' && <FactsBody spec={spec} />}

      {spec.caption && (
        <p className="mt-2 font-sans text-[10px] leading-snug text-[var(--text-muted)]">{spec.caption}</p>
      )}
      {spec.items.length > 0 && (
        <ul className="sr-only">
          {spec.items.map((item, index) => (
            <li key={`${index}-${item.label}-sr`}>
              {item.label}{item.value ? `: ${item.value}` : ''}{item.delta ? ` (${item.delta})` : ''}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
