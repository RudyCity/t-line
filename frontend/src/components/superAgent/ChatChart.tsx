import type { ChartSpec } from './chatChartSpec';
import { AreaBody, BarBody, describe, DonutBody, formatValue, KpiBody, LineBody, MultiBarBody, MultiLineBody, SERIES_DOT } from './ChatChartBodies';

export { parseChartSpec } from './chatChartSpec';
export type { ChartSeries, ChartSpec } from './chatChartSpec';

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
