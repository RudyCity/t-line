import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ChatChart, parseChartSpec } from '../superAgent/ChatChart';

afterEach(cleanup);

const barSpec = JSON.stringify({
  type: 'bar',
  title: 'Build duration by stage',
  unit: 's',
  data: [
    { label: 'install', value: 42 },
    { label: 'compile', value: 96 },
    { label: 'test', value: 61 },
  ],
});

describe('parseChartSpec', () => {
  it('accepts a bar spec with numeric data', () => {
    const spec = parseChartSpec(barSpec);
    expect(spec?.type).toBe('bar');
    expect(spec?.data).toHaveLength(3);
    expect(spec?.unit).toBe('s');
  });

  it('defaults unknown types to bar and rejects unusable bodies', () => {
    expect(parseChartSpec(JSON.stringify({ type: 'pie', data: [{ label: 'a', value: 1 }] }))?.type).toBe('bar');
    expect(parseChartSpec('not json')).toBeNull();
    expect(parseChartSpec('{"type":"bar","data":[]}')).toBeNull();
    expect(parseChartSpec('{"type":"bar","data":[{"label":"a","value":"NaN"}]}')).toBeNull();
  });

  it('keeps a kpi value even without series data', () => {
    const spec = parseChartSpec(JSON.stringify({ type: 'kpi', title: 'MRR', value: 12400, delta: '+18%', unit: 'USD' }));
    expect(spec).toMatchObject({ type: 'kpi', value: '12400', delta: '+18%' });
  });

  it('caps runaway series length', () => {
    const data = Array.from({ length: 120 }, (_, index) => ({ label: `p${index}`, value: index }));
    expect(parseChartSpec(JSON.stringify({ type: 'line', data }))?.data).toHaveLength(40);
  });
});

describe('ChatChart', () => {
  it('renders an accessible bar chart with labels and values', () => {
    render(<ChatChart spec={parseChartSpec(barSpec)!} />);

    expect(screen.getByRole('img', { name: /Build duration by stage/ })).toBeTruthy();
    expect(screen.getByText('install')).toBeTruthy();
    expect(screen.getByText('96')).toBeTruthy();
    expect(screen.getByText('bar')).toBeTruthy();
  });

  it('renders a kpi metric with its delta direction', () => {
    render(<ChatChart spec={{ type: 'kpi', title: 'MRR', value: '12,400', unit: 'USD', delta: '-4%', data: [] }} />);
    expect(screen.getByText('12,400')).toBeTruthy();
    expect(screen.getByText(/▼ -4%/)).toBeTruthy();
  });

  it('renders a donut with a legend and total', () => {
    render(<ChatChart spec={parseChartSpec(JSON.stringify({
      type: 'donut',
      data: [{ label: 'passed', value: 30 }, { label: 'failed', value: 10 }],
    }))!} />);
    expect(screen.getByText('passed')).toBeTruthy();
    expect(screen.getByText('failed')).toBeTruthy();
    expect(screen.getByText('40')).toBeTruthy();
  });
});
