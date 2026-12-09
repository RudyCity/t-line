export type CardType = 'stat' | 'progress' | 'comparison' | 'timeline' | 'facts';

export interface CardItem {
  label: string;
  value?: string;
  max?: number;
  delta?: string;
  detail?: string;
  state?: 'done' | 'active' | 'pending';
}

export interface CardSpec {
  type: CardType;
  title?: string;
  caption?: string;
  unit?: string;
  value?: string;
  delta?: string;
  trend?: number[];
  items: CardItem[];
}

const CARD_TYPES: CardType[] = ['stat', 'progress', 'comparison', 'timeline', 'facts'];
const MAX_ITEMS = 24;
const MAX_TREND = 48;

function text(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function state(value: unknown): CardItem['state'] {
  return value === 'done' || value === 'active' || value === 'pending' ? value : undefined;
}

function parseItems(source: unknown): CardItem[] {
  if (!Array.isArray(source)) return [];
  const items: CardItem[] = [];
  for (const entry of source.slice(0, MAX_ITEMS)) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const label = text(row.label);
    if (!label) continue;
    const max = typeof row.max === 'number' && Number.isFinite(row.max) && row.max > 0 ? row.max : undefined;
    items.push({
      label,
      value: text(row.value),
      max,
      delta: text(row.delta),
      detail: text(row.detail),
      state: state(row.state),
    });
  }
  return items;
}

/**
 * Parses the JSON body of a ```card fence. Returns null for anything unusable so
 * the message renderer can fall back to a plain code block.
 */
export function parseCardSpec(body: string): CardSpec | null {
  if (!body.trim()) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const type = CARD_TYPES.includes(source.type as CardType) ? (source.type as CardType) : null;
  if (!type) return null;

  const items = parseItems(source.items);
  const value = text(source.value);
  if (type === 'stat' && !value && !items[0]?.value) return null;
  if (type !== 'stat' && items.length === 0) return null;

  const trend = Array.isArray(source.trend)
    ? source.trend
      .slice(0, MAX_TREND)
      .map(point => (typeof point === 'number' ? point : Number(point)))
      .filter(point => Number.isFinite(point))
    : [];

  return {
    type,
    title: text(source.title),
    caption: text(source.caption),
    unit: text(source.unit),
    value: value ?? items[0]?.value,
    delta: text(source.delta) ?? items[0]?.delta,
    trend: trend.length > 1 ? trend : undefined,
    items,
  };
}

/** Percentage used by progress rows (numeric prefix of the value, clamped). */
export function progressPercent(item: CardItem): number {
  const numeric = Number.parseFloat((item.value || '').replace(/[^0-9.-]/g, ''));
  if (!Number.isFinite(numeric)) return 0;
  const max = item.max ?? 100;
  return Math.max(0, Math.min(100, Math.round((numeric / max) * 100)));
}
