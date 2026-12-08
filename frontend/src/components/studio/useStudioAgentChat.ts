import { useCallback, useEffect, useRef, useState } from 'react';
import { extractEventText } from '../SuperAgentConsoleUtils';
import { buildStudioAgentSocketTarget, studioAgentSessionIdFor } from '../../services/studioAgentSession';

export type StudioAgentMessageRole = 'user' | 'assistant' | 'tool' | 'system';

export interface StudioAgentMessage {
  id: string;
  role: StudioAgentMessageRole;
  text: string;
  toolName?: string;
  done?: boolean;
}

export interface StudioAgentProjectContext {
  id?: string;
  name?: string;
  revision?: number;
}

export interface PendingStudioPermission {
  permissionId: string;
  description: string;
}

export type StudioAgentConnection = 'idle' | 'connecting' | 'ready' | 'closed';

const MAX_MESSAGES = 200;
const BASE_RETRY_MS = 2_000;
const MAX_RETRY_MS = 15_000;

function nextId(): string {
  return crypto.randomUUID();
}

/** Core text events may be deltas or cumulative snapshots; never duplicate text. */
function mergeChunk(previous: string, chunk: string): string {
  if (!previous) return chunk;
  if (chunk.startsWith(previous)) return chunk;
  if (previous.endsWith(chunk)) return previous;
  return previous + chunk;
}

/**
 * Dedicated Studio editor chat: one `studio-` Core session on its own queue with
 * the Studio-only prompt/toolset. The general SuperAgent chat keeps its socket,
 * session and agent untouched.
 */
export function useStudioAgentChat(workspace: string, project?: StudioAgentProjectContext) {
  const [messages, setMessages] = useState<StudioAgentMessage[]>([]);
  const [connection, setConnection] = useState<StudioAgentConnection>('idle');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [permission, setPermission] = useState<PendingStudioPermission | null>(null);

  const socketRef = useRef<WebSocket | null>(null);
  const sessionRef = useRef('');
  const readyRef = useRef(false);
  const pendingRef = useRef<string | null>(null);
  const retryRef = useRef<number | null>(null);
  const attemptsRef = useRef(0);
  const generationRef = useRef(0);
  const mountedRef = useRef(false);
  const projectRef = useRef(project);
  projectRef.current = project;
  const messagesRef = useRef<StudioAgentMessage[]>([]);
  messagesRef.current = messages;
  /** In-memory conversation per project session; the Core keeps the durable thread. */
  const historyRef = useRef(new Map<string, StudioAgentMessage[]>());

  const push = useCallback((message: Omit<StudioAgentMessage, 'id'>) => {
    setMessages(prev => [...prev, { ...message, id: nextId() }].slice(-MAX_MESSAGES));
  }, []);

  const flushPending = useCallback(() => {
    const socket = socketRef.current;
    const text = pendingRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN || !readyRef.current || !text) return;
    pendingRef.current = null;
    socket.send(JSON.stringify({ type: 'prompt', text, sessionId: sessionRef.current, clientMessageId: nextId() }));
    setRunning(true);
  }, []);

  useEffect(() => {
    if (!workspace) {
      setConnection('idle');
      return;
    }
    let sessionId = '';
    try {
      sessionId = studioAgentSessionIdFor(workspace, project?.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setConnection('closed');
      return;
    }
    sessionRef.current = sessionId;
    mountedRef.current = true;
    const generation = ++generationRef.current;
    // Switching projects switches the conversation; the Core keeps each thread.
    setMessages(historyRef.current.get(sessionId) ?? []);
    setError('');
    setRunning(false);
    setPermission(null);
    setConnection('connecting');

    const handlePayload = (raw: string) => {
      let payload: any;
      try {
        payload = JSON.parse(raw);
      } catch {
        return;
      }
      if (!payload || typeof payload !== 'object') return;

      if (payload.type === 'session_lifecycle') {
        if (payload.state === 'READY') {
          readyRef.current = true;
          setConnection('ready');
          setError('');
          flushPending();
        } else if (payload.state === 'ERROR') {
          readyRef.current = false;
          setConnection('closed');
          setError(String(payload.metadata?.error || 'Studio agent session was rejected by SuperAgent Core'));
        }
        return;
      }
      if (payload.type === 'chat_response' && payload.success === false) {
        setError(String(payload.result?.error || 'The Studio agent rejected the request'));
        setRunning(false);
        return;
      }
      if (payload.type === 'permission_required') {
        setPermission({
          permissionId: String(payload.permissionId || payload.id || ''),
          description: String(payload.description || 'Tool authorization requested'),
        });
        return;
      }
      if (payload.type !== 'agent_event') return;

      const event = payload.event || {};
      if (event.type === 'done' || event.type === 'goal_done') {
        setRunning(false);
        setPermission(null);
        return;
      }
      if (event.type === 'message' || event.type === 'text') {
        const chunk = extractEventText(event);
        if (!chunk) return;
        setRunning(true);
        setMessages(prev => {
          const last = prev[prev.length - 1];
          if (last?.role === 'assistant' && !last.done) {
            const merged = mergeChunk(last.text, chunk);
            if (merged === last.text) return prev;
            return [...prev.slice(0, -1), { ...last, text: merged }];
          }
          return [...prev, { id: nextId(), role: 'assistant' as const, text: chunk }].slice(-MAX_MESSAGES);
        });
        return;
      }
      if (event.type === 'tool_start' || event.type === 'tool_call' || event.type === 'tool_use') {
        const name = String(event.toolCall?.name || event.toolName || event.name || event.tool || 'tool');
        setRunning(true);
        setMessages(prev => [...prev, { id: nextId(), role: 'tool' as const, text: name, toolName: name, done: false }].slice(-MAX_MESSAGES));
        return;
      }
      if (event.type === 'tool_result' || event.type === 'tool_end') {
        const name = String(event.toolResult?.name || event.toolName || event.name || 'tool');
        setMessages(prev => {
          const last = prev[prev.length - 1];
          if (last?.role === 'tool' && !last.done) return [...prev.slice(0, -1), { ...last, done: true, text: last.toolName || name }];
          return [...prev, { id: nextId(), role: 'tool' as const, text: name, toolName: name, done: true }].slice(-MAX_MESSAGES);
        });
        return;
      }
      if (event.type === 'error') {
        setRunning(false);
        push({ role: 'system', text: 'Agent error: ' + String(event.message || 'unknown') });
      }
    };

    const connect = () => {
      if (!mountedRef.current || generation !== generationRef.current) return;
      let target: { url: string; token: string };
      try {
        target = buildStudioAgentSocketTarget(workspace, sessionRef.current);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        setConnection('closed');
        return;
      }
      setConnection('connecting');
      const socket = target.token
        ? new WebSocket(target.url, ['tline-bearer', target.token])
        : new WebSocket(target.url);
      socketRef.current = socket;
      socket.onopen = () => {
        if (generation !== generationRef.current) return;
        attemptsRef.current = 0;
      };
      socket.onmessage = event => {
        if (generation === generationRef.current) handlePayload(String(event.data));
      };
      socket.onclose = () => {
        if (generation !== generationRef.current) return;
        readyRef.current = false;
        setConnection('closed');
        attemptsRef.current += 1;
        const delay = Math.min(MAX_RETRY_MS, BASE_RETRY_MS * attemptsRef.current);
        retryRef.current = window.setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
      if (retryRef.current) window.clearTimeout(retryRef.current);
      historyRef.current.set(sessionId, messagesRef.current);
      readyRef.current = false;
      const socket = socketRef.current;
      socketRef.current = null;
      try {
        socket?.close();
      } catch {
        /* already closed */
      }
    };
  }, [workspace, project?.id, flushPending, push]);

  const send = useCallback(
    (raw: string) => {
      const prompt = raw.trim();
      if (!prompt) return;
      setError('');
      const context = projectRef.current?.id
        ? `Context: the active Studio project is ${projectRef.current.id}` +
          `${projectRef.current.name ? ` (${projectRef.current.name})` : ''} at revision ${projectRef.current.revision ?? 'unknown'}. ` +
          'Use that project unless the user names another one.'
        : '';
      const full = context ? `${context}\n\n${prompt}` : prompt;
      push({ role: 'user', text: prompt });
      const socket = socketRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN || !readyRef.current) {
        pendingRef.current = full;
        setRunning(true);
        return;
      }
      socket.send(JSON.stringify({ type: 'prompt', text: full, sessionId: sessionRef.current, clientMessageId: nextId() }));
      setRunning(true);
    },
    [push]
  );

  const abort = useCallback(() => {
    const socket = socketRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'abort' }));
    }
    pendingRef.current = null;
    setRunning(false);
  }, []);

  const respondPermission = useCallback((approve: boolean) => {
    const socket = socketRef.current;
    const current = permission;
    if (!socket || socket.readyState !== WebSocket.OPEN || !current) return;
    socket.send(JSON.stringify({
      type: 'approve_permission',
      permissionId: current.permissionId,
      approval: approve,
    }));
    setPermission(null);
  }, [permission]);

  const clearError = useCallback(() => setError(''), []);

  return {
    messages,
    connection,
    running,
    error,
    permission,
    send,
    abort,
    respondPermission,
    clearError,
  };
}
