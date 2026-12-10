import { useMemo } from 'react';
import type { ChartSpec } from './chatChartSpec';

export const SERIES_BAR = ['bg-sky-400/80', 'bg-emerald-400/80', 'bg-amber-400/80', 'bg-rose-400/80', 'bg-violet-400/80', 'bg-teal-400/80'];
export const SERIES_LINE = ['text-sky-400', 'text-emerald-400', 'text-amber-400', 'text-rose-400', 'text-violet-400', 'text-teal-400'];
export const SERIES_DOT = ['bg-sky-400', 'bg-emerald-400', 'bg-amber-400', 'bg-rose-400', 'bg-violet-400', 'bg-teal-400'];

export function formatValue(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(Math.round(value * 100) / 100);
}

export function describe(spec: ChartSpec): string {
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

export function BarBody({ spec }: { spec: ChartSpec }) {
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

export function MultiBarBody({ spec }: { spec: ChartSpec }) {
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

export function LineBody({ spec, sparkline = false }: { spec: ChartSpec; sparkline?: boolean }) {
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

export function MultiLineBody({ spec }: { spec: ChartSpec }) {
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

export function AreaBody({ spec }: { spec: ChartSpec }) {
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

export function DonutBody({ spec }: { spec: ChartSpec }) {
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

export function KpiBody({ spec }: { spec: ChartSpec }) {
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
