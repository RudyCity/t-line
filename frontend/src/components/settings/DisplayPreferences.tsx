import React, { useId } from 'react';
import type { CalmDensity } from '../../hooks/useThemeAndFonts';
import {
  CHAT_META_DEFAULTS,
  resetChatMetaPreferences,
  setChatMetaPreference,
  useChatMetaPreferences,
  type ChatMetaPreference,
} from '../../hooks/useChatMetaPreferences';
import { Select } from '../Form';

interface DisplayPreferencesProps {
  theme: string;
  calmDensity: CalmDensity;
  onCalmDensityChange: (value: CalmDensity) => void;
}

const SWITCH_TRANSITION = 'duration-[180ms] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none';

const PREFERENCE_ORDER: ChatMetaPreference[] = ['tokenStrip', 'model', 'timestamp'];

const DENSITY_OPTIONS = [
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'compact', label: 'Compact' },
];

interface PreferenceSwitchProps {
  preference: ChatMetaPreference;
  label: string;
  hint: string;
  checked: boolean;
  changed: boolean;
}

const PreferenceSwitch: React.FC<PreferenceSwitchProps> = ({
  preference,
  label,
  hint,
  checked,
  changed,
}) => {
  const changedHintId = useId();

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={changed ? changedHintId : undefined}
      onClick={() => setChatMetaPreference(preference, !checked)}
      className={`flex min-h-[44px] w-full items-center gap-3 rounded-lg px-1 py-2 text-left text-xs text-[var(--text-main)] transition-colors ${SWITCH_TRANSITION} hover:text-[var(--color-primary)] active:scale-[0.99] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)]`}
    >
      <span
        aria-hidden="true"
        className={`relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full border transition-colors ${SWITCH_TRANSITION} ${
          checked
            ? 'border-[var(--color-primary)] bg-[var(--color-primary)]'
            : 'border-[var(--border-color)] bg-[var(--bg-sidebar)]'
        }`}
      >
        <span
          className={`h-3.5 w-3.5 rounded-full bg-[var(--text-main)] transition-transform ${SWITCH_TRANSITION} ${
            checked ? 'translate-x-[15px]' : 'translate-x-[1px]'
          }`}
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block">{label}</span>
        <span className="mt-1 block text-[11px] text-[var(--text-muted)]">{hint}</span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {changed && (
          <>
            <span
              aria-hidden="true"
              className="font-mono text-[10px] tracking-wide text-[var(--text-muted)]"
            >
              changed
            </span>
            <span id={changedHintId} className="sr-only">
              Changed from default
            </span>
          </>
        )}
        <span className={`text-[11px] ${checked ? 'text-[var(--color-primary)]' : 'text-[var(--text-muted)]'}`}>
          {checked ? 'On' : 'Off'}
        </span>
      </span>
    </button>
  );
};

export const DisplayPreferences: React.FC<DisplayPreferencesProps> = ({
  theme,
  calmDensity,
  onCalmDensityChange,
}) => {
  const preferences = useChatMetaPreferences();
  const hasChanges = PREFERENCE_ORDER.some((key) => preferences[key] !== CHAT_META_DEFAULTS[key]);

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
            <div className="flex flex-col gap-1 text-xs text-[var(--text-main)]">
              <span>Information density</span>
              <Select
                ariaLabel="Information density"
                value={calmDensity}
                onChange={(nextValue) => onCalmDensityChange(nextValue as CalmDensity)}
                options={DENSITY_OPTIONS}
              />
            </div>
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
            Choose what each assistant turn reports underneath the message. Turning everything off
            leaves the chat completely clean.
          </p>
        </div>
        <div className="space-y-1">
          <PreferenceSwitch
            preference="tokenStrip"
            label="Token usage and cost strip"
            hint="Prompt, completion and total tokens with the estimated cost."
            checked={preferences.tokenStrip}
            changed={preferences.tokenStrip !== CHAT_META_DEFAULTS.tokenStrip}
          />
          <PreferenceSwitch
            preference="model"
            label="Model name in the strip"
            hint="Show which model produced the turn."
            checked={preferences.model}
            changed={preferences.model !== CHAT_META_DEFAULTS.model}
          />
          <PreferenceSwitch
            preference="timestamp"
            label="Last turn timestamp"
            hint="Show the local time of the last recorded usage."
            checked={preferences.timestamp}
            changed={preferences.timestamp !== CHAT_META_DEFAULTS.timestamp}
          />
        </div>
        {hasChanges && (
          <div className="flex justify-end border-t border-[var(--border-color)] pt-2">
            <button
              type="button"
              onClick={() => resetChatMetaPreferences()}
              className={`rounded-md px-2 py-1 text-[11px] text-[var(--text-muted)] transition-colors ${SWITCH_TRANSITION} hover:text-[var(--text-main)] active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)]`}
            >
              Reset to defaults
            </button>
          </div>
        )}
      </section>
    </div>
  );
};

export default DisplayPreferences;
