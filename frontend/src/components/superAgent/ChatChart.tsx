import { useMemo } from 'react';

export type ChartType = 'bar' | 'line' | 'area' | 'sparkline' | 'donut' | 'kpi';

export interface ChartPoint {
  label: string;
  value: number;
}

export interface ChartSeries {
  name: string;
  values: number[];
}

export interface ChartSpec {
  type: ChartType;
  title?: string;
  unit?: string;
  caption?: string;
  data: ChartPoint[];
  labels: string[];
  series: ChartSeries[];
  value?: string;
  delta?: string;
}

const CHART_TYPES: ChartType[] = ['bar', 'line', 'area', 'sparkline', 'donut', 'kpi'];
const MAX_POINTS = 40;
const MAX_SERIES = 6;

const SERIES_BAR = ['bg-sky-400/80', 'bg-emerald-400/80', 'bg-amber-400/80', 'bg-rose-400/80', 'bg-violet-400/80', 'bg-teal-400/80'];
const SERIES_LINE = ['text-sky-400', 'text-emerald-400', 'text-amber-400', 'text-rose-400', 'text-violet-400', 'text-teal-400'];
const SERIES_DOT = ['bg-sky-400', 'bg-emerald-400', 'bg-amber-400', 'bg-rose-400', 'bg-violet-400', 'bg-teal-400'];

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function toNumber(value: unknown): number | null {
  const numeric = isFiniteNumber(value) ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

/**
 * Parses the JSON body of a ```chart fence. Accepts either a single `data` series
 * or `labels` + `series[]` for grouped charts. Returns null for unusable bodies so
 * the message renderer can fall back to a plain code block.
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
      const value = toNumber(point.value);
      if (value === null) continue;
      points.push({ label, value });
    }
  }

  const series: ChartSeries[] = [];
  if (Array.isArray(source.series)) {
    for (const entry of source.series.slice(0, MAX_SERIES)) {
      if (!entry || typeof entry !== 'object') continue;
      const row = entry as Record<string, unknown>;
      const values = Array.isArray(row.values)
        ? row.values.slice(0, MAX_POINTS).map(toNumber).filter((value): value is number => value !== null)
        : [];
      if (values.length === 0) continue;
      const name = typeof row.name === 'string' && row.name.trim() ? row.name.trim() : `series ${series.length + 1}`;
      series.push({ name, values });
    }
  }

  let labels: string[] = Array.isArray(source.labels)
    ? source.labels.slice(0, MAX_POINTS).map(label => String(label))
    : [];
  if (series.length > 0) {
    const width = Math.min(...series.map(item => item.values.length));
    series.forEach(item => { item.values = item.values.slice(0, Math.max(width, 0)); });
    labels = labels.slice(0, width);
    if (labels.length < width) {
      labels = Array.from({ length: width }, (_, index) => labels[index] ?? String(index + 1));
    }
    if (points.length === 0) {
      points.push(...labels.map((label, index) => ({ label, value: series[0].values[index] })));
    }
  } else if (points.length > 0) {
    labels = points.map(point => point.label);
  }

  // A single `data` series is enough for an area chart; promote it so the stacked
  // renderer has one uniform code path.
  if (type === 'area' && series.length === 0 && points.length > 0) {
    series.push({ name: typeof source.title === 'string' ? source.title : 'value', values: points.map(point => point.value) });
    labels = points.map(point => point.label);
  }

  const kpiValue = typeof source.value === 'number' || typeof source.value === 'string'
    ? String(source.value)
    : undefined;
  const usable = series.length > 0 || points.length > 0;
  if (type === 'kpi' && !kpiValue && !usable) return null;
  if (type !== 'kpi' && !usable) return null;

  return {
    type,
    title: typeof source.title === 'string' ? source.title : undefined,
    unit: typeof source.unit === 'string' ? source.unit : undefined,
    caption: typeof source.caption === 'string' ? source.caption : undefined,
    data: points,
    labels,
    series,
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
  if (spec.series.length > 0) {
    const parts = spec.series
      .map(series => `${series.name}: ${series.values.map(value => formatValue(value)).join('/')}`)
      .join('; ');
    return `${spec.title ? `${spec.title}: ` : ''}${spec.type} chart — ${parts}`;
  }
  const pairs = spec.data.map(point => `${point.label} ${formatValue(point.value)}${spec.unit || ''}`).join(', ');
  return `${spec.title ? `${spec.title}: ` : ''}${spec.type} chart — ${pairs}`;
}

const GRID_STYLE = { backgroundImage: 'repeating-linear-gradient(to top, transparent 0 25px, var(--border-color) 25px 26px)' };

function BarBody({ spec }: { spec: ChartSpec }) {
  const max = Math.max(...spec.data.map(point => Math.abs(point.value)), 1);
  return (
    <div>
      <div className="flex h-[104px] items-end gap-1.5 border-b border-[var(--border-color)]/40" style={GRID_STYLE}>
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

function MultiBarBody({ spec }: { spec: ChartSpec }) {
  const max = Math.max(...spec.series.flatMap(series => series.values.map(Math.abs)), 1);
  return (
    <div>
      <div className="flex h-[104px] items-end gap-2 border-b border-[var(--border-color)]/40" style={GRID_STYLE}>
        {spec.labels.map((label, labelIndex) => (
          <div key={`${labelIndex}-${label}`} className="flex h-full min-w-0 flex-1 items-end justify-center gap-[2px]">
            {spec.series.map((series, seriesIndex) => (
              <div
                key={`${labelIndex}-${series.name}`}
                title={`${series.name} · ${label}: ${formatValue(series.values[labelIndex])}${spec.unit || ''}`}
                className={`w-full max-w-[14px] rounded-t-[2px] ${SERIES_BAR[seriesIndex % SERIES_BAR.length]}`}
                style={{ height: `${Math.max(3, (Math.abs(series.values[labelIndex]) / max) * 100)}%` }}
              />
            ))}
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-2">
        {spec.labels.map((label, index) => (
          <div key={`${index}-${label}-label`} className="min-w-0 flex-1 truncate text-center font-sans text-[9px] text-[var(--text-muted)]">
            {label}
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
          <span className="truncate">{spec.labels[0]}</span>
          <span className="truncate">{spec.labels[spec.labels.length - 1]}</span>
        </div>
      )}
    </div>
  );
}

function MultiLineBody({ spec }: { spec: ChartSpec }) {
  const geometry = useMemo(() => {
    const allValues = spec.series.flatMap(series => series.values);
    const lowest = Math.min(...allValues);
    const highest = Math.max(...allValues);
    const span = highest - lowest || 1;
    const step = spec.labels.length > 1 ? 100 / (spec.labels.length - 1) : 0;
    return {
      min: lowest,
      max: highest,
      paths: spec.series.map(series => series.values
        .map((value, index) => {
          const x = +(index * step).toFixed(2);
          const y = +(100 - ((value - lowest) / span) * 92 - 4).toFixed(2);
          return `${index === 0 ? 'M' : 'L'}${x} ${y}`;
        })
        .join(' ')),
    };
  }, [spec]);

  return (
    <div>
      <div
        className="relative h-[96px]"
        style={{ backgroundImage: 'repeating-linear-gradient(to top, transparent 0 23px, var(--border-color) 23px 24px)' }}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full overflow-visible" aria-hidden="true">
          {geometry.paths.map((path, index) => (
            <path
              key={`series-path-${index}`}
              d={path}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              className={SERIES_LINE[index % SERIES_LINE.length]}
            />
          ))}
        </svg>
        <div className="absolute inset-0 flex">
          {spec.labels.map((label, index) => (
            <span
              key={`${index}-${label}-hover`}
              className="h-full flex-1"
              title={`${label}: ${spec.series.map(series => `${series.name} ${formatValue(series.values[index])}${spec.unit || ''}`).join(', ')}`}
            />
          ))}
        </div>
        <div className="pointer-events-none absolute inset-y-0 right-0 flex flex-col justify-between py-0.5 text-right">
          <span className="font-mono text-[8px] tabular-nums text-[var(--text-muted)]">{formatValue(geometry.max)}</span>
          <span className="font-mono text-[8px] tabular-nums text-[var(--text-muted)]">{formatValue(geometry.min)}</span>
        </div>
      </div>
      <div className="mt-1 flex justify-between font-sans text-[9px] text-[var(--text-muted)]">
        <span className="truncate">{spec.labels[0]}</span>
        <span className="truncate">{spec.labels[spec.labels.length - 1]}</span>
      </div>
    </div>
  );
}

function AreaBody({ spec }: { spec: ChartSpec }) {
  const geometry = useMemo(() => {
    const cumulative = spec.labels.map(() => 0);
    const layers: Array<{ fill: string; line: string; index: number }> = [];
    const step = spec.labels.length > 1 ? 100 / (spec.labels.length - 1) : 0;

    for (const series of spec.series) {
      cumulative.forEach((_, index) => { cumulative[index] += Math.max(series.values[index], 0); });
    }
    const max = Math.max(...cumulative, 1);
    const yFor = (value: number) => +(100 - (value / max) * 92 - 4).toFixed(2);

    const stacked = spec.labels.map(() => 0);
    for (let seriesIndex = 0; seriesIndex < spec.series.length; seriesIndex += 1) {
      const series = spec.series[seriesIndex];
      const bottoms = [...stacked];
      stacked.forEach((value, index) => { stacked[index] = value + Math.max(series.values[index], 0); });
      const topPoints = stacked.map((value, index) => `${+(index * step).toFixed(2)},${yFor(value)}`);
      const bottomPoints = bottoms.map((value, index) => `${+(index * step).toFixed(2)},${yFor(value)}`).reverse();
      layers.push({
        index: seriesIndex,
        line: `M ${topPoints.join(' L ')}`,
        fill: `M ${topPoints.join(' L ')} L ${bottomPoints.join(' L ')} Z`,
      });
    }

    return { max, layers };
  }, [spec.labels, spec.series]);

  return (
    <div>
      <div
        className="relative h-[96px]"
        style={{ backgroundImage: 'repeating-linear-gradient(to top, transparent 0 23px, var(--border-color) 23px 24px)' }}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full overflow-visible" aria-hidden="true">
          {geometry.layers.map(layer => (
            <path
              key={`area-${layer.index}`}
              d={layer.fill}
              fill="currentColor"
              fillOpacity={0.22}
              stroke="currentColor"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
              className={SERIES_LINE[layer.index % SERIES_LINE.length]}
            />
          ))}
        </svg>
        <div className="absolute inset-0 flex">
          {spec.labels.map((label, index) => (
            <span
              key={`${index}-${label}-hover`}
              className="h-full flex-1"
              title={`${label}: ${spec.series.map(series => `${series.name} ${formatValue(series.values[index])}${spec.unit || ''}`).join(', ')}`}
            />
          ))}
        </div>
        <div className="pointer-events-none absolute inset-y-0 right-0 flex flex-col justify-between py-0.5 text-right">
          <span className="font-mono text-[8px] tabular-nums text-[var(--text-muted)]">{formatValue(geometry.max)}</span>
          <span className="font-mono text-[8px] tabular-nums text-[var(--text-muted)]">0</span>
        </div>
      </div>
      <div className="mt-1 flex justify-between font-sans text-[9px] text-[var(--text-muted)]">
        <span className="truncate">{spec.labels[0]}</span>
        <span className="truncate">{spec.labels[spec.labels.length - 1]}</span>
      </div>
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

function SeriesLegend({ spec }: { spec: ChartSpec }) {
  if (spec.series.length < 2) return null;
  return (
    <ul aria-label="Chart series" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
      {spec.series.map((series, index) => (
        <li key={`${index}-${series.name}`} className="flex items-center gap-1.5 font-sans text-[9px] text-[var(--text-muted)]">
          <span className={`h-1.5 w-1.5 rounded-full ${SERIES_DOT[index % SERIES_DOT.length]}`} aria-hidden="true" />
          <span className="truncate">{series.name}</span>
        </li>
      ))}
    </ul>
  );
}

export function ChatChart({ spec }: { spec: ChartSpec }) {
  const multiSeries = spec.series.length > 1 && (spec.type === 'bar' || spec.type === 'line' || spec.type === 'area' || spec.type === 'sparkline');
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

      <SeriesLegend spec={spec} />

      {spec.type === 'bar' && (multiSeries ? <MultiBarBody spec={spec} /> : <BarBody spec={spec} />)}
      {spec.type === 'line' && (multiSeries ? <MultiLineBody spec={spec} /> : <LineBody spec={spec} />)}
      {spec.type === 'area' && <AreaBody spec={spec} />}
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
