export type PluginRuntimeStatus = 'loaded' | 'inactive' | 'quarantined' | 'staged';

export interface PluginIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
}

export interface PluginPermissions {
  fsRead: string[];
  fsWrite: string[];
  net: boolean;
  exec: string[];
  env: string[];
}

export interface PluginStatus {
  id: string;
  dirName: string;
  sourceFile?: string;
  trust: string;
  status: PluginRuntimeStatus;
  legacy: boolean;
  active: boolean;
  issues: PluginIssue[];
  toolNames: string[];
  commandNames: string[];
  eventNames: string[];
  promptIds: string[];
  permissions: PluginPermissions;
}

export interface PluginDiagnostic {
  level: 'warning' | 'error';
  code: string;
  message: string;
}

/** A table column sent by Core as a descriptor instead of a bare label. */
export interface PluginUiTableColumn {
  key: string;
  label?: string;
}

export interface PluginUiKeyValueEntry {
  key: string;
  value: string;
}

/** Declarative panel bodies a plugin may contribute. Nothing is executed in the
 * renderer: Core sends inert data and T-Line renders it with the settings tokens.
 * Both the documented shapes (string columns/positional rows/pairs) and the live
 * Core shapes (column descriptors/keyed rows/entries) are accepted. */
export interface PluginUiListViewBody {
  kind: 'list';
  items: string[];
}

export interface PluginUiTableViewBody {
  kind: 'table';
  columns: Array<string | PluginUiTableColumn>;
  rows: Array<string[] | Record<string, unknown>>;
}

export interface PluginUiKeyValueBody {
  kind: 'keyvalue';
  pairs?: Record<string, string>;
  entries?: PluginUiKeyValueEntry[];
}

export interface PluginUiTextBody {
  kind: 'text';
  text: string;
}

/** Unknown kinds stay inert and render as a JSON fallback instead of failing. */
export type PluginUiViewBody =
  | PluginUiListViewBody
  | PluginUiTableViewBody
  | PluginUiKeyValueBody
  | PluginUiTextBody
  | { kind: string; [key: string]: unknown }
  | Record<string, unknown>;

export interface PluginUiView {
  pluginId: string;
  id: string;
  slot: string;
  title: string;
  view: PluginUiViewBody;
}

export interface PluginSnapshot {
  plugins: PluginStatus[];
  staged: PluginStatus[];
  diagnostics: PluginDiagnostic[];
}

export const STATUS_STYLE: Record<PluginRuntimeStatus, { dot: string; label: string; text: string }> = {
  loaded: { dot: 'bg-emerald-500', label: 'loaded', text: 'text-emerald-500' },
  inactive: { dot: 'bg-amber-500', label: 'inactive', text: 'text-amber-500' },
  quarantined: { dot: 'bg-rose-500', label: 'quarantined', text: 'text-rose-500' },
  staged: { dot: 'bg-sky-500', label: 'staged', text: 'text-sky-500' },
};

export function countBy(plugins: PluginStatus[], status: PluginRuntimeStatus): number {
  return plugins.filter((plugin) => plugin.status === status).length;
}

export function statusStyle(status: PluginRuntimeStatus) {
  return STATUS_STYLE[status] || STATUS_STYLE.inactive;
}

export function sortPlugins(plugins: PluginStatus[]): PluginStatus[] {
  const order: Record<PluginRuntimeStatus, number> = { loaded: 0, inactive: 1, staged: 2, quarantined: 3 };
  return [...plugins].sort((left, right) => order[left.status] - order[right.status] || left.id.localeCompare(right.id));
}
