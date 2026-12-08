// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SuperAgentConsoleChatThread } from '../superAgent/SuperAgentConsoleChatThread';

/** One progress surface only: the runtime notice owns the timer, and the
 * transcript must never add a second "SuperAgent is thinking..." row. */

const noop = vi.fn();

const renderThread = (overrides: Partial<ComponentProps<typeof SuperAgentConsoleChatThread>> = {}) =>
  render(
    <SuperAgentConsoleChatThread
      messages={[]}
      activeSessionId="sess-1"
      loading={false}
      hasMore={false}
      loadingMore={false}
      loadMoreMessages={async () => {}}
      toolProgressMsg=""
      pendingPermission={null}
      setShowSidebar={noop}
      handleSelectRightSidebarTab={noop}
      setApprovalJump={noop}
      tokenUsage={{ promptTokens: 0, completionTokens: 0, totalCostUsd: 0 }}
      presets={{ single: [] }}
      activePresetId={{ single: '' }}
      agentMode="single"
      pendingQuestion={null}
      selectedQuestionAnswers={[]}
      setSelectedQuestionAnswers={noop}
      customQuestionInput=""
      setCustomQuestionInput={noop}
      handleQuestionSubmit={noop}
      pendingPlanApproval={false}
      handlePlanApproval={noop}
      {...overrides}
    />,
  );

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('assistant run indicator', () => {
  it('renders exactly one status line while a run is live', () => {
    renderThread({ loading: true, toolProgressMsg: 'Thinking...' });

    const statuses = screen.getAllByRole('status');
    expect(statuses).toHaveLength(1);
    expect(statuses[0].textContent).toContain('Thinking...');
    expect(screen.queryByText('SuperAgent is thinking...')).toBeNull();
    expect(statuses[0].querySelector('.sa-progress-notice-elapsed')).not.toBeNull();
  });

  it('shows a bare stopwatch before the runtime reports a progress message', () => {
    renderThread({ loading: true, toolProgressMsg: '' });

    const status = screen.getByRole('status');
    expect(status.querySelector('.sa-progress-notice-text')).toBeNull();
    expect(status.getAttribute('aria-label')).toBe('SuperAgent is working');
    expect(status.textContent).toBe('0:00');
  });

  it('counts elapsed seconds while the run stays active', () => {
    vi.useFakeTimers();
    renderThread({ loading: true, toolProgressMsg: 'Thinking...' });

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(screen.getByRole('status').textContent).toContain('0:03');
  });

  it('renders no indicator when the run is idle and nothing is queued', () => {
    renderThread({ loading: false, toolProgressMsg: '' });
    expect(screen.queryByRole('status')).toBeNull();
  });
});
