import React, { useCallback, useEffect, useState } from 'react';
import { Plug, RefreshCw } from 'lucide-react';
import type { PluginSnapshot } from './pluginTypes';
import { countBy, sortPlugins } from './pluginTypes';
import { fetchPlugins, type AuthHeaders } from './pluginApi';
import { SuperAgentPluginRow } from './SuperAgentPluginRow';

interface SuperAgentPluginManagerProps {
  getAuthHeader: AuthHeaders;
  workspace?: string;
}

const EMPTY_SNAPSHOT: PluginSnapshot = { plugins: [], staged: [], diagnostics: [] };

export const SuperAgentPluginManager: React.FC<SuperAgentPluginManagerProps> = ({ getAuthHeader, workspace }) => {
  const [snapshot, setSnapshot] = useState<PluginSnapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchPlugins(getAuthHeader, workspace);
      setSnapshot(next);
      setUpdatedAt(new Date());
    } catch (loadError: any) {
      setSnapshot(EMPTY_SNAPSHOT);
      setError(loadError?.message || String(loadError));
    } finally {
      setLoading(false);
    }
  }, [getAuthHeader, workspace]);

  useEffect(() => {
    void load();
  }, [load]);

  const all = sortPlugins([...snapshot.plugins, ...snapshot.staged]);
  const loaded = countBy(all, 'loaded');
  const inactive = countBy(all, 'inactive');
  const staged = countBy(all, 'staged');
  const quarantined = countBy(all, 'quarantined');

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Plug className="w-4 h-4 text-[var(--color-primary)] shrink-0" />
          <h3 className="font-semibold text-[var(--text-main)]">Plugins</h3>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded-md border border-[var(--border-color)] text-[var(--text-muted)] tabular-nums">
            {loaded} loaded · {inactive} inactive · {staged} staged · {quarantined} quarantined
          </span>
        </div>
        <div className="flex items-center gap-2">
          {updatedAt && (
            <span className="text-[10px] font-mono text-[var(--text-muted)] tabular-nums" aria-live="polite">
              {updatedAt.toLocaleTimeString()}
            </span>
          )}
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
      </div>

      <p className="text-[11px] text-[var(--text-muted)]">
        Manage tools, commands, event hooks and prompt slots contributed by plugins. Enabling
        writes the per-project active list; promoting moves a reviewed folder out of{' '}
        <span className="font-mono text-[var(--text-main)]">plugins/.staging/</span>. A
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

      {!loading && !error && all.length === 0 && (
        <div className="rounded-lg border border-dashed border-[var(--border-color)] px-3 py-6 text-center text-[11px] text-[var(--text-muted)]">
          No plugins discovered. Create one with{' '}
          <span className="font-mono text-[var(--text-main)]">/plugin init &lt;name&gt;</span>.
        </div>
      )}

      {!loading && !error && all.length > 0 && (
        <ul className="space-y-2" aria-label="Discovered plugins">
          {all.map((plugin) => (
            <SuperAgentPluginRow
              key={`${plugin.status}-${plugin.id}`}
              plugin={plugin}
              workspace={workspace}
              getAuthHeader={getAuthHeader}
              onChanged={() => void load()}
            />
          ))}
        </ul>
      )}

      {!loading && !error && snapshot.diagnostics.length > 0 && (
        <div className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-sidebar)] px-3 py-2">
          <div className="text-[10px] font-semibold text-[var(--text-main)] mb-1">Diagnostics</div>
          <ul className="space-y-0.5 text-[10px] font-mono text-[var(--text-muted)]">
            {snapshot.diagnostics.map((diagnostic, index) => (
              <li key={`${diagnostic.code}-${index}`} className={diagnostic.level === 'error' ? 'text-rose-500' : 'text-amber-500'}>
                [{diagnostic.level}] {diagnostic.code}: {diagnostic.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
