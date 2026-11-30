import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import LiveBrowserCard from '../LiveBrowserCard';
import { browserPresence, type BrowserPresenceInput } from '../../../services/browserPresence';
import { browserTabChannel } from '../../../services/browserTabChannel';
import { browserControlChannel } from '../../../services/browserControlChannel';

const base: BrowserPresenceInput = {
  tabId: 'browser-1',
  profileId: 'pbrowser1',
  generation: 'gen-1',
  targetId: 'TARGET_1',
  title: 'Example',
  url: 'https://example.com/',
  claim: null,
  controlMode: null,
  registeredUntil: null,
  docked: true,
};

const attachedClaim = { agentId: 'superagent:main', mode: 'isolated' as const, participants: 1 };

describe('LiveBrowserCard', () => {
  afterEach(() => {
    browserPresence.reset();
    browserTabChannel.reset();
    browserControlChannel.reset();
    localStorage.clear();
  });

  it('renders nothing while no browser tab is running', () => {
    const { container } = render(<LiveBrowserCard />);
    expect(container).toBeEmptyDOMElement();
  });

  it('reports the verified agent claim instead of guessing', () => {
    render(<LiveBrowserCard />);
    act(() => { browserPresence.publish({ ...base, claim: attachedClaim }); });

    expect(screen.getByText('Live browser')).toBeInTheDocument();
    expect(screen.getByText(/superagent:main/)).toBeInTheDocument();
    expect(screen.getByText('https://example.com/')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /open tab/i })).toBeEnabled();
  });

  it('states plainly when the desktop build is required for a mirror', () => {
    render(<LiveBrowserCard />);
    act(() => { browserPresence.publish(base); });

    expect(screen.getByText(/desktop build is required/i)).toBeInTheDocument();
  });

  it('waits for a verified target instead of showing a blank frame', () => {
    render(<LiveBrowserCard />);
    act(() => { browserPresence.publish({ ...base, targetId: '' }); });

    expect(screen.getByText(/waiting for an agent to claim this tab/i)).toBeInTheDocument();
    expect(screen.queryByText(/desktop build is required/i)).not.toBeInTheDocument();
  });

  it('asks T-Line to focus the tab that owns the browser window', async () => {
    const actions: Array<{ type: string; tabId: string }> = [];
    const unsubscribe = browserTabChannel.onAction(action => actions.push(action));
    render(<LiveBrowserCard />);
    act(() => { browserPresence.publish({ ...base, claim: attachedClaim }); });

    await userEvent.click(screen.getByRole('button', { name: /open tab/i }));

    expect(actions).toEqual([{ type: 'focus_tab', tabId: 'browser-1' }]);
    unsubscribe();
  });

  it('disables native hosting when the desktop window is not docked', () => {
    render(<LiveBrowserCard />);
    act(() => { browserPresence.publish({ ...base, docked: false }); });

    expect(screen.getByRole('button', { name: 'Native' })).toBeDisabled();
  });

  it('collapses and remembers the preference', async () => {
    render(<LiveBrowserCard />);
    act(() => { browserPresence.publish(base); });

    const collapse = screen.getByRole('button', { name: /collapse live browser/i });
    await userEvent.click(collapse);

    expect(screen.getByRole('button', { name: /expand live browser/i })).toHaveAttribute('aria-expanded', 'false');
    expect(localStorage.getItem('tline-live-browser-collapsed')).toBe('1');
  });

  it('leaves the viewport unmounted when collapsed', async () => {
    const { container } = render(<LiveBrowserCard />);
    act(() => { browserPresence.publish(base); });
    await userEvent.click(screen.getByRole('button', { name: /collapse live browser/i }));

    expect(container.querySelector('[data-live-browser-viewport]')).toBeNull();
  });

  it('lets the user pick between several running browser tabs', async () => {
    render(<LiveBrowserCard />);
    act(() => {
      browserPresence.publish({ ...base, profileId: 'palpha', tabId: 'browser-1', title: 'Alpha', url: 'https://alpha.test/' });
      browserPresence.publish({ ...base, profileId: 'pbeta', tabId: 'browser-2', title: 'Beta', url: 'https://beta.test/' });
    });

    expect(screen.getAllByRole('tab')).toHaveLength(2);
    await userEvent.click(screen.getByRole('tab', { name: /beta/i }));

    expect(screen.getByText('https://beta.test/')).toBeInTheDocument();
    expect(localStorage.getItem('tline-live-browser-profile')).toBe('pbeta');
  });

  it('moves the selection with arrow keys', async () => {
    render(<LiveBrowserCard />);
    act(() => {
      browserPresence.publish({ ...base, profileId: 'palpha', tabId: 'browser-1', title: 'Alpha', url: 'https://alpha.test/' });
      browserPresence.publish({ ...base, profileId: 'pbeta', tabId: 'browser-2', title: 'Beta', url: 'https://beta.test/' });
    });

    screen.getByRole('tab', { name: /alpha/i }).focus();
    await userEvent.keyboard('{ArrowRight}');

    expect(localStorage.getItem('tline-live-browser-profile')).toBe('pbeta');
  });

  it('asks the owning runtime to take control', async () => {
    const actions: Array<{ type: string; profileId: string; mode: string }> = [];
    const unsubscribe = browserControlChannel.onAction(action => actions.push(action));
    render(<LiveBrowserCard />);
    act(() => { browserPresence.publish({ ...base, claim: attachedClaim }); });

    await userEvent.click(screen.getByRole('button', { name: /take control/i }));

    expect(actions).toEqual([{ type: 'set_control_mode', profileId: 'pbrowser1', mode: 'human' }]);
    expect(screen.getByRole('button', { name: /waiting/i })).toBeDisabled();
    unsubscribe();
  });

  it('offers returning control when the agent is paused', () => {
    render(<LiveBrowserCard />);
    act(() => { browserPresence.publish({ ...base, claim: attachedClaim, controlMode: 'human' }); });

    expect(screen.getByRole('button', { name: /return to agent/i })).toBeInTheDocument();
  });

  it('cycles and persists the mirror cadence', async () => {
    render(<LiveBrowserCard />);
    act(() => { browserPresence.publish(base); });

    const button = screen.getByRole('button', { name: /preview refresh interval/i });
    expect(button).toHaveTextContent('0.55s');

    await userEvent.click(button);

    expect(localStorage.getItem('tline-live-browser-interval')).toBe('eco');
    expect(button).toHaveTextContent('1.2s');
  });
});
