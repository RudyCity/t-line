import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { TokenUsageCard } from '../SuperAgentInteractiveCards';
import type { TokenUsageData } from '../SuperAgentInteractiveCards';

afterEach(cleanup);

const usage: TokenUsageData = {
  promptTokens: 12480,
  completionTokens: 3905,
  totalCostUsd: 0.0421,
  lastUpdated: 1,
};

describe('TokenUsageCard minimalist strip', () => {
  it('renders compact prompt, completion and total token counts', () => {
    const { container } = render(<TokenUsageCard tokenUsage={usage} modelName="Claude Sonnet" />);
    expect(container.textContent).toMatch(/↑\s*12\.5K/);
    expect(container.textContent).toMatch(/↓\s*3\.9K/);
    expect(container.textContent).toMatch(/Σ\s*16\.4K/);
    expect(container.textContent).toContain('Claude Sonnet');
  });

  it('hides the estimated cost when it is zero', () => {
    const { container } = render(<TokenUsageCard tokenUsage={{ ...usage, totalCostUsd: 0 }} />);
    expect(container.textContent).not.toContain('$');
    expect(screen.queryByText(/\$/)).toBeNull();
  });

  it('renders nothing when there is no usage yet', () => {
    const { container } = render(
      <TokenUsageCard tokenUsage={{ promptTokens: 0, completionTokens: 0, totalCostUsd: 0 }} />
    );
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole('group')).toBeNull();
  });

  it('exposes exact counts, cost and model to assistive technology', () => {
    render(<TokenUsageCard tokenUsage={usage} modelName="Claude Sonnet" />);
    expect(
      screen.getByRole('group', {
        name: 'Prompt tokens: 12,480 · Completion tokens: 3,905 · Total tokens: 16,385 · Estimated cost: $0.0421 · Model: Claude Sonnet',
      })
    ).toBeTruthy();
  });
});
