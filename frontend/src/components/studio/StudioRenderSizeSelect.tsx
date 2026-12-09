import { CustomSelect, type SelectOption } from '../CustomSelect';
import {
  isStudioRenderSizeId,
  studioRenderSizeOption,
  studioRenderSizeOptions,
  type StudioRenderAspect,
  type StudioRenderSizeId,
} from '../../services/studioRenderSizes';

interface Props {
  value: StudioRenderSizeId;
  /** Current composition aspect; the render height follows it. */
  aspect?: StudioRenderAspect | null;
  disabled?: boolean;
  onChange: (size: StudioRenderSizeId) => void;
}

// The readout appears once the bar has room for it; below ~1300px the options
// menu still carries every resolved dimension.
const badge =
  'hidden shrink-0 items-center rounded-md border px-2 py-1 font-mono text-[10px] leading-none tabular-nums min-[1300px]:inline-flex';

/**
 * Render-size picker for the Studio top bar. Every preset is resolved against
 * the open project's aspect ratio, so the menu and the readout always show the
 * real encoder dimensions instead of a fixed 16:9 table.
 */
export function StudioRenderSizeSelect({ value, aspect, disabled = false, onChange }: Props) {
  const options: SelectOption[] = studioRenderSizeOptions(aspect).map(option => ({
    value: option.id,
    label: option.label,
    description: option.detail,
    disabled: !option.available,
  }));
  const selected = studioRenderSizeOption(value, aspect);
  const reason = selected.available
    ? 'Resolved MP4 output size for this project aspect ratio'
    : `${selected.width} × ${selected.height} ${selected.reason} for this aspect ratio`;

  return (
    <div className="flex items-center gap-2">
      <div className="w-[140px]">
        <CustomSelect
          ariaLabel="Render resolution"
          value={value}
          options={options}
          disabled={disabled}
          popoverWidth={240}
          onChange={next => {
            if (isStudioRenderSizeId(next)) onChange(next);
          }}
        />
      </div>
      <span
        role="status"
        aria-label="Resolved MP4 output size"
        title={reason}
        className={
          badge +
          (selected.available
            ? ' border-[#2a2d3d] bg-[#12141c] text-zinc-400'
            : ' border-amber-500/40 bg-amber-950/30 text-amber-300')
        }
      >
        {selected.width}×{selected.height}
      </span>
    </div>
  );
}
