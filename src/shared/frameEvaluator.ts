/**
 * Tamamen deterministik, saf (pure) kare değerlendiricisi:
 * - Oynatma (`playing`), duraklatma (`paused`) ve scrub modlarının tamamında birebir
 *   aynı sonucu üretir.
 * - Her klip ve efekt bloğu kesin yarı-açık aralıkta aktiftir:
 *     `startTime <= masterTime && masterTime < endTime`
 * - Süre dışına çıkıldığı anda aktif efekt listesi anında boş/nötr döner;
 *   önceki kareden hiçbir mutable durum taşınmaz.
 */
import { dbToLinear, evaluateGainDbAt } from './audioAutomation'
import { defaultColorGrade, type ColorGrade } from './color'
import type { CreditConfig } from './credits'
import {
  evaluateEffectParamAt,
  type EffectClip,
  type EffectInstance,
  type EffectType
} from './effects'
import {
  defaultClipTransform,
  evaluateClipTransformAt,
  getOrderedAudioLanes,
  getOrderedVideoLanesAsc,
  isCreditClip,
  isFxLane,
  isLaneAudible,
  laneNumber,
  type ClipTransform,
  type LaneId,
  type LaneMap,
  type TimelineClip
} from './timeline'

export interface EvaluatedEffect {
  id: string
  effectType: EffectType
  name: string
  params: Record<string, number | string | boolean>
  source: 'clip' | 'fx-track'
}

export interface EvaluatedCreditLayer {
  clipId: string
  credit: CreditConfig
  localTime: number
  duration: number
  x: number
  y: number
}

export interface EvaluatedAudioClip {
  clipId: string
  mediaId: string
  lane: LaneId
  localTime: number
  gainDb: number
  linearGain: number
}

export interface EvaluatedFrameState {
  masterTime: number
  primaryClip: TimelineClip | null
  overlayClips: TimelineClip[]
  activeEffects: EvaluatedEffect[]
  hasActiveEffects: boolean
  grade: ColorGrade
  transform: ClipTransform
  creditLayers: EvaluatedCreditLayer[]
  audioClips: EvaluatedAudioClip[]
}

export interface FrameTimelineInput {
  clips: TimelineClip[]
  effectClips: EffectClip[]
  lanes: LaneMap
  fallbackGrade?: ColorGrade
}

/**
 * Kesin yarı-açık zaman aralığı: `start <= t && t < start + duration`.
 * Bitiş karesinde (`t === end`) veya 1ms öncesinde/sonrasında kesinlikle `false` döner.
 */
export function isActiveInHalfOpenRange(
  start: number,
  duration: number,
  masterTime: number
): boolean {
  if (!Number.isFinite(start) || !Number.isFinite(duration) || !Number.isFinite(masterTime)) {
    return false
  }
  if (duration <= 0) return false
  return masterTime >= start && masterTime < start + duration
}

function evaluateAllEffectParams(
  fx: Pick<EffectInstance, 'params' | 'keyframes' | 'id' | 'effectType' | 'name' | 'enabled' | 'order'>,
  localTime: number
): Record<string, number> {
  const out: Record<string, number> = {}
  const keys = new Set<string>(Object.keys(fx.params ?? {}))
  if (Array.isArray(fx.keyframes)) {
    for (const kf of fx.keyframes) keys.add(kf.param)
  }
  for (const key of keys) {
    out[key] = evaluateEffectParamAt(fx as EffectInstance, key, localTime)
  }
  return out
}

function evalClipEffects(clip: TimelineClip, masterTime: number): EvaluatedEffect[] {
  if (!Array.isArray(clip.effects) || clip.effects.length === 0) return []
  const localTime = Math.max(0, masterTime - clip.start)
  return clip.effects
    .filter((fx: EffectInstance) => fx.enabled)
    .slice()
    .sort((a, b) => a.order - b.order)
    .map((fx) => ({
      id: fx.id,
      effectType: fx.effectType,
      name: fx.name,
      params: evaluateAllEffectParams(fx, localTime),
      source: 'clip' as const
    }))
}

export function evaluateFrameState(
  timeline: FrameTimelineInput,
  masterTime: number
): EvaluatedFrameState {
  const safeT = Number.isFinite(masterTime) ? Math.max(0, masterTime) : 0
  const clips = timeline.clips ?? []
  const effectClips = timeline.effectClips ?? []
  const lanes = timeline.lanes ?? {}

  // 1. Aktif video & jenerik katmanları (alt -> üst kanal sırası)
  const orderedVideoLanes = getOrderedVideoLanesAsc(lanes, clips)
  const visualClips: TimelineClip[] = []
  const creditLayers: EvaluatedCreditLayer[] = []

  for (const laneId of orderedVideoLanes) {
    if (!isLaneAudible(lanes, laneId)) continue
    for (const c of clips) {
      if (c.lane !== laneId) continue
      if (!isActiveInHalfOpenRange(c.start, c.duration, safeT)) continue
      if (isCreditClip(c) && c.credit) {
        creditLayers.push({
          clipId: c.id,
          credit: c.credit,
          localTime: Math.max(0, safeT - c.start),
          duration: c.duration,
          x: typeof c.credit.x === 'number' && Number.isFinite(c.credit.x) ? c.credit.x : 0.5,
          y: typeof c.credit.y === 'number' && Number.isFinite(c.credit.y) ? c.credit.y : 0.5
        })
      } else {
        visualClips.push(c)
      }
    }
  }

  const primaryClip = visualClips[0] ?? null
  const overlayClips = visualClips.slice(1)

  // 2. Aktif efektler: önce primaryClip efektleri, ardından t anını kapsayan FX kanal blokları (alttan üste)
  const activeEffects: EvaluatedEffect[] = []
  if (primaryClip) {
    activeEffects.push(...evalClipEffects(primaryClip, safeT))
  }

  const activeFxBlocks = effectClips
    .filter((fx) => {
      if (!fx.enabled) return false
      if (!isLaneAudible(lanes, fx.trackId)) return false
      return isActiveInHalfOpenRange(fx.startTime, fx.duration, safeT)
    })
    .slice()
    .sort((a, b) => {
      const aFx = isFxLane(a.trackId) ? 1 : 0
      const bFx = isFxLane(b.trackId) ? 1 : 0
      if (aFx !== bFx) return aFx - bFx
      return laneNumber(a.trackId) - laneNumber(b.trackId)
    })

  for (const fx of activeFxBlocks) {
    const localTime = Math.max(0, safeT - fx.startTime)
    activeEffects.push({
      id: fx.id,
      effectType: fx.effectType,
      name: fx.name,
      params: evaluateAllEffectParams({ ...fx, order: 0 }, localTime),
      source: 'fx-track'
    })
  }

  // 3. Aktif ses klipleri ve saf keyframe kazanç hesabı
  const orderedAudioLanes = getOrderedAudioLanes(lanes, clips)
  const audioClips: EvaluatedAudioClip[] = []
  for (const laneId of orderedAudioLanes) {
    if (!isLaneAudible(lanes, laneId)) continue
    for (const c of clips) {
      if (c.lane !== laneId) continue
      if (!isActiveInHalfOpenRange(c.start, c.duration, safeT)) continue
      const localTime = Math.max(0, safeT - c.start)
      const kfDb =
        Array.isArray(c.volumeKeyframes) && c.volumeKeyframes.length > 0
          ? evaluateGainDbAt(c.volumeKeyframes, localTime)
          : 0
      const totalDb = (Number.isFinite(c.gainDb) ? c.gainDb : 0) + kfDb
      audioClips.push({
        clipId: c.id,
        mediaId: c.mediaId,
        lane: laneId,
        localTime,
        gainDb: totalDb,
        linearGain: dbToLinear(totalDb)
      })
    }
  }

  const grade = primaryClip?.grade ?? timeline.fallbackGrade ?? defaultColorGrade()
  const transform = primaryClip ? evaluateClipTransformAt(primaryClip, safeT) : defaultClipTransform()

  return {
    masterTime: safeT,
    primaryClip,
    overlayClips,
    activeEffects,
    hasActiveEffects: activeEffects.length > 0,
    grade,
    transform,
    creditLayers,
    audioClips
  }
}
