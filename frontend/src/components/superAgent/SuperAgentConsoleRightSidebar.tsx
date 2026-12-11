import React from 'react';
import { Activity, Cpu, X } from 'lucide-react';
import { AssistantActivityCenter } from '../AssistantActivityCenter';
import { SuperAgentSidebar, type ProcessItem, type RecentChangeItem } from '../SuperAgentSidebar';
import { SuperAgentTaskMonitor } from '../SuperAgentTaskMonitor';
import { SuperAgentTeamBoard } from '../SuperAgentTeamBoard';
import { getAuthHeader } from '../SuperAgentConsoleUtils';
import type { PendingPermission } from '../SuperAgentInteractiveCards';
import type { SubAgentItem } from '../SubAgentTerminalModal';
import type { AssistantTaskHandoff } from '../AssistantTaskDraftPanel';
import type { SuperAgentMessage } from '../useSuperAgentSessions';

export interface SuperAgentConsoleRightSidebarProps {
  monitorWidth: number;
  rightSidebarTab: 'activity' | 'monitor';
  handleSelectRightSidebarTab: (tab: 'activity' | 'monitor') => void;
  pendingPermission: PendingPermission | null;
  subagentList: SubAgentItem[];
  procList: ProcessItem[];
  setShowSidebar: React.Dispatch<React.SetStateAction<boolean>>;
  workspace: string;
  activeSessionId: string;
  messages: SuperAgentMessage[];
  timelineSubagents: SubAgentItem[];
  handlePermissionDecision: (approval: boolean | 'session' | 'always') => void;
  approvalDispatch: 'idle' | 'submitting' | 'unknown' | 'rejected';
  approvalFeedback: string;
  ws: WebSocket | null;
  approvalJump: number;
  delegateHandoff: AssistantTaskHandoff | null;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  setSelectedSubagent: React.Dispatch<React.SetStateAction<SubAgentItem | null>>;
  handleSelectProc: (proc: any) => void;
  recentChangeList: RecentChangeItem[];
  bgTaskList: any[];
  browserInstanceList: any[];
  fetchMonitorData: () => Promise<void>;
  isLoadingMonitor: boolean;
  onOpenFile?: (filePath: string, fileName?: string) => void;
  onOpenDiffTab?: (commitHash: string, filePath: string, worktreePath?: string) => void;
}

export function SuperAgentConsoleRightSidebar({
  monitorWidth,
  rightSidebarTab,
  handleSelectRightSidebarTab,
  pendingPermission,
  subagentList,
  procList,
  setShowSidebar,
  workspace,
  activeSessionId,
  messages,
  timelineSubagents,
  handlePermissionDecision,
  approvalDispatch,
  approvalFeedback,
  ws,
  approvalJump,
  delegateHandoff,
  setInput,
  setSelectedSubagent,
  handleSelectProc,
  recentChangeList,
  bgTaskList,
  browserInstanceList,
  fetchMonitorData,
  isLoadingMonitor,
  onOpenFile,
  onOpenDiffTab,
}: SuperAgentConsoleRightSidebarProps) {
  return (
            <div style={{ width: `${monitorWidth}px` }} className="superagent-monitor-panel h-full shrink-0 relative min-w-[280px] max-w-[750px] flex flex-col bg-[var(--bg-sidebar)] border-l border-[var(--border-color)] overflow-hidden font-sans text-[var(--text-main)]">
              {/* Tab Selector Header */}
              <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-color)] bg-[var(--bg-card)] shrink-0 gap-2">
                <div className="flex items-center gap-1 bg-[var(--bg-main)] p-0.5 rounded-md border border-[var(--border-color)] text-xs">
                  <button
                    type="button"
                    onClick={() => handleSelectRightSidebarTab('activity')}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded transition text-xs font-medium cursor-pointer ${
                      rightSidebarTab === 'activity'
                        ? 'bg-[var(--bg-card-hover)] text-[var(--text-main)] shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                    }`}
                  >
                    <Activity size={13} />
                    <span>Activity</span>
                    {pendingPermission && (
                      <>
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                        <span className="sr-only">Approval waiting</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectRightSidebarTab('monitor')}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded transition text-xs font-medium cursor-pointer ${
                      rightSidebarTab === 'monitor'
                        ? 'bg-[var(--bg-card-hover)] text-[var(--text-main)] shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                    }`}
                  >
                    <Cpu size={13} />
                    <span>Monitor</span>
                    {(subagentList.length > 0 || procList.length > 0) && (
                      <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-[var(--color-info)]/10 text-[var(--color-info)] font-mono">
                        {subagentList.length + procList.length}
                      </span>
                    )}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSidebar(false)}
                  className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--bg-card-hover)] transition cursor-pointer"
                  title="Close Sidebar"
                >
                  <X size={14} />
                </button>
              </div>

              {/* Panel Content */}
              <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
                {rightSidebarTab === 'activity' ? (
                  <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                    <div className="flex-1 min-h-0 overflow-hidden">
                      <AssistantActivityCenter
                        key={'activity::' + workspace + '::' + activeSessionId}
                        workspace={workspace} sessionId={activeSessionId}
                        messages={messages} subagents={timelineSubagents}
                        pendingPermission={pendingPermission} onPermissionDecision={handlePermissionDecision}
                        approvalSubmitting={approvalDispatch !== 'idle'} approvalFeedback={approvalFeedback}
                        connected={Boolean(ws && ws.readyState === WebSocket.OPEN)} approvalJump={approvalJump}
                        handoff={delegateHandoff?.workspace === workspace && delegateHandoff?.sessionId === activeSessionId
                          ? delegateHandoff : null}
                        onDraftCreated={submitted => setInput(previous =>
                          previous.trim() === submitted ? '' : previous)}
                        defaultOpen={true}
                        sidebarMode={true}
                      />
                    </div>
                    {/* Shared team goal/task board, then the retained CLI /
                        daemon / Muse task monitor. Both are read-only. */}
                    <div className="shrink-0">
                      <SuperAgentTeamBoard
                        key={'team::' + workspace + '::' + activeSessionId}
                        workspace={workspace}
                        sessionId={activeSessionId}
                        onSelectAssignee={agentId => {
                          const owner = subagentList.find(sa => sa.id === agentId);
                          if (owner) setSelectedSubagent(owner);
                        }}
                      />
                    </div>
                    <div className="shrink-0 border-t border-[var(--border-color)]">
                      <SuperAgentTaskMonitor
                        key={workspace + '::' + activeSessionId}
                        workspace={workspace} sessionId={activeSessionId}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="flex-1 min-h-0 overflow-y-auto">
                    <SuperAgentSidebar
                      workspacePath={workspace}
                      getAuthHeader={getAuthHeader}
                      subagents={subagentList}
                      procs={procList}
                      recentChanges={recentChangeList}
                      bgTasks={bgTaskList}
                      browserInstances={browserInstanceList}
                      onSelectSubAgent={(sa) => setSelectedSubagent(sa)}
                      onSelectProc={handleSelectProc}
                      onKillBgTask={async (taskId) => {
                        try {
                          await fetch(`/api/superagent/background-tasks/${encodeURIComponent(taskId)}`, {
                            method: 'DELETE',
                            headers: getAuthHeader()
                          });
                          fetchMonitorData();
                        } catch (e) {}
                      }}
                      onRefreshData={fetchMonitorData}
                      isLoadingData={isLoadingMonitor}
                      onOpenFile={onOpenFile}
                      onOpenDiffTab={onOpenDiffTab}
                    />
                  </div>
                )}
              </div>
            </div>
  );
}
