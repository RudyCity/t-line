import React from 'react';
import { applyCalmPreferences, type CalmMotion } from '../../hooks/useThemeAndFonts';

const MOTION_STORAGE_KEY = 'tline-calm-motion';

function readMotionPreference(): CalmMotion {
  return localStorage.getItem(MOTION_STORAGE_KEY) === 'off' ? 'off' : 'minimal';
}

/** Low-power switch for ambient motion.
 *
 * The idle GPU budget of the transparent desktop window is dominated by
 * animations that never stop, so this preference flattens them for *every*
 * canvas theme (see `styles/motion.css`). It reuses the calm-theme attribute
 * and storage key, so preferences saved before this control existed keep
 * working outside the calm palettes. */
export const InterfaceMotionSetting: React.FC = () => {
  const [motion, setMotion] = React.useState<CalmMotion>(readMotionPreference);

  const update = (value: CalmMotion) => {
    localStorage.setItem(MOTION_STORAGE_KEY, value);
    applyCalmPreferences(undefined, value);
    setMotion(value);
  };

  return (
    <section
      aria-label="Interface motion preferences"
      className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-3 space-y-3"
    >
      <div>
        <h4 className="text-sm font-semibold text-[var(--text-main)]">Interface motion</h4>
        <p className="text-xs text-[var(--text-muted)] mt-1">
          Off stops ambient animation in every theme, which keeps the desktop window idle and the GPU cool.
        </p>
      </div>
      <label className="flex flex-col gap-1 text-xs text-[var(--text-main)]">
        Animation
        <select
          aria-label="Interface motion"
          value={motion}
          onChange={(event) => update(event.target.value as CalmMotion)}
          className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-sidebar)] px-3 py-2 text-sm"
        >
          <option value="minimal">Minimal</option>
          <option value="off">Off</option>
        </select>
      </label>
    </section>
  );
};
