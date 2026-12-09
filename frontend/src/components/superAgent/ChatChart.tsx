import { useMemo } from 'react';

export type ChartType = 'bar' | 'line' | 'sparkline' | 'donut' | 'kpi';

export interface ChartPoint {
  label: string;
  value: number;
}

export interface ChartSpec {
  type: ChartType;
  title?: string;
  unit?: string;
  caption?: string;
  data: ChartPoint[];
  value?: string;
  delta?: string;
}

const CHART_TYPES: ChartType[] = ['bar', 'line', 'sparkline', 'donut', 'kpi'];
const MAX_POINTS = 40;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Parses the JSON body of a ```chart fence. Returns null for anything that is
 * not a usable spec so the caller can fall back to a plain code block instead of
 * rendering a broken figure.
 */
export function parseChartSpec(text: string): ChartSpec | null {
  if (!text.trim()) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const type = typeof source.type === 'string' && CHART_TYPES.includes(source.type as ChartType)
    ? (source.type as ChartType)
    : 'bar';

  const points: ChartPoint[] = [];
  if (Array.isArray(source.data)) {
    for (const entry of source.data.slice(0, MAX_POINTS)) {
      if (!entry || typeof entry !== 'object') continue;
      const point = entry as Record<string, unknown>;
      const label = typeof point.label === 'string' || typeof point.label === 'number'
        ? String(point.label)
        : String(points.length + 1);
      const value = isFiniteNumber(point.value) ? point.value : Number(point.value);
      if (!isFiniteNumber(value)) continue;
      points.push({ label, value });
    }
  }

  const kpiValue = typeof source.value === 'number' || typeof source.value === 'string'
    ? String(source.value)
    : undefined;
  if (type === 'kpi' && !kpiValue && points.length === 0) return null;
  if (type !== 'kpi' && points.length === 0) return null;

  return {
    type,
    title: typeof source.title === 'string' ? source.title : undefined,
    unit: typeof source.unit === 'string' ? source.unit : undefined,
    caption: typeof source.caption === 'string' ? source.caption : undefined,
    data: points,
    value: kpiValue,
    delta: typeof source.delta === 'number' || typeof source.delta === 'string' ? String(source.delta) : undefined,
  };
}

function formatValue(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(Math.round(value * 100) / 100);
}

function describe(spec: ChartSpec): string {
  if (spec.type === 'kpi') {
    return `${spec.title || 'Metric'} ${spec.value ?? ''}${spec.unit ? ` ${spec.unit}` : ''}${spec.delta ? ` (${spec.delta})` : ''}`;
  }
  const pairs = spec.data.map(point => `${point.label} ${formatValue(point.value)}${spec.unit || ''}`).join(', ');
  return `${spec.title ? `${spec.title}: ` : ''}${spec.type} chart — ${pairs}`;
}

function BarBody({ spec }: { spec: ChartSpec }) {
  const max = Math.max(...spec.data.map(point => Math.abs(point.value)), 1);
  return (
    <div>
      <div
        className="flex h-[104px] items-end gap-1.5 border-b border-[var(--border-color)]/40"
        style={{ backgroundImage: 'repeating-linear-gradient(to top, transparent 0 25px, var(--border-color) 25px 26px)' }}
      >
        {spec.data.map((point, index) => (
          <div key={`${index}-${point.label}`} className="group flex h-full min-w-0 flex-1 flex-col justify-end">
            <div
              className="w-full rounded-t-[3px] bg-[var(--color-primary)]/80 transition-colors group-hover:bg-[var(--color-primary)]"
              style={{ height: `${Math.max(4, (Math.abs(point.value) / max) * 100)}%` }}
              title={`${point.label}: ${formatValue(point.value)}${spec.unit || ''}`}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex items-start gap-1.5">
        {spec.data.map((point, index) => (
          <div key={`${index}-${point.label}-label`} className="min-w-0 flex-1 text-center">
            <div className="truncate font-mono text-[9px] tabular-nums text-[var(--text-muted)]">
              {formatValue(point.value)}
            </div>
            <div className="truncate font-sans text-[9px] text-[var(--text-muted)]">{point.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function LineBody({ spec, sparkline = false }: { spec: ChartSpec; sparkline?: boolean }) {
  const { path, last, min, max } = useMemo(() => {
    const values = spec.data.map(point => point.value);
    const lowest = Math.min(...values);
    const highest = Math.max(...values);
    const span = highest - lowest || 1;
    const step = values.length > 1 ? 100 / (values.length - 1) : 0;
    const points = values.map((value, index) => ({
      x: +(index * step).toFixed(2),
      y: +(100 - ((value - lowest) / span) * 92 - 4).toFixed(2),
    }));
    return {
      path: points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' '),
      last: points[points.length - 1],
      min: lowest,
      max: highest,
    };
  }, [spec.data]);

  return (
    <div>
      <div
        className="relative"
        style={{
          height: sparkline ? 36 : 96,
          backgroundImage: sparkline
            ? undefined
            : 'repeating-linear-gradient(to top, transparent 0 23px, var(--border-color) 23px 24px)',
        }}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full overflow-visible" aria-hidden="true">
          <path
            d={path}
            fill="none"
            stroke="var(--color-primary)"
            strokeWidth={sparkline ? 2 : 1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {!sparkline && last && (
          <span
            className="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--color-primary)]"
            style={{ left: `${last.x}%`, top: `${last.y}%` }}
            aria-hidden="true"
          />
        )}
        <div className="absolute inset-0 flex">
          {spec.data.map((point, index) => (
            <span
              key={`${index}-${point.label}-hover`}
              className="h-full flex-1"
              title={`${point.label}: ${formatValue(point.value)}${spec.unit || ''}`}
            />
          ))}
        </div>
        {!sparkline && (
          <div className="pointer-events-none absolute inset-y-0 right-0 flex flex-col justify-between py-0.5 text-right">
            <span className="font-mono text-[8px] tabular-nums text-[var(--text-muted)]">{formatValue(max)}</span>
            <span className="font-mono text-[8px] tabular-nums text-[var(--text-muted)]">{formatValue(min)}</span>
          </div>
        )}
      </div>
      {!sparkline && (
        <div className="mt-1 flex justify-between font-sans text-[9px] text-[var(--text-muted)]">
          <span className="truncate">{spec.data[0]?.label}</span>
          <span className="truncate">{spec.data[spec.data.length - 1]?.label}</span>
        </div>
      )}
    </div>
  );
}

function DonutBody({ spec }: { spec: ChartSpec }) {
  const total = spec.data.reduce((sum, point) => sum + Math.abs(point.value), 0) || 1;
  let offset = 0;
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="flex items-center gap-4">
      <div className="relative h-[108px] w-[108px] shrink-0">
        <svg viewBox="0 0 108 108" className="h-full w-full -rotate-90" aria-hidden="true">
          {spec.data.map((point, index) => {
            const share = Math.abs(point.value) / total;
            const dash = share * circumference;
            const circle = (
              <circle
                key={`${index}-${point.label}`}
                cx="54"
                cy="54"
                r={radius}
                fill="none"
                stroke="var(--color-primary)"
                strokeOpacity={Math.max(0.3, 1 - index * 0.16)}
                strokeWidth="12"
                strokeDasharray={`${dash} ${circumference - dash}`}
                strokeDashoffset={-offset}
              />
            );
            offset += dash;
            return circle;
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-mono text-sm tabular-nums text-[var(--text-main)]">{formatValue(total)}</span>
          {spec.unit && <span className="text-[9px] text-[var(--text-muted)]">{spec.unit}</span>}
        </div>
      </div>
      <ul className="min-w-0 space-y-1">
        {spec.data.map((point, index) => (
          <li key={`${index}-${point.label}-legend`} className="flex items-center gap-2 text-[10px]">
            <span
              className="h-2 w-2 shrink-0 rounded-full bg-[var(--color-primary)]"
              style={{ opacity: Math.max(0.3, 1 - index * 0.16) }}
              aria-hidden="true"
            />
            <span className="truncate text-[var(--text-main)]">{point.label}</span>
            <span className="ml-auto font-mono tabular-nums text-[var(--text-muted)]">
              {formatValue(point.value)}{spec.unit || ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function KpiBody({ spec }: { spec: ChartSpec }) {
  const deltaNumber = spec.delta ? Number.parseFloat(spec.delta) : Number.NaN;
  const positive = Number.isFinite(deltaNumber) ? deltaNumber >= 0 : true;
  return (
    <div className="flex items-end gap-3">
      <span className="font-mono text-2xl font-semibold tabular-nums text-[var(--text-main)]">
        {spec.value}
        {spec.unit && <span className="ml-1 text-xs font-normal text-[var(--text-muted)]">{spec.unit}</span>}
      </span>
      {spec.delta && (
        <span className={`font-mono text-[11px] tabular-nums ${positive ? 'text-emerald-500' : 'text-rose-500'}`}>
          {positive ? '▲' : '▼'} {spec.delta}
        </span>
      )}
    </div>
  );
}

export function ChatChart({ spec }: { spec: ChartSpec }) {
  return (
    <figure
      className="sa-chat-chart my-2 w-full max-w-[42rem] rounded-xl bg-[var(--bg-card)] px-3 py-2.5"
      role="img"
      aria-label={describe(spec)}
    >
      {(spec.title || spec.type !== 'kpi') && (
        <figcaption className="mb-2 flex items-baseline justify-between gap-2">
          <span className="truncate font-sans text-[11px] font-medium text-[var(--text-main)]">
            {spec.title || (spec.type === 'sparkline' ? 'Trend' : 'Chart')}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 font-mono text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
            <span>{spec.type}</span>
            {spec.unit && <span className="normal-case tracking-normal">· {spec.unit}</span>}
          </span>
        </figcaption>
      )}

      {spec.type === 'bar' && <BarBody spec={spec} />}
      {spec.type === 'line' && <LineBody spec={spec} />}
      {spec.type === 'sparkline' && <LineBody spec={spec} sparkline />}
      {spec.type === 'donut' && <DonutBody spec={spec} />}
      {spec.type === 'kpi' && <KpiBody spec={spec} />}

      {spec.caption && (
        <p className="mt-2 font-sans text-[10px] leading-snug text-[var(--text-muted)]">{spec.caption}</p>
      )}
      {spec.data.length > 1 && (
        <ul className="sr-only">
          {spec.data.map((point, index) => (
            <li key={`${index}-${point.label}-sr`}>{point.label}: {formatValue(point.value)}{spec.unit || ''}</li>
          ))}
        </ul>
      )}
    </figure>
  );
}
