import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ChatCard } from '../superAgent/ChatCard';
import { parseCardSpec, progressPercent } from '../superAgent/cardSpec';

afterEach(cleanup);

describe('parseCardSpec', () => {
  it('accepts a stat card with value, delta and trend', () => {
    const spec = parseCardSpec(JSON.stringify({
      type: 'stat', title: 'MRR', value: '12,400', unit: 'USD', delta: '+18%', trend: [3, 5, 4, 7, 9],
    }));
    expect(spec).toMatchObject({ type: 'stat', value: '12,400', delta: '+18%' });
    expect(spec?.trend).toHaveLength(5);
  });

  it('requires items for row-based cards and rejects unknown types', () => {
    expect(parseCardSpec(JSON.stringify({ type: 'progress' }))).toBeNull();
    expect(parseCardSpec(JSON.stringify({ type: 'pie', items: [{ label: 'a' }] }))).toBeNull();
    expect(parseCardSpec('oops')).toBeNull();
    expect(parseCardSpec(JSON.stringify({ type: 'facts', items: [{ label: 'owner', value: 'platform' }] }))?.items).toHaveLength(1);
  });

  it('clamps items and trend length', () => {
    const items = Array.from({ length: 40 }, (_, index) => ({ label: `row ${index}`, value: index }));
    expect(parseCardSpec(JSON.stringify({ type: 'facts', items }))?.items).toHaveLength(24);
    expect(parseCardSpec(JSON.stringify({ type: 'stat', value: '1', trend: Array.from({ length: 90 }, (_, i) => i) }))?.trend).toHaveLength(48);
  });

  it('computes progress percentages with custom max', () => {
    expect(progressPercent({ label: 'a', value: '72' })).toBe(72);
    expect(progressPercent({ label: 'a', value: '30', max: 60 })).toBe(50);
    expect(progressPercent({ label: 'a', value: 'n/a' })).toBe(0);
  });
});

describe('ChatCard', () => {
  it('renders a stat card with delta direction and unit', () => {
    render(<ChatCard spec={parseCardSpec(JSON.stringify({
      type: 'stat', title: 'MRR', value: '12,400', unit: 'USD', delta: '-4%',
    }))!} />);
    expect(screen.getByRole('region', { name: 'MRR card' })).toBeTruthy();
    expect(screen.getByText('12,400')).toBeTruthy();
    expect(screen.getByText(/▼ -4%/)).toBeTruthy();
  });

  it('renders progress rows with progressbar semantics', () => {
    render(<ChatCard spec={parseCardSpec(JSON.stringify({
      type: 'progress', title: 'Sprint completion', items: [{ label: 'backend', value: '82%' }, { label: 'frontend', value: '64%' }],
    }))!} />);
    const bars = screen.getAllByRole('progressbar');
    expect(bars).toHaveLength(2);
    expect(bars[0].getAttribute('aria-valuenow')).toBe('82');
  });

  it('renders comparison columns and a timeline with states', () => {
    render(<ChatCard spec={parseCardSpec(JSON.stringify({
      type: 'comparison', title: 'Before / after', items: [
        { label: 'before', value: '410', delta: '-12%' },
        { label: 'after', value: '362', delta: '+8%' },
      ],
    }))!} />);
    expect(screen.getByText('before')).toBeTruthy();
    expect(screen.getByText('after')).toBeTruthy();

    cleanup();

    render(<ChatCard spec={parseCardSpec(JSON.stringify({
      type: 'timeline', title: 'Rollout', items: [
        { label: 'build', state: 'done' },
        { label: 'canary', state: 'active', detail: '10% traffic' },
        { label: 'rollout', state: 'pending' },
      ],
    }))!} />);
    expect(screen.getAllByText('canary').length).toBeGreaterThan(0);
    expect(screen.getByText('10% traffic')).toBeTruthy();
  });

  it('renders a facts grid', () => {
    render(<ChatCard spec={parseCardSpec(JSON.stringify({
      type: 'facts', items: [{ label: 'owner', value: 'platform' }, { label: 'region', value: 'eu-west' }],
    }))!} />);
    expect(screen.getByText('owner')).toBeTruthy();
    expect(screen.getByText('eu-west')).toBeTruthy();
  });
});
