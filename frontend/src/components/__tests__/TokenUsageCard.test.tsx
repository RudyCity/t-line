import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TokenUsageCard } from '../SuperAgentInteractiveCards';
import type { TokenUsageData } from '../SuperAgentInteractiveCards';
import { TOKEN_STRIP_KEY, MODEL_KEY, TIMESTAMP_KEY, setTokenStripEnabled } from '../../hooks/useChatMetaPreferences';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

const usage: TokenUsageData = {
  promptTokens: 12480,
  completionTokens: 3905,
  totalCostUsd: 0.0421,
  lastUpdated: 1,
};

function expectedUpdated(lastUpdated: number): string {
  const at = new Date(lastUpdated);
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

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

  it('exposes exact counts, cost, model and last update time to assistive technology', () => {
    render(<TokenUsageCard tokenUsage={usage} modelName="Claude Sonnet" />);
    expect(
      screen.getByRole('group', {
        name: `Prompt tokens: 12,480 · Completion tokens: 3,905 · Total tokens: 16,385 · Estimated cost: $0.0421 · Model: Claude Sonnet · Updated: ${expectedUpdated(1)}`,
      })
    ).toBeTruthy();
  });

  it('shows the last turn timestamp when the preference is on', () => {
    const { container } = render(<TokenUsageCard tokenUsage={usage} />);
    expect(container.textContent).toContain(`· ${expectedUpdated(1)}`);
  });

  it('hides the last turn timestamp when the preference is off', () => {
    localStorage.setItem(TIMESTAMP_KEY, 'off');
    const { container } = render(<TokenUsageCard tokenUsage={usage} />);
    expect(container.textContent).not.toMatch(/\d{1,2}:\d{2}/);
  });

  it('omits the last turn timestamp when no update time was recorded', () => {
    const { container } = render(<TokenUsageCard tokenUsage={{ ...usage, lastUpdated: undefined }} />);
    expect(container.textContent).not.toMatch(/\d{1,2}:\d{2}/);
  });

  it('hides the model segment when the model preference is off', () => {
    localStorage.setItem(MODEL_KEY, 'off');
    const { container } = render(<TokenUsageCard tokenUsage={usage} modelName="Claude Sonnet" />);
    expect(container.textContent).not.toContain('Claude Sonnet');
    expect(screen.getByRole('group')).toBeTruthy();
  });

  it('shows the model segment by default', () => {
    const { container } = render(<TokenUsageCard tokenUsage={usage} modelName="Claude Sonnet" />);
    expect(container.textContent).toContain('Claude Sonnet');
  });

  it('renders the last turn duration in seconds, milliseconds and minutes', () => {
    const cases: Array<[number, string]> = [
      [4200, '· 4.2s'],
      [820, '· 820ms'],
      [999, '· 999ms'],
      [65000, '· 1m 05s'],
      [119500, '· 2m 00s'],
      [119999, '· 2m 00s'],
      [59999, '· 1m 00s'],
      [3599999, '· 60m 00s'],
    ];
    for (const [lastDurationMs, expected] of cases) {
      const { container, unmount } = render(
        <TokenUsageCard tokenUsage={{ ...usage, lastDurationMs }} />
      );
      expect(container.textContent).toContain(expected);
      unmount();
    }
  });

  it('omits the last turn duration when none was recorded', () => {
    const { container } = render(<TokenUsageCard tokenUsage={usage} />);
    expect(container.textContent).not.toMatch(/·\s*\d+(?:\.\d+)?(?:ms|s|m\s\d{2}s)/);
    expect(container.textContent).not.toContain('Last turn');
  });

  it('replaces the native title attribute with the accessible tooltip', () => {
    const { container } = render(<TokenUsageCard tokenUsage={usage} modelName="Claude Sonnet" />);
    expect(container.querySelector('[title]')).toBeNull();
  });

  it('opens an accessible tooltip on keyboard focus and closes it on Escape', () => {
    render(<TokenUsageCard tokenUsage={{ ...usage, lastDurationMs: 4200 }} modelName="Claude Sonnet" />);
    const trigger = screen.getByRole('group', { name: /Prompt tokens: 12,480/ });
    expect(trigger.getAttribute('tabindex')).toBe('0');
    expect(trigger.hasAttribute('aria-describedby')).toBe(false);
    expect(screen.queryByRole('tooltip')).toBeNull();

    act(() => {
      trigger.focus();
    });

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.id).not.toBe('');
    expect(trigger.getAttribute('aria-describedby')).toBe(tooltip.id);
    expect(tooltip.textContent).toContain('Prompt tokens: 12,480');
    expect(tooltip.textContent).toContain('Completion tokens: 3,905');
    expect(tooltip.textContent).toContain('Total tokens: 16,385');
    expect(tooltip.textContent).toContain('Last turn: 4.2s');
    expect(tooltip.textContent).toContain('Estimated cost: $0.0421');
    expect(tooltip.textContent).toContain('Model: Claude Sonnet');

    fireEvent.keyDown(trigger, { key: 'Escape' });

    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(trigger.hasAttribute('aria-describedby')).toBe(false);
  });

  it('dismisses a hover-opened tooltip with Escape while focus is elsewhere', () => {
    render(<TokenUsageCard tokenUsage={{ ...usage, lastDurationMs: 4200 }} modelName="Claude Sonnet" />);
    const trigger = screen.getByRole('group', { name: /Prompt tokens: 12,480/ });
    const wrapper = trigger.parentElement as HTMLElement;

    fireEvent.pointerOver(wrapper);
    expect(screen.getByRole('tooltip')).toBeTruthy();
    expect(trigger.getAttribute('aria-describedby')).not.toBeNull();
    expect(document.activeElement).not.toBe(trigger);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(trigger.hasAttribute('aria-describedby')).toBe(false);
  });

  it('hides the strip when the preference is off and shows it by default', () => {
    const visible = render(<TokenUsageCard tokenUsage={usage} modelName="Claude Sonnet" />);
    expect(visible.getByRole('group')).toBeTruthy();
    visible.unmount();

    localStorage.setItem(TOKEN_STRIP_KEY, 'off');
    const hidden = render(<TokenUsageCard tokenUsage={usage} modelName="Claude Sonnet" />);
    expect(hidden.container).toBeEmptyDOMElement();
  });

  it('applies a preference change live without a reload', () => {
    const { container } = render(<TokenUsageCard tokenUsage={usage} />);
    expect(container.querySelector('[role="group"]')).not.toBeNull();

    act(() => setTokenStripEnabled(false));
    expect(container).toBeEmptyDOMElement();

    act(() => setTokenStripEnabled(true));
    expect(container.querySelector('[role="group"]')).not.toBeNull();
  });

  it('hides the strip when storage writes are rejected', () => {
    const { container } = render(<TokenUsageCard tokenUsage={usage} />);
    expect(container.querySelector('[role="group"]')).not.toBeNull();

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    try {
      act(() => setTokenStripEnabled(false));
      expect(container).toBeEmptyDOMElement();
    } finally {
      setItemSpy.mockRestore();
    }
  });
});
