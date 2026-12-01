export function getFileIcon(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  const iconMap: Record<string, { color: string }> = {
    ts: { color: '#3b82f6' },
    tsx: { color: '#06b6d4' },
    js: { color: '#eab308' },
    jsx: { color: '#f97316' },
    json: { color: '#a3e635' },
    md: { color: '#a78bfa' },
    css: { color: '#ec4899' },
    html: { color: '#f87171' },
    yml: { color: '#fb923c' },
    yaml: { color: '#fb923c' },
    sh: { color: '#34d399' },
    py: { color: '#60a5fa' },
    env: { color: '#facc15' },
    gitignore: { color: '#f97316' }
  };
  return iconMap[ext] ?? { color: 'var(--text-muted)' };
}

export function getRelativePath(rootPath: string, itemPath: string): string {
  const normRoot = rootPath.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
  const normItem = itemPath.replace(/\\/g, '/');

  if (normItem.toLowerCase().startsWith(normRoot)) {
    return normItem.slice(normRoot.length).replace(/^\//, '');
  }
  return normItem;
}

export const statusConfig: Record<string, { label: string; color: string; bg: string; border: string }> = {
  modified: {
    label: 'M',
    color: '#fbbf24',
    bg: 'rgba(251, 191, 36, 0.1)',
    border: '1px solid rgba(251, 191, 36, 0.2)'
  },
  added: {
    label: 'A',
    color: '#4ade80',
    bg: 'rgba(74, 222, 128, 0.1)',
    border: '1px solid rgba(74, 222, 128, 0.2)'
  },
  untracked: {
    label: 'U',
    color: '#4ade80',
    bg: 'rgba(74, 222, 128, 0.1)',
    border: '1px solid rgba(74, 222, 128, 0.2)'
  },
  deleted: {
    label: 'D',
    color: '#f87171',
    bg: 'rgba(248, 113, 113, 0.1)',
    border: '1px solid rgba(248, 113, 113, 0.2)'
  },
  renamed: {
    label: 'R',
    color: '#a78bfa',
    bg: 'rgba(167, 139, 250, 0.1)',
    border: '1px solid rgba(167, 139, 250, 0.2)'
  }
};
