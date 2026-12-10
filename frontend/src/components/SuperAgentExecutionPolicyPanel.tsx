import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, ShieldAlert, ShieldOff, RefreshCw, Loader2 } from 'lucide-react';

type YoloMode = 'off' | 'scoped' | 'full';

interface SuperAgentExecutionPolicyPanelProps {
  getAuthHeader: () => Record<string, string>;
}

interface ModeOption {
  id: YoloMode;
  label: string;
  summary: string;
  detail: string;
  icon: React.ComponentType<{ className?: string }>;
  tone: string;
}

/**
 * YOLO is exclusively a Chat Agent / CLI execution policy. This panel mirrors
 * Core's persisted operator mode and never grants MCP filesystem access, never
 * elevates a connected MCP identity, and never bypasses Core's own path and
 * blocklist checks. Core stays the single source of truth: the panel shows what
 * Core reports and fails closed to `off` when Core is unreachable.
 */
const MODES: ModeOption[] = [
  {
    id: 'off',
    label: 'Off',
    summary: 'Every write and command asks for approval',
    detail: 'Default. Each file write, shell command and destructive tool call is confirmed before it runs.',
    icon: ShieldCheck,
    tone: 'emerald',
  },
  {
    id: 'scoped',
    label: 'Scoped',
    summary: 'Auto-approve inside trusted directories only',
    detail: 'Writes and commands inside the trusted directories listed under Execution & Workspace run without a prompt. Anything outside them still asks.',
    icon: ShieldAlert,
    tone: 'amber',
  },
  {
    id: 'full',
    label: 'Full',
    summary: 'Auto-approve every tool call',
    detail: 'No approval prompts at all. Core still enforces its hard safety blocklist, but nothing else stands between the agent and your machine.',
    icon: ShieldOff,
    tone: 'rose',
  },
];

const TONE_CLASSES: Record<string, { ring: string; text: string; chip: string }> = {
  emerald: {
    ring: 'border-emerald-500/40 bg-emerald-500/10',
    text: 'text-emerald-400',
    chip: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
  },
  amber: {
    ring: 'border-amber-500/40 bg-amber-500/10',
    text: 'text-amber-400',
    chip: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
  },
  rose: {
    ring: 'border-rose-500/40 bg-rose-500/10',
    text: 'text-rose-400',
    chip: 'bg-rose-500/10 text-rose-400 border-rose-500/30',
  },
};

export const SuperAgentExecutionPolicyPanel: React.FC<SuperAgentExecutionPolicyPanelProps> = ({ getAuthHeader }) => {
  const [mode, setMode] = useState<YoloMode>('off');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<YoloMode | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/superagent/desktop/yolo', {
        headers: getAuthHeader(),
        cache: 'no-store',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'Execution policy is unavailable');
      setMode(data.mode === 'scoped' || data.mode === 'full' ? data.mode : 'off');
    } catch (err) {
      // Fail closed: an unreadable policy must never render as permissive.
      setMode('off');
      setError(err instanceof Error ? err.message : 'Execution policy is unavailable');
    } finally {
      setLoading(false);
    }
  }, [getAuthHeader]);

  useEffect(() => { void load(); }, [load]);

  const apply = async (next: YoloMode) => {
    if (next === mode || saving) return;
    setSaving(next);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/superagent/desktop/yolo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify({ mode: next }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'Execution policy could not be updated');
      const effective: YoloMode = data.mode === 'scoped' || data.mode === 'full' ? data.mode : 'off';
      setMode(effective);
      setNotice(
        effective === next
          ? `Execution policy set to ${effective}.`
          : `Core reported ${effective} instead of ${next}; the panel mirrors Core.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Execution policy could not be updated');
      // Re-read so the panel never drifts from Core after a failed write.
      void load();
    } finally {
      setSaving(null);
    }
  };

  const active = MODES.find(option => option.id === mode) ?? MODES[0];
  const activeTone = TONE_CLASSES[active.tone];

  return (
    <div className="space-y-4">
      <div className="bg-[var(--bg-sidebar)] border border-[var(--border-color)] rounded-xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 font-semibold text-[var(--text-main)] text-xs">
              <ShieldCheck className="w-4 h-4 text-[var(--color-primary)]" />
              <span>Chat Agent Execution Policy</span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
              Controls whether the Chat Agent asks before it writes files or runs commands.
              This is a Chat Agent and CLI policy only — it never grants MCP servers filesystem
              access, never elevates a connected MCP identity, and never bypasses Core's hard
              safety blocklist.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            title="Re-read the policy from Core"
            className="shrink-0 p-1.5 rounded-lg border border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--surface-overlay-hover)] transition disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 ${activeTone.ring}`}>
          <active.icon className={`w-3.5 h-3.5 ${activeTone.text}`} />
          <span className="text-[11px] text-[var(--text-main)]">
            Current policy: <span className={`font-semibold ${activeTone.text}`}>{active.label}</span>
          </span>
          {loading && <Loader2 className="w-3 h-3 animate-spin text-[var(--text-muted)]" />}
        </div>

        {error && (
          <p className="text-[11px] text-rose-400" role="alert">{error}</p>
        )}
        {notice && !error && (
          <p className="text-[11px] text-[var(--text-muted)]" role="status">{notice}</p>
        )}
      </div>

      <div className="space-y-2">
        {MODES.map(option => {
          const tone = TONE_CLASSES[option.tone];
          const Icon = option.icon;
          const isActive = option.id === mode;
          const isSaving = saving === option.id;
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => void apply(option.id)}
              disabled={loading || saving !== null}
              aria-pressed={isActive}
              className={`w-full text-left rounded-xl border px-3 py-2.5 transition flex items-start gap-3 disabled:opacity-60 ${
                isActive
                  ? `${tone.ring} shadow-none`
                  : 'border-[var(--border-color)] bg-[var(--bg-sidebar)] hover:bg-[var(--surface-overlay-hover)]'
              }`}
            >
              <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${isActive ? tone.text : 'text-[var(--text-muted)]'}`} />
              <div className="flex-1 min-w-0 space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className={`text-xs font-semibold ${isActive ? tone.text : 'text-[var(--text-main)]'}`}>
                    {option.label}
                  </span>
                  {isActive && (
                    <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded-full border ${tone.chip}`}>
                      active
                    </span>
                  )}
                  {isSaving && <Loader2 className="w-3 h-3 animate-spin text-[var(--text-muted)]" />}
                </div>
                <p className="text-[11px] text-[var(--text-main)]">{option.summary}</p>
                <p className="text-[10px] text-[var(--text-muted)] leading-relaxed">{option.detail}</p>
              </div>
            </button>
          );
        })}
      </div>

      <div className="bg-[var(--bg-sidebar)] border border-[var(--border-color)] rounded-xl p-3">
        <p className="text-[10px] text-[var(--text-muted)] leading-relaxed">
          The policy is stored by SuperAgent Core and applies to the active runtime target.
          Switching runtime targets does not transfer it. Revocation is immediate: setting
          the policy back to Off stops auto-approval for the next tool call.
        </p>
      </div>
    </div>
  );
};
