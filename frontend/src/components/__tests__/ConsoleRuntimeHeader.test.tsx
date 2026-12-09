import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ConsoleRuntimeHeader } from '../superAgent/ConsoleRuntimeHeader';
import type { CoreStatus } from '../../services/coreStatus';
import type { CoreReconnectNotice } from '../../services/coreReconnectNotice';

afterEach(cleanup);

const SESSION_ID = 'sess_runtime_1';

const status = (overrides: Partial<CoreStatus> = {}): CoreStatus => ({
  phase: 'degraded',
  reasonCode: 'SESSION_INIT_FAILED',
  message: 'The Core is running but the session could not be initialised after 1 attempts. Retrying continues from the console.',
  since: Date.now(),
  attempts: 1,
  nextRetryInMs: null,
  ready: false,
  autoStartAllowed: true,
  targetSelected: 'primary',
  corePort: 7888,
  ...overrides,
});

const notice = (overrides: Partial<CoreReconnectNotice> = {}): CoreReconnectNotice => ({
  type: 'core_reconnect_state',
  sessionId: SESSION_ID,
  phase: 'review_required',
  code: 'REVIEW_REQUIRED',
  message: 'Core returned an unexpected state. Review session history before resuming.',
  automaticChatReplayAllowed: false,
  ...overrides,
});

const openSocket = { readyState: 1 } as unknown as WebSocket;

const renderHeader = (overrides: Partial<Parameters<typeof ConsoleRuntimeHeader>[0]> = {}) =>
  render(
    <ConsoleRuntimeHeader
      coreStatus={status()}
      coreStarting={false}
      startCore={vi.fn()}
      refreshCoreStatus={vi.fn()}
      reconnectNotice={notice()}
      activeSessionId={SESSION_ID}
      ws={openSocket}
      bumpConnectTrigger={vi.fn()}
      {...overrides}
    />,
  );

describe('ConsoleRuntimeHeader', () => {
  it('reports one failed session attach once, not as a status bar plus a banner', () => {
    renderHeader();

    const surfaces = screen.getAllByRole('status');
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]).toHaveTextContent(/Core returned an unexpected state/);
    expect(screen.queryByText(/could not be initialised/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /re-check core status/i })).toBeNull();
  });

  it('keeps the process message when no reconnect notice explains the failure', () => {
    renderHeader({ reconnectNotice: null });

    const surfaces = screen.getAllByRole('status');
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]).toHaveTextContent(/could not be initialised/i);
    expect(screen.getByRole('button', { name: /re-check core status/i })).toBeInTheDocument();
  });

  it('ignores a notice bound to another session', () => {
    renderHeader({ reconnectNotice: notice({ sessionId: 'sess_other' }) });

    const surfaces = screen.getAllByRole('status');
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]).toHaveTextContent(/could not be initialised/i);
  });

  it('keeps start and recovery in the same single bar when the Core is absent', () => {
    renderHeader({
      coreStatus: status({
        phase: 'absent',
        reasonCode: 'PORT_FREE',
        message: 'The SuperAgent Core is not running. Start it to use the assistant.',
      }),
    });

    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /start the superagent core/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /check core connection/i })).toBeInTheDocument();
  });

  it('renders nothing when the Core is ready and no notice is pending', () => {
    renderHeader({ coreStatus: status({ phase: 'ready', ready: true }), reconnectNotice: null });
    expect(screen.queryAllByRole('status')).toHaveLength(0);
  });
});
