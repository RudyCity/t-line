import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CoreRuntimeBar } from '../CoreRuntimeBar';
import type { CoreStatus } from '../../services/coreStatus';
import type { CoreReconnectNotice } from '../../services/coreReconnectNotice';

afterEach(cleanup);

const status = (overrides: Partial<CoreStatus> = {}): CoreStatus => ({
  phase: 'absent',
  reasonCode: 'PORT_FREE',
  message: 'The SuperAgent Core is not running. Start it to use the assistant.',
  since: Date.now(),
  attempts: 0,
  nextRetryInMs: null,
  ready: false,
  autoStartAllowed: true,
  targetSelected: 'primary',
  corePort: 7888,
  ...overrides,
});

const notice = (overrides: Partial<CoreReconnectNotice> = {}): CoreReconnectNotice => ({
  type: 'core_reconnect_state',
  sessionId: 'sess_123456',
  phase: 'offline',
  code: 'CORE_SUPERVISOR_UNAVAILABLE',
  message: 'Core is temporarily unavailable. Check its connection; any unfinished chat will not be resent.',
  automaticChatReplayAllowed: false,
  ...overrides,
});

const props = () => ({
  status: status(),
  notice: null,
  starting: false,
  canSend: true,
  onStart: vi.fn(),
  onRefreshStatus: vi.fn(),
  onCheckConnection: vi.fn(),
  onResume: vi.fn(),
});

describe('CoreRuntimeBar', () => {
  it('stays out of the way while the Core is ready', () => {
    const { container } = render(
      <CoreRuntimeBar {...props()} status={status({ phase: 'ready', ready: true })} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('offers a one-click start when the port is free and T-Line owns the Core', () => {
    const bar = props();
    render(<CoreRuntimeBar {...bar} />);

    expect(screen.getByRole('status')).toHaveTextContent(/not running/i);
    fireEvent.click(screen.getByRole('button', { name: /start the superagent core/i }));
    expect(bar.onStart).toHaveBeenCalledOnce();
  });

  it('never offers a start for an externally supervised Core', () => {
    render(
      <CoreRuntimeBar
        {...props()}
        status={status({ reasonCode: 'PORT_REQUIRES_EXTERNAL_START', autoStartAllowed: false, message: 'Start the external Core.' })}
      />,
    );
    expect(screen.queryByRole('button', { name: /start the superagent core/i })).toBeNull();
    expect(screen.getByRole('button', { name: /re-check core status/i })).toBeInTheDocument();
  });

  it('shows the bounded retry hint while the session attaches', () => {
    render(
      <CoreRuntimeBar
        {...props()}
        status={status({ phase: 'starting', reasonCode: 'SESSION_INIT_RETRYING', attempts: 2, nextRetryInMs: 2000, message: 'Attaching.' })}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(/next retry in 2s/i);
  });

  it('reports a running Core with a failed attach and re-checks the process status', () => {
    const bar = props();
    render(
      <CoreRuntimeBar
        {...bar}
        status={status({ phase: 'degraded', reasonCode: 'SESSION_INIT_FAILED', message: 'The Core is running but the session failed.' })}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(/Core is running/i);
    fireEvent.click(screen.getByRole('button', { name: /re-check core status/i }));
    expect(bar.onRefreshStatus).toHaveBeenCalledOnce();
  });

  it('offers only a read-only connection probe on a temporary Core outage', () => {
    const bar = props();
    render(<CoreRuntimeBar {...bar} notice={notice()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Check Core connection' }));
    expect(bar.onCheckConnection).toHaveBeenCalledOnce();
    expect(bar.onResume).not.toHaveBeenCalled();
    expect(bar.onRefreshStatus).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Resume saved session/ })).toBeNull();
  });

  it('makes a manual resume explicit and disables it while the bridge is offline', () => {
    const bar = props();
    const { rerender } = render(
      <CoreRuntimeBar {...bar} notice={notice({ phase: 'explicit_resume_required', code: 'SESSION_WORKER_DEAD' })} canSend={false} />,
    );
    const button = screen.getByRole('button', { name: 'Resume saved session after worker crash' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(bar.onResume).not.toHaveBeenCalled();

    rerender(
      <CoreRuntimeBar {...bar} notice={notice({ phase: 'explicit_resume_required', code: 'SESSION_WORKER_DEAD' })} canSend />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Resume saved session after worker crash' }));
    expect(bar.onResume).toHaveBeenCalledOnce();
  });

  it('never offers retry-chat for unconfirmed outcomes', () => {
    render(<CoreRuntimeBar {...props()} notice={notice({ phase: 'review_required', code: 'UNCONFIRMED_CHAT_OUTCOME' })} />);
    expect(screen.getByText(/Inspect saved chat and tool results/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Resume saved session/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Retry chat|Resend prompt/i })).toBeNull();
  });

  it('keeps start and recovery in one bar when the Core is absent during an outage', () => {
    render(<CoreRuntimeBar {...props()} notice={notice()} />);

    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent(/not running/i);
    expect(screen.getByRole('button', { name: /start the superagent core/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check Core connection' })).toBeInTheDocument();
  });

  it('lets the process message win while the Core is unusable, even with a session notice', () => {
    render(
      <CoreRuntimeBar
        {...props()}
        status={status({ phase: 'unconfigured', reasonCode: 'TARGET_INVALID', message: 'The SuperAgent runtime target is invalid.' })}
        notice={notice()}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(/runtime target is invalid/i);
    expect(screen.getByRole('status')).not.toHaveTextContent(/temporarily unavailable/i);
  });
});
