import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Footer } from '../Footer';
import type { MultiTunnelStatus } from '../../hooks/useTunnel';
import type { SystemStats } from '../../hooks/useSystemStats';

const systemStats: SystemStats = {
  backend: { rss: 64 * 1024 * 1024, heapUsed: 20 * 1024 * 1024, heapTotal: 40 * 1024 * 1024 },
  system: { total: 16 * 1024 * 1024 * 1024, free: 8 * 1024 * 1024 * 1024, platform: 'win32' },
  desktop: { desktopRss: 100 * 1024 * 1024, webviewTotal: 600 * 1024 * 1024, desktopTotal: 700 * 1024 * 1024 },
};

const tunnelStatus = {
  tline: { active: false, url: null, type: 'quick' },
  customs: [],
} as unknown as MultiTunnelStatus;

function renderFooter() {
  return render(
    <Footer
      panelWorkspace={null}
      tunnelStatus={tunnelStatus}
      tunnelLoading={{ tline: false, custom: false }}
      handleStartTunnel={vi.fn()}
      handleStopTunnel={vi.fn()}
      onManagePortsClick={vi.fn()}
      systemStats={systemStats}
      appVersion="1.3.887"
    />,
  );
}

beforeEach(() => {
  Object.defineProperty(performance, 'memory', {
    configurable: true,
    value: { usedJSHeapSize: 128 * 1024 * 1024, jsHeapSizeLimit: 4096 * 1024 * 1024 },
  });
  (window as unknown as Record<string, unknown>).__TLINE_TAB_RETENTION__ = {
    mounted: { file: 2, agent: 1, studio: 0, other: 0, total: 3 },
    evictedTotal: 3,
    lastEvictedIds: ['file-a'],
    lastEvictionAt: new Date('2026-12-18T12:41:05').getTime(),
    jsHeapUsedMb: 128,
    jsHeapLimitMb: 4096,
  };
});

afterEach(() => {
  Reflect.deleteProperty(performance, 'memory');
  Reflect.deleteProperty(window, '__TLINE_TAB_RETENTION__');
});

describe('Footer renderer heap readout', () => {
  it('shows the JS heap next to the process memory segments', () => {
    renderFooter();
    expect(screen.getByText('JS: 128 MB')).toBeTruthy();
  });

  it('explains retention state in the hover title', () => {
    renderFooter();
    const title = screen.getByText('JS: 128 MB').getAttribute('title') || '';
    expect(title).toContain('Renderer JS heap: 128 MB of 4096 MB');
    expect(title).toContain('Mounted deferred tabs: file 2, agent 1, studio 0');
    expect(title).toContain('Evicted 3 idle file tab(s)');
  });

  it('renders no JS segment when the engine has no performance.memory', () => {
    Reflect.deleteProperty(performance, 'memory');
    renderFooter();
    expect(screen.queryByText(/JS: \d+ MB/)).toBeNull();
  });
});
