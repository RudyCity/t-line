// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SuperAgentProgressNotice } from '../superAgent/SuperAgentProgressNotice';

describe('SuperAgentProgressNotice', () => {
  afterEach(() => cleanup());

  it('announces agent progress as a polite live status', () => {
    render(<SuperAgentProgressNotice message="Waiting for agent session to become ready..." />);

    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.getAttribute('aria-atomic')).toBe('true');
    expect(status.textContent).toContain('Waiting for agent session to become ready...');
  });

  it('carries no hardcoded amber alert palette', () => {
    render(<SuperAgentProgressNotice message="Queued..." />);

    const status = screen.getByRole('status');
    expect(status.className).not.toMatch(/amber/);
  });

  it('adds a tabular stopwatch only while an elapsed value is supplied', () => {
    render(<SuperAgentProgressNotice message="Thinking..." elapsedSeconds={65} />);

    const status = screen.getByRole('status');
    expect(status.textContent).toContain('1:05');
    const elapsed = status.querySelector('.sa-progress-notice-elapsed');
    expect(elapsed?.getAttribute('aria-hidden')).toBe('true');
  });

  it('labels an empty live region so a bare stopwatch is still announced', () => {
    render(<SuperAgentProgressNotice message="" elapsedSeconds={3} />);

    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-label')).toBe('SuperAgent is working');
    expect(status.querySelector('.sa-progress-notice-text')).toBeNull();
    expect(status.textContent).toBe('0:03');
  });
});
