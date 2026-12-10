import {
  defaultNoirOptics,
  type NoirOpticsConfig
} from '../../../../shared/noirfilm'
import { NoirSlider } from './NoirControls'

export default function BleachBypassPanel({
  config,
  onChange
}: {
  config: NoirOpticsConfig
  onChange: (next: NoirOpticsConfig) => void
}) {
  const defaults = defaultNoirOptics()
  const active = config.bleachBypass > 0.005

  return (
    <div data-testid="noirfilm-bleach-bypass-card" className="inner-card flex flex-col gap-2.5 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span
            className={`h-2 w-2 rounded-full ${
              active ? 'bg-[#D1D5DB] shadow-[0_0_8px_rgba(209,213,219,0.6)]' : 'bg-[#4B5563]'
            }`}
          />
          <span className="text-[10.5px] font-semibold text-[#F1F2EE]">
            Bleach Bypass (Silver Retention)
          </span>
        </div>
        <button
          type="button"
          data-testid="noirfilm-bleach-reset"
          onClick={() =>
            onChange({
              ...config,
              bleachBypass: defaults.bleachBypass,
              bleachContrast: defaults.bleachContrast
            })
          }
          className="rounded-full bg-[#1B1E24] px-2 py-0.5 text-[9px] text-[#9298A3] hover:text-[#F1F2EE]"
        >
          Sıfırla
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <NoirSlider
          label="Bleach Bypass"
          testId="noirfilm-bleach-amount"
          value={config.bleachBypass}
          min={0}
          max={1}
          step={0.01}
          defaultValue={defaults.bleachBypass}
          onChange={(bleachBypass) => onChange({ ...config, bleachBypass })}
        />
        <NoirSlider
          label="Silver Contrast"
          testId="noirfilm-bleach-contrast"
          value={config.bleachContrast}
          min={0}
          max={1}
          step={0.01}
          defaultValue={defaults.bleachContrast}
          disabled={!active}
          onChange={(bleachContrast) => onChange({ ...config, bleachContrast })}
        />
      </div>
    </div>
  )
}
