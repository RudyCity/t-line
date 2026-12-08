import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Bot, Loader2, Octagon, ShieldQuestion, Wrench, X } from 'lucide-react';
import { useStudioAgentChat, type StudioAgentProjectContext } from './useStudioAgentChat';

interface Props {
  workspacePath: string;
  project?: StudioAgentProjectContext;
}

const SUGGESTIONS = [
  'Describe the current timeline and what still needs work',
  'Split the selected clip and tighten the intro to 3 seconds',
  'Export a 1080p MP4 and report the job status',
];

function connectionLabel(connection: ReturnType<typeof useStudioAgentChat>['connection']): { text: string; className: string } {
  if (connection === 'ready') return { text: 'ready', className: 'bg-emerald-950/60 text-emerald-300 border-emerald-700/50' };
  if (connection === 'connecting') return { text: 'connecting', className: 'bg-amber-950/50 text-amber-300 border-amber-700/50' };
  if (connection === 'closed') return { text: 'offline', className: 'bg-red-950/50 text-red-300 border-red-800/50' };
  return { text: 'idle', className: 'bg-[#161822] text-zinc-400 border-[#2a2d3d]' };
}

export function StudioAgentPanel({ workspacePath, project }: Props) {
  const { messages, connection, running, error, permission, send, abort, respondPermission, clearError } =
    useStudioAgentChat(workspacePath, project);
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const status = connectionLabel(connection);

  useEffect(() => {
    const list = listRef.current;
    if (list && typeof list.scrollTo === 'function') list.scrollTo({ top: list.scrollHeight });
  }, [messages.length, running]);

  const submit = () => {
    const text = draft.trim();
    if (!text || running) return;
    send(text);
    setDraft('');
  };

  return (
    <section
      aria-label="Studio agent"
      className="flex h-full min-h-[320px] flex-col overflow-hidden rounded-lg border border-[#26293a] bg-[#0e1017]"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[#222533] bg-[#11131c] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Bot size={14} className="shrink-0 text-cyan-400" />
          <span className="truncate text-xs font-bold uppercase tracking-wider text-zinc-100 font-mono">Studio Agent</span>
          <span className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase ${status.className}`}>{status.text}</span>
        </div>
        {project?.id && (
          <span
            className="max-w-[150px] truncate rounded border border-[#2a2d3d] bg-[#161822] px-2 py-0.5 font-mono text-[9px] text-zinc-400"
            title={`${project.name || project.id} · revision ${project.revision ?? '?'}`}
          >
            {project.name || project.id} · r{project.revision ?? '?'}
          </span>
        )}
      </header>

      <div ref={listRef} aria-live="polite" className="min-h-0 flex-1 space-y-2 overflow-y-auto custom-scrollbar px-3 py-2">
        {messages.length === 0 && (
          <div className="space-y-2 py-2">
            <p className="text-[11px] leading-relaxed text-zinc-400">
              A dedicated Studio conversation. It runs on its own SuperAgent session and toolset, so it never blocks the
              main SuperAgent chat.
            </p>
            {SUGGESTIONS.map(suggestion => (
              <button
                key={suggestion}
                type="button"
                disabled={connection !== 'ready'}
                onClick={() => send(suggestion)}
                className="block w-full rounded-md border border-[#2a2d3d] bg-[#141620] px-2.5 py-1.5 text-left text-[11px] text-zinc-300 transition-colors hover:border-cyan-500/40 hover:text-white disabled:opacity-40"
              >
                {suggestion}
              </button>
            ))}
          </div>
        )}

        {messages.map(message => {
          if (message.role === 'tool') {
            return (
              <div key={message.id} className="flex items-center gap-1.5 font-mono text-[10px] text-zinc-400">
                <Wrench size={11} className={message.done ? 'text-emerald-400' : 'text-amber-400'} />
                <span className="truncate">{message.text}</span>
                <span className="text-zinc-600">{message.done ? 'done' : 'running'}</span>
              </div>
            );
          }
          if (message.role === 'system') {
            return (
              <p key={message.id} className="rounded-md border border-amber-800/50 bg-amber-950/30 px-2 py-1 text-[10px] text-amber-200">
                {message.text}
              </p>
            );
          }
          const isUser = message.role === 'user';
          return (
            <div key={message.id} className={isUser ? 'flex justify-end' : 'flex justify-start'}>
              <p
                className={`max-w-[92%] whitespace-pre-wrap break-words rounded-lg px-2.5 py-1.5 text-[11px] leading-relaxed ${
                  isUser
                    ? 'border border-cyan-700/50 bg-cyan-950/40 text-cyan-50'
                    : 'border border-[#26293a] bg-[#141620] text-zinc-100'
                }`}
              >
                {message.text}
              </p>
            </div>
          );
        })}

        {running && (
          <div className="flex items-center gap-1.5 text-[10px] text-zinc-400">
            <Loader2 size={11} className="animate-spin text-cyan-400" />
            <span>Working in the canonical Studio project…</span>
          </div>
        )}
      </div>

      {permission && (
        <div className="shrink-0 border-t border-amber-800/50 bg-amber-950/30 px-3 py-2">
          <p className="flex items-center gap-1.5 text-[10px] text-amber-200">
            <ShieldQuestion size={12} /> {permission.description}
          </p>
          <div className="mt-1.5 flex gap-1.5">
            <button
              type="button"
              onClick={() => respondPermission(true)}
              className="rounded border border-emerald-700/60 bg-emerald-950/50 px-2 py-0.5 text-[10px] text-emerald-200 hover:bg-emerald-900/60"
            >
              Approve
            </button>
            <button
              type="button"
              onClick={() => respondPermission(false)}
              className="rounded border border-red-800/60 bg-red-950/40 px-2 py-0.5 text-[10px] text-red-200 hover:bg-red-900/50"
            >
              Deny
            </button>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="shrink-0 border-t border-red-800/60 bg-red-950/40 px-3 py-1.5">
          <div className="flex items-start gap-1.5">
            <p className="min-w-0 flex-1 break-words text-[10px] text-red-200">{error}</p>
            <button type="button" aria-label="Dismiss Studio agent error" onClick={clearError} className="rounded p-0.5 text-red-300 hover:bg-white/10">
              <X size={11} />
            </button>
          </div>
        </div>
      )}

      <div className="shrink-0 border-t border-[#222533] bg-[#11131c] p-2">
        <div className="flex items-end gap-1.5">
          <textarea
            aria-label="Message the Studio agent"
            className="min-h-[52px] flex-1 resize-none rounded-md border border-[#2a2d3d] bg-[#161822] px-2.5 py-1.5 text-[11px] text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-cyan-400"
            placeholder={connection === 'ready' ? 'Tell the Studio agent what to change…' : 'Waiting for the Studio agent session…'}
            value={draft}
            disabled={connection === 'closed'}
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
          />
          {running ? (
            <button
              type="button"
              onClick={abort}
              aria-label="Stop the Studio agent"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-red-800/60 bg-red-950/50 text-red-200 hover:bg-red-900/60"
            >
              <Octagon size={13} />
            </button>
          ) : (
            <button
              type="button"
              onClick={submit}
              disabled={!draft.trim() || connection !== 'ready'}
              aria-label="Send to the Studio agent"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-cyan-500 text-zinc-950 hover:bg-cyan-400 disabled:opacity-40"
            >
              <ArrowUp size={14} />
            </button>
          )}
        </div>
        <p className="mt-1 font-mono text-[9px] text-zinc-500">
          Studio-only session · separate queue from the SuperAgent chat
        </p>
      </div>
    </section>
  );
}
