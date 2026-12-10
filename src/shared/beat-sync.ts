import type { EffectClip } from './effects'
import {
  clipEndExact,
  round3,
  type TimelineClip
} from './timeline'

export interface BeatEstimate {
  bpm: number
  beatIntervalSec: number
  confidence: number
}

/**
 * Ses transient zaman damgalarından baskın müzikal BPM değerini (60–180 BPM) tahmin eder.
 * Oktav katlarını (yarı/çift tempo) 60–180 BPM aralığına katlayarak medyan kümeleme yapar.
 */
export function estimateBpmFromTimestamps(
  timestamps: readonly number[]
): BeatEstimate | null {
  if (timestamps.length < 3) return null
  const sorted = timestamps
    .filter((t) => Number.isFinite(t))
    .slice()
    .sort((a, b) => a - b)

  const intervals: number[] = []
  for (let i = 1; i < sorted.length; i++) {
    let dt = sorted[i] - sorted[i - 1]
    if (dt < 0.15 || dt > 2.5) continue
    while (dt < 0.3333) dt *= 2
    while (dt > 1.0) dt *= 0.5
    if (dt >= 0.3333 && dt <= 1.0) intervals.push(dt)
  }
  if (intervals.length < 2) return null

  let bestCluster: number[] = []
  for (const cand of intervals) {
    const cluster = intervals.filter((v) => Math.abs(v - cand) / cand <= 0.08)
    if (cluster.length > bestCluster.length) bestCluster = cluster
  }
  if (bestCluster.length === 0) return null

  bestCluster.sort((a, b) => a - b)
  const mid = Math.floor(bestCluster.length / 2)
  const medianSec =
    bestCluster.length % 2 === 1
      ? bestCluster[mid]
      : (bestCluster[mid - 1] + bestCluster[mid]) / 2

  const bpm = Math.round(60 / medianSec)
  const confidence = Number((bestCluster.length / intervals.length).toFixed(2))
  return {
    bpm,
    beatIntervalSec: Number(medianSec.toFixed(4)),
    confidence
  }
}

/**
 * Seçili timeline kliplerini verilen ritim zamanlarında (saniye) böler.
 * Çok küçük (< 80ms) parçalar oluşturmaz; hız, `in` noktası, keyframe ve `linkedClipId` eşleşmesini korur.
 */
export function splitClipListAtTimes(
  clips: readonly TimelineClip[],
  targetClipIds: ReadonlySet<string>,
  cutTimes: readonly number[],
  lockedLanes: Record<string, boolean>,
  nextId: () => string
): { clips: TimelineClip[]; splitCount: number } {
  const sortedCuts = Array.from(
    new Set(cutTimes.filter((t) => Number.isFinite(t)).map((t) => round3(t)))
  ).sort((a, b) => a - b)

  if (sortedCuts.length === 0 || targetClipIds.size === 0) {
    return { clips: clips.slice(), splitCount: 0 }
  }

  let current = clips.slice()
  const activeIds = new Set(targetClipIds)
  let splitCount = 0

  for (const t of sortedCuts) {
    const targets = current.filter(
      (c) =>
        activeIds.has(c.id) &&
        !lockedLanes[c.lane] &&
        t > c.start + 0.08 &&
        t < clipEndExact(c) - 0.08
    )
    if (targets.length === 0) continue

    const targetSet = new Set(targets.map((c) => c.id))
    const rightIdMap = new Map<string, string>()
    for (const c of targets) {
      const rid = nextId()
      rightIdMap.set(c.id, rid)
      activeIds.add(rid)
    }

    current = current.flatMap((c) => {
      if (!targetSet.has(c.id)) return [c]
      const leftDur = round3(t - c.start)
      const rightDur = round3(clipEndExact(c) - t)
      const spd = Math.max(0.25, Math.min(4.0, (c.speed ?? 100) / 100))
      const leftKfs = c.keyframes
        ? c.keyframes.filter((k) => k.time <= leftDur).map((k) => ({ ...k }))
        : undefined
      const rightKfs = c.keyframes
        ? c.keyframes
            .filter((k) => k.time > leftDur)
            .map((k) => ({ ...k, time: round3(k.time - leftDur) }))
        : undefined
      const rightLinkedId =
        c.linkedClipId && rightIdMap.has(c.linkedClipId) ? rightIdMap.get(c.linkedClipId)! : null

      const left: TimelineClip = {
        ...c,
        duration: leftDur,
        fadeIn: Math.min(c.fadeIn, leftDur),
        fadeOut: 0,
        keyframes: leftKfs
      }
      const right: TimelineClip = {
        ...c,
        id: rightIdMap.get(c.id)!,
        start: t,
        in: round3(c.in + leftDur * spd),
        duration: rightDur,
        fadeIn: 0,
        fadeOut: Math.min(c.fadeOut, rightDur),
        linkedClipId: rightLinkedId,
        keyframes: rightKfs
      }
      splitCount++
      return [left, right]
    })
  }

  return { clips: current, splitCount }
}

/**
 * Seçili `EffectClip` bloklarını (FX1) verilen ritim zamanlarında böler.
 */
export function splitEffectClipsAtTimes(
  effectClips: readonly EffectClip[],
  targetIds: ReadonlySet<string>,
  cutTimes: readonly number[],
  nextId: () => string
): { effectClips: EffectClip[]; splitCount: number } {
  const sortedCuts = Array.from(
    new Set(cutTimes.filter((t) => Number.isFinite(t)).map((t) => round3(t)))
  ).sort((a, b) => a - b)

  if (sortedCuts.length === 0 || targetIds.size === 0) {
    return { effectClips: effectClips.slice(), splitCount: 0 }
  }

  let current = effectClips.slice()
  const activeIds = new Set(targetIds)
  let splitCount = 0

  for (const t of sortedCuts) {
    current = current.flatMap((ec) => {
      if (!activeIds.has(ec.id) || t <= ec.startTime + 0.08 || t >= ec.startTime + ec.duration - 0.08) {
        return [ec]
      }
      const leftDur = round3(t - ec.startTime)
      const rightDur = round3(ec.startTime + ec.duration - t)
      const rid = nextId()
      activeIds.add(rid)
      const leftKfs = ec.keyframes
        ? ec.keyframes.filter((k) => k.time <= leftDur).map((k) => ({ ...k }))
        : undefined
      const rightKfs = ec.keyframes
        ? ec.keyframes
            .filter((k) => k.time > leftDur)
            .map((k) => ({ ...k, time: round3(k.time - leftDur) }))
        : undefined

      const left: EffectClip = {
        ...ec,
        duration: leftDur,
        params: { ...ec.params },
        keyframes: leftKfs
      }
      const right: EffectClip = {
        ...ec,
        id: rid,
        startTime: t,
        duration: rightDur,
        params: { ...ec.params },
        keyframes: rightKfs
      }
      splitCount++
      return [left, right]
    })
  }

  return { effectClips: current, splitCount }
}
