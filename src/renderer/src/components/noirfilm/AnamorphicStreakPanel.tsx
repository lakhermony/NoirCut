import {
  defaultNoirOptics,
  type AnamorphicTint,
  type NoirOpticsConfig
} from '../../../../shared/noirfilm'
import { NoirColorSwatchInput, NoirSlider } from './NoirControls'

const TINT_PRESET_BTNS: Array<{ id: AnamorphicTint; label: string; color: string }> = [
  { id: 'cyan', label: 'Cyan', color: '#3FB8FF' },
  { id: 'amber', label: 'Amber', color: '#FFB347' },
  { id: 'neutral', label: 'Neutral', color: '#FFFFFF' }
]

export default function AnamorphicStreakPanel({
  config,
  onChange
}: {
  config: NoirOpticsConfig
  onChange: (next: NoirOpticsConfig) => void
}) {
  const defaults = defaultNoirOptics()
  const active = config.anamorphicIntensity > 0.005

  const swatchHex =
    config.anamorphicTint === 'cyan'
      ? '#3FB8FF'
      : config.anamorphicTint === 'amber'
        ? '#FFB347'
        : config.anamorphicTint === 'neutral'
          ? '#FFFFFF'
          : config.anamorphicTint

  return (
    <div data-testid="noirfilm-anamorphic-card" className="inner-card flex flex-col gap-2.5 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: active ? swatchHex : '#4B5563' }}
          />
          <span className="text-[10.5px] font-semibold text-[#F1F2EE]">
            Anamorphic Horizontal Streak
          </span>
        </div>
        <button
          type="button"
          data-testid="noirfilm-anamorphic-reset"
          onClick={() =>
            onChange({
              ...config,
              anamorphicIntensity: defaults.anamorphicIntensity,
              anamorphicThreshold: defaults.anamorphicThreshold,
              anamorphicLength: defaults.anamorphicLength,
              anamorphicTint: defaults.anamorphicTint
            })
          }
          className="rounded-full bg-[#1B1E24] px-2 py-0.5 text-[9px] text-[#9298A3] hover:text-[#F1F2EE]"
        >
          Sıfırla
        </button>
      </div>

      <NoirSlider
        label="Streak Intensity"
        testId="noirfilm-anamorphic-intensity"
        value={config.anamorphicIntensity}
        min={0}
        max={1}
        step={0.01}
        defaultValue={defaults.anamorphicIntensity}
        onChange={(anamorphicIntensity) => onChange({ ...config, anamorphicIntensity })}
      />
      <NoirSlider
        label="Threshold"
        testId="noirfilm-anamorphic-threshold"
        value={config.anamorphicThreshold}
        min={0.5}
        max={1}
        step={0.01}
        defaultValue={defaults.anamorphicThreshold}
        disabled={!active}
        onChange={(anamorphicThreshold) => onChange({ ...config, anamorphicThreshold })}
      />
      <NoirSlider
        label="Streak Length"
        testId="noirfilm-anamorphic-length"
        value={config.anamorphicLength}
        min={0}
        max={1}
        step={0.01}
        defaultValue={defaults.anamorphicLength}
        disabled={!active}
        onChange={(anamorphicLength) => onChange({ ...config, anamorphicLength })}
      />

      <div className={`space-y-1.5 ${!active ? 'pointer-events-none opacity-40' : ''}`}>
        <div className="flex items-center justify-between text-[9.5px] text-[#9298A3]">
          <span>Streak Tint Preset</span>
          <div className="flex items-center gap-1">
            {TINT_PRESET_BTNS.map((p) => {
              const selected =
                config.anamorphicTint.toLowerCase() === String(p.id).toLowerCase()
              return (
                <button
                  key={String(p.id)}
                  type="button"
                  onClick={() => onChange({ ...config, anamorphicTint: p.id })}
                  className={`rounded-full px-2 py-0.5 text-[9px] font-medium transition ${
                    selected
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'bg-[#1B1E24] text-[#9298A3] hover:text-[#F1F2EE]'
                  }`}
                >
                  {p.label}
                </button>
              )
            })}
          </div>
        </div>
        <NoirColorSwatchInput
          label="Custom Hex Tint"
          value={swatchHex}
          presets={['#4DA6FF', '#3FB8FF', '#FFB347', '#FFFFFF']}
          disabled={!active}
          onChange={(hex) => onChange({ ...config, anamorphicTint: hex })}
        />
      </div>
    </div>
  )
}
