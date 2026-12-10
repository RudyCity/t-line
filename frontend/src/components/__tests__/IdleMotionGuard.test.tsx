import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { InterfaceMotionSetting } from '../settings/InterfaceMotionSetting';

/** Guards the idle-GPU fix.
 *
 * Infinite `animate-*` decorations on always-mounted chrome kept the
 * transparent desktop window recompositing with backdrop-filter blurs while the
 * app was idle (measured 21-23% of the GPU 3D engine). Ambient motion is
 * therefore forbidden on chrome; only a genuinely transient state may animate,
 * and `styles/motion.css` must stay loaded so both gates keep working. */
const SRC = resolve(process.cwd(), 'src');
const read = (relativePath: string) => readFileSync(resolve(SRC, relativePath), 'utf8');

const AMBIENT_UTILITY = /animate-(?:pulse|ping|bounce|spin)\b/;

/** Only literal classNames can animate unconditionally: template literals and
 * ternaries carry their own condition and are left to the reviewer. */
function staticAmbientClassNames(file: string): string[] {
  return read(file)
    .split('\n')
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => {
      const literal = /className=(?:"([^"]*)"|'([^']*)')/.exec(line);
      const value = literal?.[1] ?? literal?.[2] ?? '';
      return value.length > 0 && !value.includes('${') && AMBIENT_UTILITY.test(value);
    })
    .map(({ line, index }) => `${file}:${index + 1} ${line.trim()}`);
}

/** Deliberate, reviewable exceptions. Each entry only renders while a transient
 * operator state is live: a tunnel is starting or already up, or an approval is
 * waiting. Ambient decoration is never allowlisted. */
const CHROME_ANIMATION_ALLOWLIST = [
  'border-t-sky-400 animate-spin',
  '<Globe size={9} className="animate-pulse"',
  '<Globe size={12} className="text-sky-400 animate-pulse shrink-0"',
  'w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse shrink-0',
];

const CHROME_FILES = [
  'components/Footer.tsx',
  'components/RightSidebar.tsx',
  'components/SuperAgentSidebar.tsx',
  'components/TabsDropdown.tsx',
  'components/SuperAgentTaskMonitor.tsx',
  'components/SuperAgentBrainTaskPanel.tsx',
  'components/ActiveTasksBar.tsx',
  'components/superAgentMonitorState.ts',
  'components/browser/LiveBrowserCard.tsx',
];

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete document.documentElement.dataset.calmMotion;
});

describe('idle motion budget', () => {
  it('keeps always-mounted chrome free of ambient animations', () => {
    const offenders = CHROME_FILES.flatMap(staticAmbientClassNames).filter(
      (entry) => !CHROME_ANIMATION_ALLOWLIST.some((snippet) => entry.includes(snippet)),
    );

    expect(offenders).toEqual([]);
  });

  it('keeps toolbar action buttons free of ambient animations', () => {
    const offenders = read('App.tsx')
      .split('\n')
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => line.includes('action-btn') && AMBIENT_UTILITY.test(line))
      .map(({ line, index }) => `App.tsx:${index + 1} ${line.trim()}`);

    expect(offenders).toEqual([]);
  });

  it('keeps the activity bar free of ambient animations', () => {
    const offenders = read('App.tsx')
      .split('\n')
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => line.includes('activity-bar') && AMBIENT_UTILITY.test(line))
      .map(({ line, index }) => `App.tsx:${index + 1} ${line.trim()}`);

    expect(offenders).toEqual([]);
  });

  it('loads the global motion contract after every other stylesheet', () => {
    const imports = read('styles/index.css').match(/@import\s+"\.\/[^"]+";/g) ?? [];
    expect(imports[imports.length - 1]).toBe('@import "./motion.css";');

    const motion = read('styles/motion.css');
    expect(motion).toContain('@media (prefers-reduced-motion: reduce)');
    expect(motion).toContain('html[data-calm-motion="off"]');
    expect(motion).toContain('@media not (prefers-reduced-motion: reduce)');
    expect(motion).toContain(':not(.motion-transient)');
    expect(motion).toContain(':not(.motion-transient *)');
  });

  it('keeps transient loading feedback animating with low-power motion off', () => {
    const transientSurfaces = [
      'components/superAgent/SuperAgentProgressNotice.tsx',
      'components/superAgent/SuperAgentConsoleChatThread.tsx',
      'components/SuperAgentGroupedMessages.tsx',
      'components/SuperAgentHistorySidebar.tsx',
    ];

    for (const file of transientSurfaces) {
      expect(read(file), `${file} must opt into transient motion`).toContain('motion-transient');
    }

    const chromeOffenders = CHROME_FILES.filter((file) => read(file).includes('motion-transient'));
    expect(chromeOffenders).toEqual([]);
  });

  it('flattens animation for every theme through the low-power switch', () => {
    localStorage.setItem('tline-calm-motion', 'minimal');
    render(<InterfaceMotionSetting />);

    fireEvent.click(screen.getByRole('combobox', { name: /Interface motion/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Off' }));

    expect(localStorage.getItem('tline-calm-motion')).toBe('off');
    expect(document.documentElement.dataset.calmMotion).toBe('off');
  });
});
