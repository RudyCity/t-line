import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import LiveBrowserCard from '../LiveBrowserCard';
import { browserPresence, type BrowserPresenceInput } from '../../../services/browserPresence';
import { browserTabChannel } from '../../../services/browserTabChannel';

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
});
