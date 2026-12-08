import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CoreStatusBar } from '../CoreStatusBar';
import type { CoreStatus } from '../../services/coreStatus';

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

describe('CoreStatusBar', () => {
  it('stays out of the way while the Core is ready', () => {
    const { container } = render(
      <CoreStatusBar status={status({ phase: 'ready', ready: true })} starting={false} onStart={vi.fn()} onRefresh={vi.fn()} />
    );
    expect(container.firstChild).toBeNull();
  });

  it('offers a one-click start when the port is free and T-Line owns the Core', async () => {
    const onStart = vi.fn();
    render(<CoreStatusBar status={status()} starting={false} onStart={onStart} onRefresh={vi.fn()} />);

    expect(screen.getByRole('status')).toHaveTextContent(/not running/i);
    await userEvent.click(screen.getByRole('button', { name: /start the superagent core/i }));
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it('never offers a start for an externally supervised Core', () => {
    render(
      <CoreStatusBar
        status={status({ reasonCode: 'PORT_REQUIRES_EXTERNAL_START', autoStartAllowed: false, message: 'Start the external Core.' })}
        starting={false}
        onStart={vi.fn()}
        onRefresh={vi.fn()}
      />
    );
    expect(screen.queryByRole('button', { name: /start the superagent core/i })).toBeNull();
    expect(screen.getByRole('button', { name: /re-check core status/i })).toBeInTheDocument();
  });

  it('shows the bounded retry hint while the session attaches', () => {
    render(
      <CoreStatusBar
        status={status({ phase: 'starting', reasonCode: 'SESSION_INIT_RETRYING', attempts: 2, nextRetryInMs: 2000, message: 'Attaching.' })}
        starting={false}
        onStart={vi.fn()}
        onRefresh={vi.fn()}
      />
    );
    expect(screen.getByRole('status')).toHaveTextContent(/next retry in 2s/i);
  });

  it('marks a running Core with a failed attach as degraded and still allows a re-check', async () => {
    const onRefresh = vi.fn();
    render(
      <CoreStatusBar
        status={status({ phase: 'degraded', reasonCode: 'SESSION_INIT_FAILED', message: 'The Core is running but the session failed.' })}
        starting={false}
        onStart={vi.fn()}
        onRefresh={onRefresh}
      />
    );
    expect(screen.getByRole('status')).toHaveTextContent(/Core is running/i);
    await userEvent.click(screen.getByRole('button', { name: /re-check core status/i }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});
