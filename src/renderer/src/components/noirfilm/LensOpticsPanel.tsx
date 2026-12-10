import {
  defaultNoirOptics,
  type NoirOpticsConfig
} from '../../../../shared/noirfilm'
import { NoirSlider } from './NoirControls'

export default function LensOpticsPanel({
  config,
  onChange
}: {
  config: NoirOpticsConfig
  onChange: (next: NoirOpticsConfig) => void
}) {
  const defaults = defaultNoirOptics()
  const active = config.lensEdgeSoftness > 0.005

  return (
    <div data-testid="noirfilm-lens-optics-card" className="inner-card flex flex-col gap-2.5 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span
            className={`h-2 w-2 rounded-full ${
              active ? 'bg-[var(--accent)] shadow-[0_0_8px_var(--accent-glow)]' : 'bg-[#4B5563]'
            }`}
          />
          <span className="text-[10.5px] font-semibold text-[#F1F2EE]">
            Vintage Lens Edge Softness
          </span>
        </div>
        <button
          type="button"
          data-testid="noirfilm-lens-reset"
          onClick={() =>
            onChange({
              ...config,
              lensEdgeSoftness: defaults.lensEdgeSoftness,
              lensSharpRadius: defaults.lensSharpRadius
            })
          }
          className="rounded-full bg-[#1B1E24] px-2 py-0.5 text-[9px] text-[#9298A3] hover:text-[#F1F2EE]"
        >
          Sıfırla
        </button>
      </div>

      <NoirSlider
        label="Edge Softness"
        testId="noirfilm-lens-softness"
        value={config.lensEdgeSoftness}
        min={0}
        max={1}
        step={0.01}
        defaultValue={defaults.lensEdgeSoftness}
        onChange={(lensEdgeSoftness) => onChange({ ...config, lensEdgeSoftness })}
      />
      <NoirSlider
        label="Sharp Center Radius"
        testId="noirfilm-lens-radius"
        value={config.lensSharpRadius}
        min={0.3}
        max={0.85}
        step={0.01}
        defaultValue={defaults.lensSharpRadius}
        disabled={!active}
        onChange={(lensSharpRadius) => onChange({ ...config, lensSharpRadius })}
      />
    </div>
  )
}
