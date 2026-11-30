import { describe, expect, it } from 'vitest';
import { activityLabel, type PageActivity, type PageActivityState } from '../usePageActivity';

const activity = (overrides: Partial<PageActivity> = {}): PageActivity => ({
  url: 'https://example.com/',
  title: 'Example',
  readyState: 'complete',
  inputKind: 'click',
  inputAgeMs: 2000,
  mutations: 10,
  ...overrides,
});

const live = (overrides: Partial<PageActivity> = {}, mutationRate = 0): PageActivityState => ({
  status: 'live',
  activity: activity(overrides),
  mutationRate,
});

describe('activityLabel', () => {
  it('reports the most recent input kind and age', () => {
    expect(activityLabel(live({ inputKind: 'click', inputAgeMs: 2000 }))).toBe('Clicking 2s');
    expect(activityLabel(live({ inputKind: 'typing', inputAgeMs: 4000 }))).toBe('Typing 4s');
    expect(activityLabel(live({ inputKind: 'scroll', inputAgeMs: 1000 }))).toBe('Scrolling 1s');
  });

  it('prefers the document state while a page is still loading', () => {
    expect(activityLabel(live({ readyState: 'loading', inputAgeMs: 500 }))).toBe('Loading page');
  });

  it('falls back to DOM churn, then to idle', () => {
    expect(activityLabel(live({ inputAgeMs: 60000 }, 4))).toBe('Page updating');
    expect(activityLabel(live({ inputAgeMs: 60000 }, 0))).toBe('Page idle');
    expect(activityLabel(live({ inputAgeMs: -1 }, 0))).toBe('Page idle');
  });

  it('never claims more than it knows', () => {
    expect(activityLabel({ status: 'error', error: 'x' })).toBe('Activity unavailable');
    expect(activityLabel({ status: 'idle' })).toBe('Activity idle');
    expect(activityLabel({ status: 'unsupported' })).toBe('Activity idle');
  });
});
