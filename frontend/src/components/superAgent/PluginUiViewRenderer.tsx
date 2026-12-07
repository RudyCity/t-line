import React from 'react';
import type { PluginUiView } from './pluginTypes';

interface PluginUiViewRendererProps {
  view: PluginUiView;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Cell/entry text for inert data: strings pass through, primitives are
 * stringified, structured values fall back to compact JSON rather than
 * "[object Object]". Never throws. */
function cellText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return String(value);
  }
}

function stringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.map((item) => cellText(item));
}

interface NormalizedColumn {
  key: string;
  label: string;
}

/** Columns arrive either as plain strings (documented shape) or as
 * `{ key, label }` descriptors (live Core shape; label defaults to key). */
function tableColumns(value: unknown): NormalizedColumn[] | null {
  if (!Array.isArray(value)) return null;
  const columns: NormalizedColumn[] = [];
  for (const column of value) {
    if (typeof column === 'string') {
      columns.push({ key: column, label: column });
      continue;
    }
    if (isRecord(column) && typeof column.key === 'string') {
      const label = typeof column.label === 'string' && column.label.trim() !== '' ? column.label : column.key;
      columns.push({ key: column.key, label });
      continue;
    }
    return null;
  }
  return columns;
}

/** Rows arrive positionally (`string[][]`) or keyed by column key
 * (`Record<string, unknown>[]`). Both are normalised to one cell per column. */
function tableRows(value: unknown, columns: NormalizedColumn[]): string[][] | null {
  if (!Array.isArray(value)) return null;
  const rows: string[][] = [];
  for (const row of value) {
    if (Array.isArray(row)) {
      rows.push(columns.map((_, index) => cellText(row[index])));
      continue;
    }
    if (isRecord(row)) {
      rows.push(columns.map((column) => cellText(row[column.key])));
      continue;
    }
    return null;
  }
  return rows;
}

interface NormalizedPair {
  key: string;
  value: string;
}

/** Key/value fields arrive as `pairs` (documented shape) or as `entries`
 * (live Core shape). String-valued pairs win; entries are used otherwise. */
function keyValuePairs(body: Record<string, unknown>): NormalizedPair[] | null {
  const fromPairs: NormalizedPair[] = [];
  if (isRecord(body.pairs)) {
    for (const [key, value] of Object.entries(body.pairs)) {
      if (typeof value === 'string') fromPairs.push({ key, value });
    }
    if (fromPairs.length > 0) return fromPairs;
  }
  if (!Array.isArray(body.entries)) return isRecord(body.pairs) ? fromPairs : null;
  const fromEntries: NormalizedPair[] = [];
  const seen = new Set<string>();
  for (const entry of body.entries) {
    if (!isRecord(entry) || typeof entry.key !== 'string' || seen.has(entry.key)) continue;
    seen.add(entry.key);
    fromEntries.push({ key: entry.key, value: cellText(entry.value) });
  }
  return fromEntries;
}

function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? 'null';
  } catch {
    return '[unserialisable view]';
  }
}

const Quiet: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-[10px] text-[var(--text-muted)]">{children}</p>
);

const JsonBody: React.FC<{ value: unknown; label?: string }> = ({ value, label }) => (
  <div className="space-y-1">
    {label && <div className="text-[10px] text-amber-500">{label}</div>}
    <pre className="max-h-48 overflow-auto rounded border border-[var(--border-color)] bg-[var(--bg-sidebar)] p-2 text-[10px] leading-4 text-[var(--text-muted)] font-mono whitespace-pre-wrap break-words">
      {formatJson(value)}
    </pre>
  </div>
);

const ViewBody: React.FC<{ body: Record<string, unknown> }> = ({ body }) => {
  switch (body.kind) {
    case 'list': {
      const items = stringList(body.items);
      if (!items) return <JsonBody value={body} label="Unrecognised list view" />;
      if (items.length === 0) return <Quiet>This panel lists nothing yet.</Quiet>;
      return (
        <ul className="space-y-1 text-[10px] text-[var(--text-main)]">
          {items.map((item, index) => (
            <li key={`${index}-${item}`} className="flex items-start gap-2 break-words">
              <span aria-hidden="true" className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[var(--text-dark)]" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      );
    }
    case 'table': {
      const columns = tableColumns(body.columns);
      const rows = columns ? tableRows(body.rows, columns) : null;
      if (!columns || !rows) return <JsonBody value={body} label="Unrecognised table view" />;
      if (columns.length === 0) return <Quiet>This table has no columns yet.</Quiet>;
      return (
        <div className="max-w-full overflow-x-auto">
          <table className="w-full border-collapse text-left text-[10px]">
            <thead>
              <tr>
                {columns.map((column, index) => (
                  <th
                    key={`${index}-${column.key}`}
                    scope="col"
                    className="border-b border-[var(--border-color)] px-2 py-1 font-medium text-[var(--text-muted)] whitespace-nowrap"
                  >
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={columns.length} className="px-2 py-1 text-[var(--text-muted)]">
                    This table has no rows yet.
                  </td>
                </tr>
              )}
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex} className="align-top">
                  {columns.map((column, columnIndex) => (
                    <td
                      key={`${columnIndex}-${column.key}`}
                      className="border-b border-[var(--border-subtle)] px-2 py-1 text-[var(--text-main)] break-words"
                    >
                      {row[columnIndex] ?? ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case 'keyvalue': {
      const pairs = keyValuePairs(body);
      if (!pairs) return <JsonBody value={body} label="Unrecognised key/value view" />;
      if (pairs.length === 0) return <Quiet>This panel has no fields yet.</Quiet>;
      return (
        <dl className="grid grid-cols-[minmax(72px,auto)_1fr] gap-x-3 gap-y-1 text-[10px]">
          {pairs.map((pair) => (
            <React.Fragment key={pair.key}>
              <dt className="text-[var(--text-muted)] font-mono break-words">{pair.key}</dt>
              <dd className="text-[var(--text-main)] break-words">{pair.value}</dd>
            </React.Fragment>
          ))}
        </dl>
      );
    }
    case 'text': {
      if (typeof body.text !== 'string') return <JsonBody value={body} label="Unrecognised text view" />;
      if (body.text.trim() === '') return <Quiet>This panel has no text yet.</Quiet>;
      return (
        <p className="whitespace-pre-wrap break-words text-[10px] leading-4 text-[var(--text-main)]">
          {body.text}
        </p>
      );
    }
    default:
      return <JsonBody value={body} label="Unrecognised view format" />;
  }
};

/** Renders one plugin-declared panel. The view is inert data from Core: this
 * component only switches on its `kind` and never executes plugin code. */
export const PluginUiViewRenderer: React.FC<PluginUiViewRendererProps> = ({ view }) => {
  const body = isRecord(view.view) ? view.view : {};
  const heading = view.title || view.id || 'Plugin panel';
  return (
    <section
      aria-label={`Plugin panel ${heading}`}
      className="rounded border border-[var(--border-color)] bg-[var(--bg-card)] px-3 py-2 space-y-1.5"
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-[11px] font-medium text-[var(--text-main)] break-words">{heading}</h4>
        {view.slot && (
          <span className="shrink-0 rounded border border-[var(--border-color)] px-1.5 py-0.5 text-[10px] font-mono text-[var(--text-muted)]">
            {view.slot}
          </span>
        )}
      </div>
      <ViewBody body={body} />
    </section>
  );
};
