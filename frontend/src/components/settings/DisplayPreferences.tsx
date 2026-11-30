import React from 'react';
import type { CalmDensity } from '../../hooks/useThemeAndFonts';
import { setTokenStripEnabled, useTokenStripEnabled } from '../../hooks/useChatMetaPreferences';

interface DisplayPreferencesProps {
  theme: string;
  calmDensity: CalmDensity;
  onCalmDensityChange: (value: CalmDensity) => void;
}

const SWITCH_TRANSITION = 'duration-[180ms] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none';

export const DisplayPreferences: React.FC<DisplayPreferencesProps> = ({
  theme,
  calmDensity,
  onCalmDensityChange,
}) => {
  const tokenStripEnabled = useTokenStripEnabled();

  return (
    <div className="space-y-3">
      {theme.startsWith('calm-') && (
        <section
          aria-label="Calm display preferences"
          className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-3 space-y-3"
        >
          <div>
            <h4 className="text-sm font-semibold text-[var(--text-main)]">Calm comfort</h4>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Prioritize reading comfort and fewer moving elements.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-xs text-[var(--text-main)]">
              Information density
              <select
                aria-label="Information density"
                value={calmDensity}
                onChange={(e) => onCalmDensityChange(e.target.value as CalmDensity)}
                className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-sidebar)] px-3 py-2 text-sm"
              >
                <option value="comfortable">Comfortable</option>
                <option value="compact">Compact</option>
              </select>
            </label>
          </div>
        </section>
      )}

      <section
        aria-label="Conversation preferences"
        className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-3 space-y-3"
      >
        <div>
          <h4 className="text-sm font-semibold text-[var(--text-main)]">Conversation</h4>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Show token usage and estimated cost under each assistant turn. Turn it off for a completely clean chat.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={tokenStripEnabled}
          aria-label="Show token usage and cost strip"
          onClick={() => setTokenStripEnabled(!tokenStripEnabled)}
          className={`inline-flex min-h-[44px] w-full items-center gap-3 rounded-lg px-1 py-2 text-left text-xs text-[var(--text-main)] transition-colors ${SWITCH_TRANSITION} hover:text-[var(--color-primary)] active:scale-[0.99] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)]`}
        >
          <span
            aria-hidden="true"
            className={`relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full border transition-colors ${SWITCH_TRANSITION} ${
              tokenStripEnabled
                ? 'border-[var(--color-primary)] bg-[var(--color-primary)]'
                : 'border-[var(--border-color)] bg-[var(--bg-sidebar)]'
            }`}
          >
            <span
              className={`h-3.5 w-3.5 rounded-full bg-[var(--text-main)] transition-transform ${SWITCH_TRANSITION} ${
                tokenStripEnabled ? 'translate-x-[15px]' : 'translate-x-[1px]'
              }`}
            />
          </span>
          <span className="min-w-0 flex-1">Token usage and cost strip</span>
          <span
            className={`text-[11px] ${
              tokenStripEnabled ? 'text-[var(--color-primary)]' : 'text-[var(--text-muted)]'
            }`}
          >
            {tokenStripEnabled ? 'On' : 'Off'}
          </span>
        </button>
      </section>
    </div>
  );
};

export default DisplayPreferences;
