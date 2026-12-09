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

describe('multi-series charts', () => {
  const multi = JSON.stringify({
    type: 'bar',
    title: 'Latency by environment',
    unit: 'ms',
    labels: ['mon', 'tue', 'wed'],
    series: [
      { name: 'p50', values: [10, 12, 9] },
      { name: 'p95', values: [40, 55, 38] },
    ],
  });

  it('parses labels and trims series to the shared width', () => {
    const spec = parseChartSpec(multi)!;
    expect(spec.labels).toEqual(['mon', 'tue', 'wed']);
    expect(spec.series.map(item => item.name)).toEqual(['p50', 'p95']);

    const trimmed = parseChartSpec(JSON.stringify({
      type: 'line',
      labels: ['a', 'b', 'c'],
      series: [{ name: 's1', values: [1, 2] }, { name: 's2', values: [3, 4, 5] }],
    }))!;
    expect(trimmed.labels).toEqual(['a', 'b']);
    expect(trimmed.series[1].values).toEqual([3, 4]);
  });

  it('renders a legend with one chip per series', () => {
    render(<ChatChart spec={parseChartSpec(multi)!} />);
    const legend = screen.getByRole('list', { name: 'Chart series' });
    expect(legend.textContent).toContain('p50');
    expect(legend.textContent).toContain('p95');
  });

  it('draws one path per line series', () => {
    const { container } = render(<ChatChart spec={parseChartSpec(JSON.stringify({
      type: 'line',
      title: 'Latency',
      labels: ['a', 'b', 'c'],
      series: [{ name: 'p50', values: [1, 2, 3] }, { name: 'p95', values: [5, 4, 6] }],
    }))!} />);
    expect(container.querySelectorAll('svg path')).toHaveLength(2);
    expect(screen.getByRole('img', { name: /p50/ }).getAttribute('aria-label')).toContain('p95');
  });
});

describe('area charts', () => {
  it('promotes a single data series and renders a stacked area per series', () => {
    const single = parseChartSpec(JSON.stringify({
      type: 'area', title: 'Open sessions', data: [{ label: 'mon', value: 4 }, { label: 'tue', value: 7 }],
    }))!;
    expect(single.series).toHaveLength(1);

    const stacked = parseChartSpec(JSON.stringify({
      type: 'area',
      title: 'Traffic mix',
      unit: 'rpm',
      labels: ['09:00', '10:00', '11:00'],
      series: [
        { name: 'chat', values: [120, 138, 190] },
        { name: 'tasks', values: [30, 44, 40] },
      ],
    }))!;

    const { container } = render(<ChatChart spec={stacked} />);
    expect(container.querySelectorAll('svg path')).toHaveLength(2);
    expect(screen.getByRole('list', { name: 'Chart series' }).textContent).toContain('tasks');
    expect(screen.getByRole('img', { name: /Traffic mix/ }).getAttribute('aria-label')).toContain('chat');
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
    render(<ChatChart spec={{ type: 'kpi', title: 'MRR', value: '12,400', unit: 'USD', delta: '-4%', data: [], labels: [], series: [] }} />);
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
