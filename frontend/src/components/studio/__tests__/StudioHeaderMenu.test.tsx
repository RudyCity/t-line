import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { StudioHeaderMenu } from '../StudioHeaderMenu';
import type { StudioProject } from '../../../services/studioApi';

afterEach(cleanup);

const project = {
  id: 'studio-' + 'a'.repeat(20),
  revision: 4,
  composition: { width: 1920, height: 1080, durationFrames: 90 },
} as unknown as StudioProject;

const supervisor = {
  mode: 'opt-in-fifo',
  queuedSupervised: 2,
  occupied: 0,
  maxConcurrentRenders: 2,
  leader: 'claimed_unverified',
  automaticRecoveryOfRenderingJobs: false,
} as const;

const scheduler = {
  maxConcurrentRenders: 2,
  queueLimit: 12,
  queued: 1,
  active: 1,
  slots: [
    { slot: 0, jobId: 'motionjob-' + 'b'.repeat(24), state: 'claimed_unverified' },
    { slot: 1, state: 'free' },
  ],
} as never;

const storage = {
  jobs: { total: 3, queued: 0, running: 1, completed: 2, failed: 0, cancelled: 0, interrupted: 0 },
  completedArtifactBytes: 1048576,
  maintenance: { minAgeDays: 7, candidates: 0, blockedIds: [], reclaimableBytes: 0 },
} as never;

function renderMenu(overrides: Partial<ComponentProps<typeof StudioHeaderMenu>> = {}) {
  const handlers = {
    onLayoutPreset: vi.fn(),
    onToggleSupervisedRender: vi.fn(),
  };
  render(
    <StudioHeaderMenu
      project={project}
      supervisor={supervisor}
      scheduler={scheduler}
      queueRecovery={{ minAgeSeconds: 30, queued: 2, eligible: 1, blocked: 1, items: [], warning: 'inspection only' }}
      storage={storage}
      busy={false}
      supervisedRender={false}
      layoutPreset="default"
      {...handlers}
      {...overrides}
    />
  );
  return { ...handlers, trigger: screen.getByRole('button', { name: 'More Studio options' }) };
}

describe('Studio header overflow menu', () => {
  it('stays closed until the kebab is pressed', () => {
    const { trigger } = renderMenu();

    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('menu', { name: 'Studio options' })).toBeNull();

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menu', { name: 'Studio options' })).toBeInTheDocument();
  });

  it('moves the layout presets and the render mode out of the header', () => {
    const { trigger } = renderMenu();

    fireEvent.click(trigger);

    expect(screen.getByRole('menuitemradio', { name: /Standard/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('menuitemradio', { name: /Cinema/ })).toHaveAttribute('aria-checked', 'false');
    const fifo = screen.getByRole('menuitemcheckbox', { name: /FIFO supervisor/ });
    expect(fifo).toHaveAttribute('aria-checked', 'false');
    expect(fifo).toHaveTextContent('Queued renders wait for the external supervisor');
  });

  it('reports the workspace telemetry that used to sit in the header chips', () => {
    const { trigger } = renderMenu();

    fireEvent.click(trigger);

    expect(screen.getByText('2 queued · claim present (unverified)')).toBeInTheDocument();
    expect(screen.getByText('1/12 queued · 1/2 rendering')).toBeInTheDocument();
    expect(screen.getByText('1 eligible · 1 blocked')).toHaveClass('text-amber-300');
    expect(screen.getByText('3 jobs · 1.0 MB · 0 stale')).toBeInTheDocument();
  });

  it('keeps a queue-recovery warning visible on the closed kebab', () => {
    const { trigger } = renderMenu();

    const alertId = trigger.getAttribute('aria-describedby');
    expect(alertId).toBeTruthy();
    expect(document.getElementById(alertId as string)).toHaveTextContent('Queue recovery needs attention');
  });

  it('does not warn when the recovery queue is clear', () => {
    const { trigger } = renderMenu({
      queueRecovery: { minAgeSeconds: 30, queued: 0, eligible: 0, blocked: 0, items: [], warning: '' },
    });

    expect(trigger).not.toHaveAttribute('aria-describedby');
  });

  it('applies a layout preset and closes', () => {
    const { trigger, onLayoutPreset } = renderMenu();

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Timeline/ }));

    expect(onLayoutPreset).toHaveBeenCalledWith('timeline');
    expect(screen.queryByRole('menu', { name: 'Studio options' })).toBeNull();
  });

  it('toggles the opt-in FIFO supervisor', () => {
    const { trigger, onToggleSupervisedRender } = renderMenu();

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /FIFO supervisor/ }));

    expect(onToggleSupervisedRender).toHaveBeenCalledWith(true);
    expect(screen.queryByRole('menu', { name: 'Studio options' })).toBeNull();
  });

  it('disables the server-owned controls it cannot apply yet', () => {
    const { trigger } = renderMenu({ supervisor: null, project: null });

    fireEvent.click(trigger);

    expect(screen.getByRole('menuitemradio', { name: /Standard/ })).toBeDisabled();
    expect(screen.getByRole('menuitemcheckbox', { name: /FIFO supervisor/ })).toBeDisabled();
    expect(screen.getByText('No supervisor status available')).toBeInTheDocument();
  });

  it('closes on Escape, returns focus to the kebab, and supports arrow keys', () => {
    const { trigger } = renderMenu();

    fireEvent.click(trigger);
    const standard = screen.getByRole('menuitemradio', { name: /Standard/ });
    expect(document.activeElement).toBe(standard);

    fireEvent.keyDown(standard, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: /Cinema/ }));

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: /Timeline/ }));

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Studio options' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('keeps Escape working when every action is disabled', () => {
    const { trigger } = renderMenu({ supervisor: null, project: null, onLayoutPreset: undefined });

    fireEvent.click(trigger);
    const menu = screen.getByRole('menu', { name: 'Studio options' });
    expect(document.activeElement).toBe(menu);

    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Studio options' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes when the pointer presses outside the menu', () => {
    const { trigger } = renderMenu();

    fireEvent.click(trigger);
    fireEvent.mouseDown(document.body);

    expect(screen.queryByRole('menu', { name: 'Studio options' })).toBeNull();
  });
});
