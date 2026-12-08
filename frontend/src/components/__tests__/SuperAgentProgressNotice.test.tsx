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
});
