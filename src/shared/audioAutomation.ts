/**
 * Saf ses otomasyonu matematiği, Volume Keyframe interpolasyonu/bölme ve AudioFxRack şeması.
 */

export type VolumeKeyframeEasing = 'linear' | 'easeInOut' | 'hold'

export interface VolumeKeyframe {
  id: string
  /** Klip başlangıcına göre bağıl saniye (>= 0) */
  timeSec: number
  /** Ses seviyesi (-60 .. +12 dB; <= -60 tam sessizlik) */
  gainDb: number
  easing: VolumeKeyframeEasing
}

export type AudioIrPreset = 'small_room' | 'dark_corridor' | 'concrete_hall' | 'cinema_plate'

export interface AudioEqConfig {
  enabled: boolean
  highPassHz: number // 20..500
  lowPassHz: number // 800..20000
  lowGainDb: number // -12..12
  midFreqHz: number // 250..4000
  midGainDb: number // -12..12
  midQ: number // 0.5..4
  highGainDb: number // -12..12
}

export interface AudioCompressorConfig {
  enabled: boolean
  thresholdDb: number // -40..0
  ratio: number // 1..20
  attackMs: number // 1..100
  releaseMs: number // 20..1000
  makeupDb: number // 0..12
}

export interface AudioReverbConfig {
  enabled: boolean
  irPreset: AudioIrPreset
  wetMix: number // 0..1
  preDelayMs: number // 0..80
}

export interface AudioFxRack {
  eq: AudioEqConfig
  compressor: AudioCompressorConfig
  reverb: AudioReverbConfig
}

export const MIN_GAIN_DB = -60
export const MAX_GAIN_DB = 12

export function clampGainDb(db: number): number {
  if (!Number.isFinite(db)) return 0
  return Math.max(MIN_GAIN_DB, Math.min(MAX_GAIN_DB, db))
}

export function dbToLinear(db: number): number {
  if (!Number.isFinite(db) || db <= MIN_GAIN_DB) return 0
  return Math.pow(10, Math.min(MAX_GAIN_DB, db) / 20)
}

export function linearToDb(val: number): number {
  if (!Number.isFinite(val) || val <= 0) return MIN_GAIN_DB
  const db = 20 * Math.log10(val)
  return clampGainDb(db)
}

export function defaultAudioFxRack(): AudioFxRack {
  return {
    eq: {
      enabled: false,
      highPassHz: 20,
      lowPassHz: 20000,
      lowGainDb: 0,
      midFreqHz: 1000,
      midGainDb: 0,
      midQ: 1.0,
      highGainDb: 0
    },
    compressor: {
      enabled: false,
      thresholdDb: -18,
      ratio: 3,
      attackMs: 12,
      releaseMs: 180,
      makeupDb: 0
    },
    reverb: {
      enabled: false,
      irPreset: 'small_room',
      wetMix: 0.25,
      preDelayMs: 12
    }
  }
}

export function normalizeAudioFxRack(partial?: Partial<AudioFxRack> | null): AudioFxRack {
  const def = defaultAudioFxRack()
  if (!partial) return def
  return {
    eq: { ...def.eq, ...(partial.eq ?? {}) },
    compressor: { ...def.compressor, ...(partial.compressor ?? {}) },
    reverb: { ...def.reverb, ...(partial.reverb ?? {}) }
  }
}

export interface AudioRackPresetEntry {
  id: 'clean-dialogue' | 'behind-wall' | 'dark-corridor' | 'wide-hall'
  label: string
  description: string
  rack: AudioFxRack
}

export const AUDIO_RACK_PRESETS: AudioRackPresetEntry[] = [
  {
    id: 'clean-dialogue',
    label: 'Temiz Diyalog',
    description: '85 Hz HPF, net orta vokal ve dengeli sıkıştırma',
    rack: {
      eq: {
        enabled: true,
        highPassHz: 85,
        lowPassHz: 16500,
        lowGainDb: -1.5,
        midFreqHz: 2400,
        midGainDb: 2.5,
        midQ: 1.1,
        highGainDb: 1.5
      },
      compressor: {
        enabled: true,
        thresholdDb: -18,
        ratio: 3.5,
        attackMs: 8,
        releaseMs: 140,
        makeupDb: 3
      },
      reverb: {
        enabled: false,
        irPreset: 'small_room',
        wetMix: 0.08,
        preDelayMs: 8
      }
    }
  },
  {
    id: 'behind-wall',
    label: 'Duvar Arkası',
    description: 'Boğuk LPF kesimi ve oda derinliği',
    rack: {
      eq: {
        enabled: true,
        highPassHz: 60,
        lowPassHz: 950,
        lowGainDb: 4.5,
        midFreqHz: 420,
        midGainDb: -3,
        midQ: 1.2,
        highGainDb: -10
      },
      compressor: {
        enabled: false,
        thresholdDb: -18,
        ratio: 3,
        attackMs: 12,
        releaseMs: 180,
        makeupDb: 0
      },
      reverb: {
        enabled: true,
        irPreset: 'small_room',
        wetMix: 0.22,
        preDelayMs: 6
      }
    }
  },
  {
    id: 'dark-corridor',
    label: 'Karanlık Koridor',
    description: 'Gerilim atmosferi için koyu orta-yüksek yankı',
    rack: {
      eq: {
        enabled: true,
        highPassHz: 110,
        lowPassHz: 9000,
        lowGainDb: 1.5,
        midFreqHz: 900,
        midGainDb: 1.5,
        midQ: 0.9,
        highGainDb: -3
      },
      compressor: {
        enabled: true,
        thresholdDb: -20,
        ratio: 2.5,
        attackMs: 15,
        releaseMs: 240,
        makeupDb: 1.5
      },
      reverb: {
        enabled: true,
        irPreset: 'dark_corridor',
        wetMix: 0.45,
        preDelayMs: 24
      }
    }
  },
  {
    id: 'wide-hall',
    label: 'Geniş Salon',
    description: 'Geniş konser / taş salon akustik yansıması',
    rack: {
      eq: {
        enabled: true,
        highPassHz: 70,
        lowPassHz: 18000,
        lowGainDb: 1,
        midFreqHz: 1200,
        midGainDb: 0,
        midQ: 1.0,
        highGainDb: 2
      },
      compressor: {
        enabled: true,
        thresholdDb: -16,
        ratio: 2.2,
        attackMs: 18,
        releaseMs: 280,
        makeupDb: 1
      },
      reverb: {
        enabled: true,
        irPreset: 'concrete_hall',
        wetMix: 0.58,
        preDelayMs: 36
      }
    }
  }
]

export function sortVolumeKeyframes(keyframes: VolumeKeyframe[]): VolumeKeyframe[] {
  return [...keyframes].sort((a, b) => a.timeSec - b.timeSec)
}

export function evaluateGainDbAt(
  keyframes: VolumeKeyframe[] | undefined,
  timeSec: number,
  fallbackDb = 0
): number {
  if (!keyframes || keyframes.length === 0) return clampGainDb(fallbackDb)
  const sorted = sortVolumeKeyframes(keyframes)
  if (timeSec <= sorted[0].timeSec) return clampGainDb(sorted[0].gainDb)
  const last = sorted[sorted.length - 1]
  if (timeSec >= last.timeSec) return clampGainDb(last.gainDb)

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]
    const b = sorted[i + 1]
    if (timeSec >= a.timeSec && timeSec <= b.timeSec) {
      const span = b.timeSec - a.timeSec
      if (span <= 1e-6 || a.easing === 'hold') {
        return clampGainDb(a.gainDb)
      }
      const u = Math.max(0, Math.min(1, (timeSec - a.timeSec) / span))
      const factor = a.easing === 'easeInOut' ? 0.5 * (1 - Math.cos(Math.PI * u)) : u
      return clampGainDb(a.gainDb + (b.gainDb - a.gainDb) * factor)
    }
  }
  return clampGainDb(fallbackDb)
}

export function splitKeyframesAt(
  keyframes: VolumeKeyframe[] | undefined,
  splitTimeSec: number,
  fallbackDb = 0
): { left: VolumeKeyframe[]; right: VolumeKeyframe[] } {
  if (!keyframes || keyframes.length === 0) {
    return { left: [], right: [] }
  }
  const sorted = sortVolumeKeyframes(keyframes)
  const cutDb = Number(evaluateGainDbAt(sorted, splitTimeSec, fallbackDb).toFixed(2))
  const leftRaw = sorted.filter((k) => k.timeSec < splitTimeSec - 1e-4)
  const rightRaw = sorted.filter((k) => k.timeSec > splitTimeSec + 1e-4)

  const prevBeforeCut = leftRaw.length > 0 ? leftRaw[leftRaw.length - 1] : undefined
  const boundaryEasing: VolumeKeyframeEasing = prevBeforeCut?.easing ?? 'linear'

  const left: VolumeKeyframe[] = [
    ...leftRaw,
    {
      id: `vkf_split_l_${Math.round(splitTimeSec * 1000)}`,
      timeSec: Number(splitTimeSec.toFixed(4)),
      gainDb: cutDb,
      easing: boundaryEasing
    }
  ]

  const right: VolumeKeyframe[] = [
    {
      id: `vkf_split_r_${Math.round(splitTimeSec * 1000)}`,
      timeSec: 0,
      gainDb: cutDb,
      easing: boundaryEasing
    },
    ...rightRaw.map((k) => ({
      ...k,
      timeSec: Number((k.timeSec - splitTimeSec).toFixed(4))
    }))
  ]

  return { left, right }
}

export function trimKeyframesToRange(
  keyframes: VolumeKeyframe[] | undefined,
  trimStartDeltaSec: number,
  newDurationSec: number,
  fallbackDb = 0
): VolumeKeyframe[] {
  if (!keyframes || keyframes.length === 0) return []
  const sorted = sortVolumeKeyframes(keyframes)
  const dur = Math.max(0.05, newDurationSec)
  const delta = Math.max(0, trimStartDeltaSec)

  const shifted = sorted
    .map((k) => ({
      ...k,
      timeSec: Number((k.timeSec - delta).toFixed(4))
    }))
    .filter((k) => k.timeSec >= -1e-4 && k.timeSec <= dur + 1e-4)
    .map((k) => ({
      ...k,
      timeSec: Math.max(0, Math.min(dur, k.timeSec))
    }))

  if (delta > 1e-4 && (shifted.length === 0 || shifted[0].timeSec > 1e-3)) {
    const startDb = Number(evaluateGainDbAt(sorted, delta, fallbackDb).toFixed(2))
    shifted.unshift({
      id: `vkf_trim_l_${Date.now().toString(36)}`,
      timeSec: 0,
      gainDb: startDb,
      easing: 'linear'
    })
  }

  const endOrigTime = delta + dur
  if (shifted.length === 0 || shifted[shifted.length - 1].timeSec < dur - 1e-3) {
    const lastOrig = sorted[sorted.length - 1]
    if (lastOrig && lastOrig.timeSec > endOrigTime + 1e-4) {
      const endDb = Number(evaluateGainDbAt(sorted, endOrigTime, fallbackDb).toFixed(2))
      shifted.push({
        id: `vkf_trim_r_${Date.now().toString(36)}`,
        timeSec: Number(dur.toFixed(4)),
        gainDb: endDb,
        easing: 'linear'
      })
    }
  }

  return sortVolumeKeyframes(shifted)
}
