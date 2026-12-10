import { useState } from 'react';
import { Terminal } from 'lucide-react';
import { SubAgentItem } from './SubAgentTerminalModal';
import type { AssistantDraftTask, AssistantTaskStats } from './AssistantTaskDraftApi';

export interface ChecklistTaskItem {
  id?: string;
  text: string;
  status: 'completed' | 'in_progress' | 'pending' | 'x' | '/' | ' ' | string;
  depth?: number;
}

export interface ProcessItem {
  id?: string;
  pid: number;
  name: string;
  status: 'running' | 'idle' | 'stopped' | string;
  commandLine?: string;
  hasExited?: boolean;
  logs?: string[];
}

interface ActiveTasksBarProps {
  subagents: SubAgentItem[];
  procs: ProcessItem[];
  checklistTasks: ChecklistTaskItem[];
  backgroundTasks?: AssistantDraftTask[];
  backgroundStats?: AssistantTaskStats | null;
  onSelectBackgroundTask?: (task: AssistantDraftTask) => void;
  onSelectSubAgent: (subagent: SubAgentItem) => void;
  onSelectProc?: (proc: ProcessItem) => void;
}

type TimelineItem =
  | { key: string; kind: 'subagent'; data: SubAgentItem }
  | { key: string; kind: 'task'; data: ChecklistTaskItem; isInProgress: boolean }
  | { key: string; kind: 'proc'; data: ProcessItem }
  | { key: string; kind: 'background'; data: AssistantDraftTask };

export function ActiveTasksBar({
  subagents = [],
  procs = [],
  checklistTasks = [],
  backgroundTasks = [],
  backgroundStats = null,
  onSelectBackgroundTask,
  onSelectSubAgent,
  onSelectProc,
}: ActiveTasksBarProps) {
  const [isExpanded, setIsExpanded] = useState(true);

  const activeSubagents = subagents.filter(sa => {
    const s = (sa.status || '').toUpperCase();
    return s === 'RUNNING' || s === 'ACTIVE';
  });

  const activeChecklistTasks = checklistTasks.filter(t => {
    const s = (t.status || '').trim().toLowerCase();
    return s !== 'x' && s !== 'completed';
  });

  const activeProcs = procs.filter(p => {
    const s = (p.status || '').toLowerCase();
    return !p.hasExited && s !== 'stopped' && s !== 'idle';
  });

  const items: TimelineItem[] = [];

  activeSubagents.forEach(sa => {
    items.push({ key: `sub-${sa.id}`, kind: 'subagent', data: sa });
  });

  activeChecklistTasks.forEach((t, idx) => {
    const isInProgress = t.status === '/' || (t.status || '').toLowerCase() === 'in_progress';
    items.push({ key: `task-${t.id || idx}`, kind: 'task', data: t, isInProgress });
  });

  const terminalBackgroundStatuses = new Set(['completed', 'failed', 'cancelled']);
  const activeBackgroundTasks = backgroundTasks.filter(t =>
    !terminalBackgroundStatuses.has((t.status || '').toLowerCase()));

  activeBackgroundTasks.forEach(t => {
    items.push({ key: `bg-${t.taskId}`, kind: 'background', data: t });
  });

  activeProcs.forEach(p => {
    items.push({ key: `proc-${p.pid}`, kind: 'proc', data: p });
  });

  if (items.length === 0) return null;

  return (
    <div className="mb-1.5 font-mono text-[11px] leading-relaxed max-h-48 overflow-y-auto scrollbar-none [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden pl-1 relative">
      <div className="relative ml-2.5 pl-4 space-y-1 pt-0.5 pb-1">
        {/* Continuous Vector Timeline Line */}
        <div className="absolute left-[7px] top-[10px] bottom-[-6px] w-[1.5px] bg-[var(--color-primary)]/50 rounded-full" />

        {/* Timeline Root Header / Toggle */}
        <div
          onClick={() => setIsExpanded(!isExpanded)}
          className="relative flex items-center justify-between group cursor-pointer py-0.5 text-[var(--text-muted)] hover:text-[var(--text-main)] transition pl-1"
        >
          {/* Top Node Indicator */}
          <div className="absolute -left-[13px] top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-[var(--color-primary)] " />

          <div className="flex items-center gap-1.5 font-bold uppercase text-[10px] tracking-wide text-[var(--text-main)]">
            <span className="text-[var(--color-primary)] font-mono">TASKS</span>
            <span className="text-[var(--text-muted)] font-mono font-normal">({items.length})</span>
            {backgroundStats && (
              <span className="text-[var(--text-muted)] font-mono font-normal">
                · {backgroundStats.total} total
              </span>
            )}
            <span className="text-[var(--text-muted)] font-normal group-hover:text-[var(--color-primary)] text-[9px] bg-[var(--bg-card)] border border-[var(--border-color)] px-1.5 py-0.2 rounded transition">
              {isExpanded ? '[-] collapse' : '[+] expand'}
            </span>
          </div>
        </div>

        {/* Expanded Tree Items */}
        {isExpanded &&
          items.map(item => (
            <div key={item.key} className="relative flex items-center justify-between group py-0.5 pl-1">
              {/* Horizontal Branch Connector */}
              <div className="absolute -left-[9px] top-1/2 -translate-y-1/2 w-2.5 h-[1.5px] bg-[var(--color-primary)]/50" />

              {item.kind === 'subagent' && (
                <div
                  onClick={() => onSelectSubAgent(item.data)}
                  className="flex items-center justify-between w-full hover:text-[var(--color-primary)] cursor-pointer transition"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-emerald-400 font-bold shrink-0">[SUBAGENT]:</span>
                    <span className="text-[var(--text-main)] font-semibold truncate">
                      {item.data.role || item.data.typeName || `SubAgent-${item.data.id.slice(0, 6)}`}
                    </span>
                    {item.data.prompt && (
                      <span className="text-[var(--text-muted)] text-[10px] truncate max-w-xs font-sans">
                        — {item.data.prompt}
                      </span>
                    )}
                  </div>
                  <span className="flex items-center gap-1 text-[10px] text-[var(--color-primary)] group-hover:text-[var(--color-primary-hover)] bg-[var(--color-primary-glow)] px-1.5 py-0.2 rounded border border-[var(--color-primary)]/40 shrink-0 ml-2 transition">
                    <Terminal className="w-2.5 h-2.5" />
                    Terminal
                  </span>
                </div>
              )}

              {item.kind === 'task' && (
                <div className="flex items-center gap-1.5 min-w-0 pr-2">
                  {item.isInProgress ? (
                    <span className="text-amber-400 font-bold shrink-0">[RUNNING]:</span>
                  ) : (
                    <span className="text-[var(--text-muted)] font-bold shrink-0">[QUEUED]:</span>
                  )}
                  <span className={item.isInProgress ? 'text-[var(--text-main)] font-medium truncate' : 'text-[var(--text-muted)] truncate'}>
                    {item.data.text}
                  </span>
                </div>
              )}

              {item.kind === 'background' && (
                <div
                  onClick={() => onSelectBackgroundTask?.(item.data)}
                  className="flex items-center justify-between w-full hover:text-[var(--color-primary)] cursor-pointer transition"
                >
                  <div className="flex items-center gap-1.5 min-w-0 pr-2">
                    <span className="text-[var(--color-primary)] font-bold shrink-0">[BG]:</span>
                    <span className="text-[var(--text-main)] font-medium truncate">
                      {item.data.title}
                    </span>
                    <span className="text-[var(--text-muted)] text-[10px] shrink-0">
                      {item.data.status}
                    </span>
                    {(item.data.priority === 'urgent' || item.data.priority === 'high') && (
                      <span className="text-[10px] text-amber-300 bg-amber-950/40 px-1.5 py-0.2 rounded border border-amber-500/40 shrink-0">
                        {item.data.priority}
                      </span>
                    )}
                    {item.data.tags?.slice(0, 3).map(tag => (
                      <span key={tag} className="text-[10px] text-[var(--text-muted)] bg-[var(--bg-card)] border border-[var(--border-color)] px-1.5 py-0.2 rounded shrink-0">
                        #{tag}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {item.kind === 'proc' && (
                <div
                  onClick={() => {
                    if (onSelectProc) {
                      onSelectProc(item.data);
                    } else {
                      onSelectSubAgent({
                        id: item.data.id || `proc-${item.data.pid}`,
                        typeName: 'Process',
                        role: `Process #${item.data.pid} — ${item.data.name || item.data.commandLine || 'Command'}`,
                        status: item.data.hasExited ? 'COMPLETED' : (item.data.status === 'running' ? 'RUNNING' : item.data.status),
                        prompt: item.data.commandLine || item.data.name,
                        logs: item.data.logs || [],
                      });
                    }
                  }}
                  className="flex items-center justify-between w-full hover:text-sky-300 cursor-pointer transition"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-sky-400 font-bold shrink-0">[PROC:{item.data.pid}]:</span>
                    <span className="text-[var(--text-main)] font-semibold truncate">
                      {item.data.name || item.data.commandLine || `Process #${item.data.pid}`}
                    </span>
                  </div>
                  <span className="flex items-center gap-1 text-[10px] text-sky-400 group-hover:text-sky-300 bg-sky-950/40 px-1.5 py-0.2 rounded border border-sky-500/40 shrink-0 ml-2 transition">
                    <Terminal className="w-2.5 h-2.5" />
                    Terminal
                  </span>
                </div>
              )}
            </div>
          ))}
      </div>
    </div>
  );
}
