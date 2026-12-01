import React, { useCallback, useEffect, useState } from 'react';
import { Plug, RefreshCw, ShieldAlert } from 'lucide-react';

interface PluginIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
}

interface PluginPermissions {
  fsRead: string[];
  fsWrite: string[];
  net: boolean;
  exec: string[];
  env: string[];
}

interface PluginStatus {
  id: string;
  dirName: string;
  trust: string;
  status: 'loaded' | 'inactive' | 'quarantined';
  legacy: boolean;
  issues: PluginIssue[];
  toolNames: string[];
  commandNames: string[];
  eventNames: string[];
  promptIds: string[];
  permissions: PluginPermissions;
}

interface SuperAgentPluginManagerProps {
  getAuthHeader: () => Record<string, string>;
}

const STATUS_STYLE: Record<PluginStatus['status'], { dot: string; label: string }> = {
  loaded: { dot: 'bg-emerald-500', label: 'text-emerald-500' },
  inactive: { dot: 'bg-amber-500', label: 'text-amber-500' },
  quarantined: { dot: 'bg-rose-500', label: 'text-rose-500' },
};

function countBy(plugins: PluginStatus[], status: PluginStatus['status']): number {
  return plugins.filter((plugin) => plugin.status === status).length;
}

export const SuperAgentPluginManager: React.FC<SuperAgentPluginManagerProps> = ({ getAuthHeader }) => {
  const [plugins, setPlugins] = useState<PluginStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/superagent/plugins', { headers: getAuthHeader() });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      setPlugins(Array.isArray(data?.plugins) ? (data.plugins as PluginStatus[]) : []);
    } catch (loadError: any) {
      setPlugins([]);
      setError(loadError?.message || String(loadError));
    } finally {
      setLoading(false);
    }
  }, [getAuthHeader]);

  useEffect(() => {
    void load();
  }, [load]);

  const loaded = countBy(plugins, 'loaded');
  const quarantined = countBy(plugins, 'quarantined');

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Plug className="w-4 h-4 text-[var(--color-primary)]" />
          <h3 className="font-semibold text-[var(--text-main)]">Plugins</h3>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded-md border border-[var(--border-color)] text-[var(--text-muted)]">
            {loaded} loaded · {quarantined} quarantined
          </span>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          aria-label="Refresh plugins"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] text-[11px] text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--surface-overlay-hover)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]/60"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      <p className="text-[11px] text-[var(--text-muted)]">
        Read-only view of the plugin host. Enable, disable and migrate from the SuperAgent
        console with <span className="font-mono text-[var(--text-main)]">/plugin</span>. A
        quarantined plugin never loads until its manifest is fixed.
      </p>

      {loading && (
        <div role="status" aria-live="polite" className="text-[11px] text-[var(--text-muted)]">
          Loading plugins…
        </div>
      )}

      {!loading && error && (
        <div role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-500">
          Could not load plugins: {error}
          <button
            type="button"
            onClick={() => void load()}
            className="ml-2 underline underline-offset-2 hover:text-[var(--text-main)]"
          >
            retry
          </button>
        </div>
      )}

      {!loading && !error && plugins.length === 0 && (
        <div className="rounded-lg border border-dashed border-[var(--border-color)] px-3 py-6 text-center text-[11px] text-[var(--text-muted)]">
          No plugins discovered. Create one with{' '}
          <span className="font-mono text-[var(--text-main)]">/plugin init &lt;name&gt;</span>.
        </div>
      )}

      {!loading && !error && plugins.length > 0 && (
        <ul className="space-y-2" aria-label="Discovered plugins">
          {plugins.map((plugin) => {
            const style = STATUS_STYLE[plugin.status] || STATUS_STYLE.inactive;
            const errors = plugin.issues.filter((issue) => issue.severity === 'error');
            return (
              <li
                key={plugin.id}
                className={`rounded-lg border bg-[var(--bg-sidebar)] px-3 py-2 ${
                  plugin.status === 'quarantined' ? 'border-rose-500/40' : 'border-[var(--border-color)]'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`} aria-hidden="true" />
                    <span className="font-mono text-[11px] text-[var(--text-main)] truncate">{plugin.id}</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[var(--border-color)] text-[var(--text-muted)]">
                      {plugin.trust}
                    </span>
                    {plugin.legacy && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[var(--border-color)] text-[var(--text-muted)]">
                        legacy
                      </span>
                    )}
                    <span className={`text-[10px] font-mono ${style.label}`}>{plugin.status}</span>
                  </div>
                  <span className="text-[10px] font-mono text-[var(--text-muted)] tabular-nums shrink-0">
                    T{plugin.toolNames.length} C{plugin.commandNames.length} E{plugin.eventNames.length} P
                    {plugin.promptIds.length}
                  </span>
                </div>

                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-mono text-[var(--text-muted)]">
                  <span>net {plugin.permissions.net ? 'on' : 'off'}</span>
                  {plugin.permissions.exec.length > 0 && <span>exec {plugin.permissions.exec.join(',')}</span>}
                  {plugin.permissions.fsWrite.length > 0 && <span>write {plugin.permissions.fsWrite.join(',')}</span>}
                  {plugin.permissions.env.length > 0 && <span>env {plugin.permissions.env.join(',')}</span>}
                </div>

                {errors.length > 0 && (
                  <div className="mt-1.5 space-y-1">
                    {errors.map((issue) => (
                      <div key={`${plugin.id}-${issue.code}`} className="flex items-start gap-1.5 text-[10px] text-rose-500">
                        <ShieldAlert className="w-3 h-3 mt-0.5 shrink-0" aria-hidden="true" />
                        <span>
                          <span className="font-mono">{issue.code}</span>: {issue.message}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
