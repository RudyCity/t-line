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
