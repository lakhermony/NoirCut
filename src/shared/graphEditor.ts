/**
 * Görsel Keyframe & Hız Eğrisi (Graph Editor) — Saf Matematik & Kanal Adaptörü.
 *
 * Timeline klip elmas noktaları, Bezier/Ease eğrisi SVG yolu üretimi ve
 * Transform / Speed Ramp / Volume keyframe okuma-yazma işlemlerini tek merkezde toplar.
 */
import type { VolumeKeyframe, VolumeKeyframeEasing } from './audioAutomation'
import {
  MAX_DB,
  MIN_DB,
  getClipVolumeKeyframes,
  round3,
  type GainKeyframe,
  type KeyframeEasing,
  type SpeedRampPoint,
  type TimelineClip,
  type TransformKeyframe,
  type TransformParam
} from './timeline'

export type GraphChannelId =
  | 'speed'
  | 'scale'
  | 'posX'
  | 'posY'
  | 'rotation'
  | 'opacity'
  | 'volume'

export type GraphEasing = 'linear' | 'easeInOut' | 'hold'

export interface GraphPoint {
  id: string
  /** Klibin başlangıcından itibaren yerel zaman (saniye, 0 <= time <= clip.duration) */
  time: number
  /** Kanal birimine göre sayısal değer */
  value: number
  /** Sonraki noktaya geçiş eğrisi */
  easing: GraphEasing
}

export interface GraphChannelMeta {
  id: GraphChannelId
  label: string
  shortLabel: string
  unit: string
  min: number
  max: number
  defaultValue: number
  referenceValue: number
  step: number
  color: string
  supportsHold: boolean
}

export const GRAPH_CHANNELS: ReadonlyArray<GraphChannelMeta> = [
  {
    id: 'speed',
    label: 'Hız Eğrisi (Speed Ramp)',
    shortLabel: 'Hız',
    unit: '%',
    min: 25,
    max: 400,
    defaultValue: 100,
    referenceValue: 100,
    step: 5,
    color: '#FB7185',
    supportsHold: false
  },
  {
    id: 'scale',
    label: 'Yakınlaştırma (Scale)',
    shortLabel: 'Scale',
    unit: '%',
    min: 10,
    max: 400,
    defaultValue: 100,
    referenceValue: 100,
    step: 1,
    color: '#B7E36A',
    supportsHold: false
  },
  {
    id: 'posX',
    label: 'Konum X',
    shortLabel: 'Pos X',
    unit: '%',
    min: -100,
    max: 100,
    defaultValue: 0,
    referenceValue: 0,
    step: 1,
    color: '#34D399',
    supportsHold: false
  },
  {
    id: 'posY',
    label: 'Konum Y',
    shortLabel: 'Pos Y',
    unit: '%',
    min: -100,
    max: 100,
    defaultValue: 0,
    referenceValue: 0,
    step: 1,
    color: '#2DD4BF',
    supportsHold: false
  },
  {
    id: 'rotation',
    label: 'Döndürme (Rotation)',
    shortLabel: 'Rot',
    unit: '°',
    min: -180,
    max: 180,
    defaultValue: 0,
    referenceValue: 0,
    step: 1,
    color: '#A78BFA',
    supportsHold: false
  },
  {
    id: 'opacity',
    label: 'Saydamlık (Opacity)',
    shortLabel: 'Opacity',
    unit: '%',
    min: 0,
    max: 100,
    defaultValue: 100,
    referenceValue: 100,
    step: 1,
    color: '#F59E0B',
    supportsHold: false
  },
  {
    id: 'volume',
    label: 'Ses Seviyesi (Volume)',
    shortLabel: 'Ses',
    unit: 'dB',
    min: MIN_DB,
    max: MAX_DB,
    defaultValue: 0,
    referenceValue: 0,
    step: 0.5,
    color: '#38BDF8',
    supportsHold: true
  }
]

const CHANNEL_MAP = new Map<GraphChannelId, GraphChannelMeta>(
  GRAPH_CHANNELS.map((c) => [c.id, c])
)

export function getGraphChannelMeta(channel: GraphChannelId): GraphChannelMeta {
  return CHANNEL_MAP.get(channel) ?? GRAPH_CHANNELS[0]
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function isTransformChannel(ch: GraphChannelId): ch is TransformParam {
  return ch === 'scale' || ch === 'posX' || ch === 'posY' || ch === 'rotation' || ch === 'opacity'
}

export function getClipChannelDefaultValue(clip: TimelineClip, channel: GraphChannelId): number {
  const meta = getGraphChannelMeta(channel)
  if (channel === 'speed') return clamp(clip.speed ?? 100, meta.min, meta.max)
  if (channel === 'volume') return clamp(clip.gainDb ?? 0, meta.min, meta.max)
  const tf = clip.transform
  if (!tf) return meta.defaultValue
  return clamp(tf[channel] ?? meta.defaultValue, meta.min, meta.max)
}

export function extractClipGraphPoints(
  clip: TimelineClip | null | undefined,
  channel: GraphChannelId
): GraphPoint[] {
  if (!clip) return []
  if (channel === 'speed') {
    const ramp = clip.speedRamp ?? []
    return [...ramp]
      .sort((a, b) => a.time - b.time)
      .map((p) => ({
        id: p.id,
        time: p.time,
        value: p.speed,
        easing: 'easeInOut' as const
      }))
  }
  if (channel === 'volume') {
    return [...getClipVolumeKeyframes(clip)]
      .sort((a, b) => a.timeSec - b.timeSec)
      .map((k) => ({
        id: k.id,
        time: k.timeSec,
        value: k.gainDb,
        easing: k.easing
      }))
  }
  const fallback: GraphEasing = clip.keyframeEasing === 'linear' ? 'linear' : 'easeInOut'
  return [...(clip.keyframes ?? [])]
    .filter((k) => k.param === channel)
    .sort((a, b) => a.time - b.time)
    .map((k) => ({
      id: k.id,
      time: k.time,
      value: k.value,
      easing: k.easing ? (k.easing === 'linear' ? 'linear' : 'easeInOut') : fallback
    }))
}

export function applyClipGraphPoints(
  clip: TimelineClip,
  channel: GraphChannelId,
  points: GraphPoint[]
): Partial<TimelineClip> {
  const meta = getGraphChannelMeta(channel)
  const dur = Math.max(0.05, clip.duration)
  const sorted = [...points]
    .map((p) => ({
      ...p,
      time: round3(clamp(p.time, 0, dur)),
      value:
        channel === 'volume'
          ? Number(clamp(p.value, meta.min, meta.max).toFixed(1))
          : Math.round(clamp(p.value, meta.min, meta.max))
    }))
    .sort((a, b) => a.time - b.time)

  if (channel === 'speed') {
    const nextRamp: SpeedRampPoint[] = sorted.map((p) => ({
      id: p.id,
      time: p.time,
      speed: p.value
    }))
    return { speedRamp: nextRamp.length > 0 ? nextRamp : undefined }
  }

  if (channel === 'volume') {
    const vkfs: VolumeKeyframe[] = sorted.map((p) => ({
      id: p.id,
      timeSec: p.time,
      gainDb: p.value,
      easing: (p.easing as VolumeKeyframeEasing) ?? 'linear'
    }))
    const gkfs: GainKeyframe[] = vkfs.map((k) => ({
      id: k.id,
      time: k.timeSec,
      db: k.gainDb
    }))
    return {
      volumeKeyframes: vkfs.length > 0 ? vkfs : undefined,
      gainKeyframes: gkfs.length > 0 ? gkfs : undefined
    }
  }

  if (isTransformChannel(channel)) {
    const nextParamKfs: TransformKeyframe[] = sorted.map((p) => ({
      id: p.id,
      param: channel,
      time: p.time,
      value: p.value,
      easing: (p.easing === 'linear' ? 'linear' : 'ease-in-out') as KeyframeEasing
    }))
    const otherKfs = (clip.keyframes ?? []).filter((k) => k.param !== channel)
    const merged = [...otherKfs, ...nextParamKfs]
    return { keyframes: merged.length > 0 ? merged : undefined }
  }

  return {}
}

/**
 * Verilen yerel zamandaki eğri değerini hesaplar (Linear / Bezier Ease In-Out / Hold).
 */
export function evaluateGraphCurveAt(
  points: GraphPoint[],
  time: number,
  defaultValue: number
): number {
  if (points.length === 0) return defaultValue
  const sorted = [...points].sort((a, b) => a.time - b.time)
  if (time <= sorted[0].time) return sorted[0].value
  const last = sorted[sorted.length - 1]
  if (time >= last.time) return last.value

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]
    const b = sorted[i + 1]
    if (time >= a.time && time <= b.time) {
      const span = Math.max(1e-6, b.time - a.time)
      const u = clamp((time - a.time) / span, 0, 1)
      if (a.easing === 'hold') return a.value
      if (a.easing === 'easeInOut') {
        const factor = 0.5 * (1 - Math.cos(Math.PI * u))
        return a.value + (b.value - a.value) * factor
      }
      return a.value + (b.value - a.value) * u
    }
  }
  return last.value
}

/**
 * Graph Editor ve klip üstü eğri çizimi için SVG path (`d`) üretir.
 */
export function buildGraphSvgPath(
  points: GraphPoint[],
  defaultValue: number,
  duration: number,
  width: number,
  height: number,
  minVal: number,
  maxVal: number,
  padX = 0,
  padY = 6
): string {
  const dur = Math.max(0.05, duration)
  const usableW = Math.max(4, width - padX * 2)
  const usableH = Math.max(4, height - padY * 2)
  const span = Math.max(1e-6, maxVal - minVal)
  const toX = (t: number) => padX + clamp(t / dur, 0, 1) * usableW
  const toY = (v: number) => padY + (1 - clamp((v - minVal) / span, 0, 1)) * usableH

  if (points.length === 0) {
    const y = toY(defaultValue)
    return `M ${padX.toFixed(1)} ${y.toFixed(1)} L ${(padX + usableW).toFixed(1)} ${y.toFixed(1)}`
  }

  const sorted = [...points].sort((a, b) => a.time - b.time)
  const cmds: string[] = []
  const firstY = toY(sorted[0].value)
  cmds.push(`M ${padX.toFixed(1)} ${firstY.toFixed(1)}`)
  if (sorted[0].time > 0.001) {
    cmds.push(`L ${toX(sorted[0].time).toFixed(1)} ${firstY.toFixed(1)}`)
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]
    const b = sorted[i + 1]
    const x0 = toX(a.time)
    const y0 = toY(a.value)
    const x1 = toX(b.time)
    const y1 = toY(b.value)
    if (a.easing === 'hold') {
      cmds.push(`L ${x1.toFixed(1)} ${y0.toFixed(1)}`)
      cmds.push(`L ${x1.toFixed(1)} ${y1.toFixed(1)}`)
    } else if (a.easing === 'easeInOut' && x1 - x0 > 4) {
      const steps = Math.min(20, Math.max(6, Math.round((x1 - x0) / 6)))
      for (let s = 1; s <= steps; s++) {
        const u = s / steps
        const factor = 0.5 * (1 - Math.cos(Math.PI * u))
        const px = x0 + (x1 - x0) * u
        const py = toY(a.value + (b.value - a.value) * factor)
        cmds.push(`L ${px.toFixed(1)} ${py.toFixed(1)}`)
      }
    } else {
      cmds.push(`L ${x1.toFixed(1)} ${y1.toFixed(1)}`)
    }
  }

  const last = sorted[sorted.length - 1]
  if (last.time < dur - 0.001) {
    cmds.push(`L ${(padX + usableW).toFixed(1)} ${toY(last.value).toFixed(1)}`)
  }
  return cmds.join(' ')
}

export interface ClipDiamondCluster {
  time: number
  channels: GraphChannelId[]
  count: number
}

/**
 * Bir klipteki tüm Transform, Speed Ramp ve Volume keyframe zamanlarını
 * küçük toleransla (`toleranceSec`) elmas kümeleri halinde gruplar.
 */
export function collectAllClipDiamondMarkers(
  clip: TimelineClip | null | undefined,
  toleranceSec = 0.03
): ClipDiamondCluster[] {
  if (!clip) return []
  const raw: Array<{ time: number; channel: GraphChannelId }> = []
  for (const kf of clip.keyframes ?? []) {
    raw.push({ time: kf.time, channel: kf.param })
  }
  for (const pt of clip.speedRamp ?? []) {
    raw.push({ time: pt.time, channel: 'speed' })
  }
  for (const vkf of getClipVolumeKeyframes(clip)) {
    raw.push({ time: vkf.timeSec, channel: 'volume' })
  }
  raw.sort((a, b) => a.time - b.time)

  const clusters: ClipDiamondCluster[] = []
  for (const item of raw) {
    const prev = clusters[clusters.length - 1]
    if (prev && Math.abs(item.time - prev.time) <= toleranceSec) {
      if (!prev.channels.includes(item.channel)) {
        prev.channels.push(item.channel)
      }
      prev.count++
    } else {
      clusters.push({ time: item.time, channels: [item.channel], count: 1 })
    }
  }
  return clusters
}
