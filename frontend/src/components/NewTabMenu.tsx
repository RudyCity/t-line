import React, { useState, useRef, useEffect } from 'react';
import { Plus, Globe, Clapperboard, MessageSquareText, LayoutGrid, Terminal as TerminalIcon, ChevronDown, Check, Wrench } from 'lucide-react';
import {
  SHELL_OPTIONS,
  ShellMeta,
  getShellMeta,
  buildCustomShell,
  customShellPath,
  isCustomShell
} from '../utils/shellUtils';

export interface NewTabMenuProps {
  defaultShell?: string;
  setDefaultShell?: (val: string) => void;
  cwd?: string;
  /** Map of shell availability (e.g. { wsl: false }). Overrides defaults. */
  shellAvailability?: Record<string, boolean>;
  /** Recently used shell values, most recent first. */
  recentShells?: string[];
  /** Close sibling header dropdowns (Quick Launch, tabs list) when this menu opens. */
  onOpen?: () => void;
  /** Which edge of the trigger the menu anchors to; a leading "+" needs "left". */
  menuAlign?: 'left' | 'right';
  onOpenTerminal: (name: string, cwd: string, shellType?: string, initialCommand?: string) => void;
  onOpenBrowser: () => void;
  onOpenStudio: () => void;
  studioDisabled?: boolean;
  studioLabel?: string;
  onOpenAgent: () => void;
  onOpenGrid: () => void;
}

const RECENT_KEY = 'tline-recent-shells';

function loadRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function pushRecent(value: string): string[] {
  const cur = loadRecent().filter((v) => v !== value);
  const next = [value, ...cur].slice(0, 6);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

const rowStyle: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: '8px', width: '100%',
  padding: '6px 8px', borderRadius: '6px', textAlign: 'left',
  background: 'transparent', border: 'none', color: 'var(--text-main)',
  cursor: 'pointer', fontSize: '12px', fontWeight: 500,
};

function hoverIn(e: React.MouseEvent<HTMLButtonElement>) {
  e.currentTarget.style.background = 'var(--bg-hover, rgba(127,127,127,0.12))';
}
function hoverOut(e: React.MouseEvent<HTMLButtonElement>) {
  e.currentTarget.style.background = 'transparent';
}

interface MenuRowProps {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  accent?: boolean;
  trailing?: React.ReactNode;
  expanded?: boolean;
}

function MenuRow({ icon, label, onClick, disabled, accent, trailing, expanded }: MenuRowProps) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      aria-expanded={expanded}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      onMouseEnter={hoverIn}
      onMouseLeave={hoverOut}
      style={{
        ...rowStyle,
        color: accent ? 'var(--color-primary)' : 'var(--text-main)',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {icon}
      <span>{label}</span>
      {trailing}
    </button>
  );
}

interface ShellMenuItemProps {
  label: string;
  color: string;
  shortcut?: string;
  disabled?: boolean;
  selected?: boolean;
  onClick: () => void;
}

function ShellMenuItem({ label, color, shortcut, disabled, selected, onClick }: ShellMenuItemProps) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      onMouseEnter={hoverIn}
      onMouseLeave={hoverOut}
      style={{
        ...rowStyle,
        fontWeight: 400,
        color: disabled ? 'var(--text-muted)' : 'var(--text-main)',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <span style={{ width: 8, height: 8, borderRadius: 2, background: color, flexShrink: 0 }} />
      <span style={{ flex: 1 }}>{label}</span>
      {shortcut && <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{shortcut}</span>}
      {selected && <Check size={12} />}
    </button>
  );
}

/** Single '+' in the tab bar: opens a menu to create a Browser, Studio,
 * Terminal (with shell picker), SuperAgent Chat, or Terminal Grid tab. */
export const NewTabMenu: React.FC<NewTabMenuProps> = ({
  defaultShell = 'powershell',
  setDefaultShell,
  cwd = '',
  shellAvailability,
  recentShells,
  onOpen,
  menuAlign = 'right',
  onOpenTerminal,
  onOpenBrowser,
  onOpenStudio,
  studioDisabled,
  studioLabel = 'Studio',
  onOpenAgent,
  onOpenGrid,
}) => {
  const [open, setOpen] = useState(false);
  const [showShells, setShowShells] = useState(false);
  const [showCustom, setShowCustom] = useState(false);
  const [customPath, setCustomPath] = useState('');
  const [command, setCommand] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  const closeAll = () => {
    setOpen(false);
    setShowShells(false);
    setShowCustom(false);
  };

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeAll();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAll();
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const isAvailable = (opt: ShellMeta): boolean => {
    if (shellAvailability && opt.value in shellAvailability) return !!shellAvailability[opt.value];
    return opt.available !== false;
  };

  const doOpen = (shell: string) => {
    pushRecent(shell);
    onOpenTerminal('Shell', cwd, shell, command || undefined);
    if (setDefaultShell) setDefaultShell(shell);
    setCommand('');
    closeAll();
  };

  const handleCustom = () => {
    const p = customPath.trim();
    if (!p) return;
    doOpen(buildCustomShell(p));
    setCustomPath('');
  };

  // Recent shells to surface on top (deduped against canonical options).
  const recents = (recentShells || loadRecent())
    .filter((v) => v && !SHELL_OPTIONS.some((o) => o.value === v))
    .filter((v, i, a) => a.indexOf(v) === i)
    .slice(0, 4);

  const sectionLabel: React.CSSProperties = {
    padding: '2px 8px', fontSize: '10px', textTransform: 'uppercase',
    letterSpacing: '0.05em', color: 'var(--text-muted)', opacity: 0.7, fontWeight: 600,
  };

  return (
    <div ref={ref} className="relative inline-flex shrink-0" style={{ marginLeft: '6px' }}>
      <button
        type="button"
        className="action-btn shrink-0"
        onClick={(e) => { e.stopPropagation(); setOpen((v) => { if (!v) onOpen?.(); return !v; }); if (open) { setShowShells(false); setShowCustom(false); } }}
        title="New tab"
        aria-label="New tab"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Plus size={14} />
      </button>

      {open && (
        <div
          className="glass-panel"
          role="menu"
          aria-label="New tab"
          style={{
            position: 'absolute', top: 'calc(100% + 4px)', zIndex: 1000,
            ...(menuAlign === 'left' ? { left: 0 } : { right: 0 }),
            minWidth: '220px', padding: '4px', borderRadius: '8px',
            boxShadow: '0 8px 24px rgba(0,0,0,0.25)'
          }}
        >
          <MenuRow
            icon={<Globe size={14} />}
            label="Browser"
            onClick={() => { closeAll(); onOpenBrowser(); }}
          />
          <MenuRow
            icon={<Clapperboard size={14} />}
            label={studioLabel}
            disabled={studioDisabled}
            onClick={() => { closeAll(); onOpenStudio(); }}
          />
          <MenuRow
            icon={<TerminalIcon size={14} />}
            label="Terminal"
            expanded={showShells}
            trailing={<ChevronDown size={12} style={{ marginLeft: 'auto', transform: showShells ? 'rotate(180deg)' : undefined }} />}
            onClick={() => { setShowShells((v) => !v); setShowCustom(false); }}
          />
          {showShells && (
            <div style={{ padding: '2px 0 4px' }}>
              <input
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="Initial command (optional)"
                className="custom-shell-input"
                style={{
                  width: 'calc(100% - 8px)', margin: '2px 4px 4px', padding: '4px 6px',
                  fontSize: '11px', background: 'var(--bg-card)', color: 'var(--text-main)',
                  border: '1px solid var(--border-color)', borderRadius: '6px', outline: 'none'
                }}
              />
              {recents.length > 0 && (
                <>
                  <div style={sectionLabel}>Recent</div>
                  {recents.map((rec) => {
                    const meta = getShellMeta(rec);
                    return (
                      <ShellMenuItem key={`rec-${rec}`} label={isCustomShell(rec) ? `Custom: ${customShellPath(rec)}` : meta.label} color={meta.color} onClick={() => doOpen(rec)} />
                    );
                  })}
                </>
              )}
              {SHELL_OPTIONS.map((opt) => {
                const avail = isAvailable(opt);
                return (
                  <ShellMenuItem
                    key={opt.value}
                    label={opt.label}
                    color={opt.color}
                    shortcut={opt.shortcut}
                    disabled={!avail}
                    selected={opt.value === defaultShell}
                    onClick={() => avail && doOpen(opt.value)}
                  />
                );
              })}
              {showCustom ? (
                <div style={{ display: 'flex', gap: '4px', padding: '4px' }}>
                  <input
                    value={customPath}
                    onChange={(e) => setCustomPath(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleCustom(); }}
                    placeholder={'C:\\path\\to\\shell.exe'}
                    autoFocus
                    className="custom-shell-input"
                    style={{
                      flex: 1, minWidth: 0, padding: '4px 6px', fontSize: '11px',
                      background: 'var(--bg-card)', color: 'var(--text-main)',
                      border: '1px solid var(--border-color)', borderRadius: '6px', outline: 'none'
                    }}
                  />
                  <button type="button" className="action-btn" onClick={handleCustom} disabled={!customPath.trim()} style={{ fontSize: '11px' }}>
                    Open
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); setShowCustom(true); }}
                  onMouseEnter={hoverIn}
                  onMouseLeave={hoverOut}
                  style={{ ...rowStyle, fontWeight: 400 }}
                >
                  <Wrench size={12} />
                  <span>Custom shell…</span>
                </button>
              )}
            </div>
          )}
          <MenuRow
            icon={<MessageSquareText size={14} />}
            label="SuperAgent Chat"
            accent
            onClick={() => { closeAll(); onOpenAgent(); }}
          />
          <MenuRow
            icon={<LayoutGrid size={14} />}
            label="Terminal Grid"
            onClick={() => { closeAll(); onOpenGrid(); }}
          />
        </div>
      )}
    </div>
  );
};
