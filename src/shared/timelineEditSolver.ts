/**
 * Saf Kısıt Çözücü (Timeline Edit Solver):
 * Slip (Y), Slide (U), Ripple Delete (Shift+Delete) ve J-Cut / L-Cut (Alt+Trim & Shift+J/L)
 * hesaplamalarını UI state'ini mutasyona uğratmadan deterministik olarak çözer.
 */
import { trimKeyframesToRange, type VolumeKeyframe } from './audioAutomation'
import {
  getClipVolumeKeyframes,
  getEffectiveLinkGroupId,
  isLaneSyncLocked,
  round3,
  type CaseMarker,
  type LaneId,
  type LaneMap,
  type SubtitleSegment,
  type TimelineClip
} from './timeline'

export interface SolverPreviewFrames {
  leftTimeSec: number
  rightTimeSec: number
  leftLabel: string
  rightLabel: string
  leftMediaId?: string
  rightMediaId?: string
}

export interface TimelineEditSolveResult {
  clips: TimelineClip[]
  markers: CaseMarker[]
  subtitles: SubtitleSegment[]
  appliedDelta: number
  hitHandleLimit: 'start' | 'end' | null
  previewFrames: SolverPreviewFrames | null
}

function snapToFrame(sec: number, fps: number): number {
  if (!Number.isFinite(sec)) return 0
  const safeFps = Math.max(1, fps)
  return Math.round(sec * safeFps) / safeFps
}

function getClipSpeed(c: TimelineClip): number {
  return Math.max(0.1, c.speed ?? 1)
}

function getSourceDur(
  c: TimelineClip,
  mediaDurations: Record<string, number>
): number {
  const d = mediaDurations[c.mediaId]
  return typeof d === 'number' && Number.isFinite(d) && d > 0 ? d : c.in + c.duration * getClipSpeed(c) + 3600
}

function isPartnerLinked(a: TimelineClip, b: TimelineClip): boolean {
  if (a.id === b.id) return false
  if (a.linkedClipId === b.id || b.linkedClipId === a.id) return true
  const ga = getEffectiveLinkGroupId(a)
  const gb = getEffectiveLinkGroupId(b)
  return Boolean(ga && gb && ga === gb)
}

function shiftVolumeKeyframesForSlip(
  clip: TimelineClip,
  deltaInSec: number
): VolumeKeyframe[] | undefined {
  const vkfs = getClipVolumeKeyframes(clip)
  if (vkfs.length === 0) return clip.volumeKeyframes
  const dur = Math.max(0.01, clip.duration)
  return vkfs
    .map((k) => ({
      ...k,
      timeSec: Number((k.timeSec - deltaInSec).toFixed(4))
    }))
    .filter((k) => k.timeSec >= 0 && k.timeSec <= dur)
}

function applyTrimToVolumeKeyframes(
  clip: TimelineClip,
  trimStartDelta: number,
  newDuration: number
): VolumeKeyframe[] | undefined {
  const vkfs = getClipVolumeKeyframes(clip)
  if (vkfs.length === 0) return clip.volumeKeyframes
  return trimKeyframesToRange(vkfs, trimStartDelta, newDuration, clip.gainDb)
}

/**
 * SLIP ARACI (Y):
 * Klibin timeline üzerindeki yeri (`start`) ve uzunluğu (`duration`) sabit kalır.
 * Yalnızca `in` değeri `-deltaSec` kadar kaydırılır ve `volumeKeyframes` aynı diyalog anına kilitli tutulur.
 */
export function solveSlipEdit(opts: {
  clips: TimelineClip[]
  lanes: LaneMap
  markers?: CaseMarker[]
  subtitles?: SubtitleSegment[]
  clipId: string
  deltaSec: number
  mediaDurations: Record<string, number>
  bypassLink?: boolean
  fps?: number
}): TimelineEditSolveResult {
  const fps = Math.max(1, opts.fps ?? 30)
  const markers = opts.markers ?? []
  const subtitles = opts.subtitles ?? []
  const target = opts.clips.find((c) => c.id === opts.clipId)
  if (!target || opts.lanes[target.lane]?.locked) {
    return { clips: opts.clips, markers, subtitles, appliedDelta: 0, hitHandleLimit: null, previewFrames: null }
  }

  const targets = opts.clips.filter((c) => {
    if (c.id === target.id) return true
    if (opts.bypassLink) return false
    return isPartnerLinked(target, c) && !opts.lanes[c.lane]?.locked
  })

  const spdTarget = getClipSpeed(target)
  const rawDeltaIn = -snapToFrame(opts.deltaSec, fps) * spdTarget
  let minAllowedDeltaIn = -Infinity
  let maxAllowedDeltaIn = Infinity

  for (const c of targets) {
    const spd = getClipSpeed(c)
    const srcDur = getSourceDur(c, opts.mediaDurations)
    const maxIn = Math.max(0, srcDur - c.duration * spd)
    minAllowedDeltaIn = Math.max(minAllowedDeltaIn, -c.in)
    maxAllowedDeltaIn = Math.min(maxAllowedDeltaIn, maxIn - c.in)
  }

  let appliedDeltaIn = rawDeltaIn
  let hitHandleLimit: 'start' | 'end' | null = null
  if (appliedDeltaIn <= minAllowedDeltaIn + 1e-6) {
    appliedDeltaIn = minAllowedDeltaIn
    if (rawDeltaIn < minAllowedDeltaIn - 1e-4) hitHandleLimit = 'start'
  }
  if (appliedDeltaIn >= maxAllowedDeltaIn - 1e-6) {
    appliedDeltaIn = maxAllowedDeltaIn
    if (rawDeltaIn > maxAllowedDeltaIn + 1e-4) hitHandleLimit = 'end'
  }

  const targetIds = new Set(targets.map((c) => c.id))
  const nextClips = opts.clips.map((c) => {
    if (!targetIds.has(c.id)) return c
    const nextIn = round3(Math.max(0, c.in + appliedDeltaIn))
    const shiftedKfs = shiftVolumeKeyframesForSlip(c, appliedDeltaIn)
    return {
      ...c,
      in: nextIn,
      ...(shiftedKfs ? { volumeKeyframes: shiftedKfs } : {})
    }
  })

  const nextTarget = nextClips.find((c) => c.id === target.id)!
  return {
    clips: nextClips,
    markers,
    subtitles,
    appliedDelta: round3(-appliedDeltaIn / spdTarget),
    hitHandleLimit,
    previewFrames: {
      leftTimeSec: nextTarget.in,
      rightTimeSec: round3(nextTarget.in + nextTarget.duration * spdTarget),
      leftLabel: 'IN',
      rightLabel: 'OUT',
      leftMediaId: nextTarget.mediaId,
      rightMediaId: nextTarget.mediaId
    }
  }
}

/**
 * SLIDE ARACI (U):
 * Seçili `Klip B` sabit uzunluk ve `in` ile kayar; sol komşu `Klip A` uzar/kısalır, sağ komşu `Klip C` başı kırpılır.
 * Aynı anda 4 sınırı birden kırpar (A min süre, A kuyruk, C min süre, C baş payı).
 */
export function solveSlideEdit(opts: {
  clips: TimelineClip[]
  lanes: LaneMap
  markers?: CaseMarker[]
  subtitles?: SubtitleSegment[]
  clipId: string
  deltaSec: number
  mediaDurations: Record<string, number>
  fps?: number
}): TimelineEditSolveResult {
  const fps = Math.max(1, opts.fps ?? 30)
  const minDur = 1 / fps
  const markers = opts.markers ?? []
  const subtitles = opts.subtitles ?? []

  const clipB = opts.clips.find((c) => c.id === opts.clipId)
  if (!clipB || opts.lanes[clipB.lane]?.locked) {
    return { clips: opts.clips, markers, subtitles, appliedDelta: 0, hitHandleLimit: null, previewFrames: null }
  }

  const laneClips = opts.clips
    .filter((c) => c.lane === clipB.lane && c.id !== clipB.id)
    .sort((a, b) => a.start - b.start)

  const bStart = clipB.start
  const bEnd = clipB.start + clipB.duration

  // Bitişik veya en yakın sol/sağ komşu klipler
  const leftCandidates = laneClips.filter((c) => c.start + c.duration <= bStart + 0.02)
  const clipA = leftCandidates.length > 0 ? leftCandidates[leftCandidates.length - 1] : null
  const rightCandidates = laneClips.filter((c) => c.start >= bEnd - 0.02)
  const clipC = rightCandidates.length > 0 ? rightCandidates[0] : null

  const requestedDelta = snapToFrame(opts.deltaSec, fps)
  let minDelta = -bStart
  let maxDelta = Infinity

  if (clipA) {
    const spdA = getClipSpeed(clipA)
    const srcDurA = getSourceDur(clipA, opts.mediaDurations)
    const aMinDelta = minDur - clipA.duration
    const aMaxTailSec = Math.max(0, (srcDurA - clipA.in) / spdA - clipA.duration)
    // Eğer A ile B arasında boşluk varsa, A sadece bitişikse veya boşluk kapanana kadar uzar; burada bitişik A sınırlarını uygula
    minDelta = Math.max(minDelta, aMinDelta)
    maxDelta = Math.min(maxDelta, aMaxTailSec)
  }

  if (clipC) {
    const spdC = getClipSpeed(clipC)
    const cMinHeadSec = -clipC.in / spdC
    const cMaxTrimSec = clipC.duration - minDur
    minDelta = Math.max(minDelta, cMinHeadSec)
    maxDelta = Math.min(maxDelta, cMaxTrimSec)
  }

  let appliedDelta = requestedDelta
  let hitHandleLimit: 'start' | 'end' | null = null
  if (appliedDelta < minDelta) {
    appliedDelta = minDelta
    hitHandleLimit = 'start'
  }
  if (appliedDelta > maxDelta) {
    appliedDelta = maxDelta
    hitHandleLimit = 'end'
  }
  appliedDelta = round3(appliedDelta)

  const nextClips = opts.clips.map((c) => {
    if (c.id === clipB.id) {
      return { ...c, start: round3(Math.max(0, c.start + appliedDelta)) }
    }
    if (clipA && c.id === clipA.id) {
      const nextDurA = round3(Math.max(minDur, c.duration + appliedDelta))
      const nextKfsA = applyTrimToVolumeKeyframes(c, 0, nextDurA)
      return {
        ...c,
        duration: nextDurA,
        ...(nextKfsA ? { volumeKeyframes: nextKfsA } : {})
      }
    }
    if (clipC && c.id === clipC.id) {
      const spdC = getClipSpeed(c)
      const nextDurC = round3(Math.max(minDur, c.duration - appliedDelta))
      const nextInC = round3(Math.max(0, c.in + appliedDelta * spdC))
      const nextStartC = round3(Math.max(0, c.start + appliedDelta))
      const nextKfsC = applyTrimToVolumeKeyframes(c, Math.max(0, appliedDelta), nextDurC)
      return {
        ...c,
        start: nextStartC,
        in: nextInC,
        duration: nextDurC,
        ...(nextKfsC ? { volumeKeyframes: nextKfsC } : {})
      }
    }
    return c
  })

  const nextA = clipA ? nextClips.find((c) => c.id === clipA.id) : null
  const nextC = clipC ? nextClips.find((c) => c.id === clipC.id) : null
  const nextB = nextClips.find((c) => c.id === clipB.id)!

  return {
    clips: nextClips,
    markers,
    subtitles,
    appliedDelta,
    hitHandleLimit,
    previewFrames: {
      leftTimeSec: nextA
        ? round3(nextA.in + nextA.duration * getClipSpeed(nextA))
        : nextB.in,
      rightTimeSec: nextC
        ? nextC.in
        : round3(nextB.in + nextB.duration * getClipSpeed(nextB)),
      leftLabel: nextA ? 'A OUT' : 'B IN',
      rightLabel: nextC ? 'C IN' : 'B OUT',
      leftMediaId: nextA?.mediaId ?? nextB.mediaId,
      rightMediaId: nextC?.mediaId ?? nextB.mediaId
    }
  }
}

/**
 * RIPPLE DELETE (Shift+Delete):
 * Seçili klip(ler)i veya iki klip arasındaki boşluğu siler.
 * `syncLock === true` ve `locked === false` tüm izlerdeki sağ klipleri, işaretçileri ve altyazıları çakışma olmadan sola kaydırır.
 */
export function solveRippleDelete(opts: {
  clips: TimelineClip[]
  lanes: LaneMap
  markers?: CaseMarker[]
  subtitles?: SubtitleSegment[]
  targetClipIds?: string[]
  gapRange?: { lane: LaneId; start: number; end: number } | null
}): TimelineEditSolveResult {
  const markers = opts.markers ?? []
  const subtitles = opts.subtitles ?? []

  let cutStart = 0
  let removedSpan = 0
  const removeSet = new Set<string>()

  if (opts.gapRange && opts.gapRange.end > opts.gapRange.start + 1e-4) {
    if (opts.lanes[opts.gapRange.lane]?.locked) {
      return { clips: opts.clips, markers, subtitles, appliedDelta: 0, hitHandleLimit: null, previewFrames: null }
    }
    cutStart = opts.gapRange.start
    removedSpan = round3(opts.gapRange.end - opts.gapRange.start)
  } else if (opts.targetClipIds && opts.targetClipIds.length > 0) {
    const idSet = new Set(opts.targetClipIds)
    const toRemove = opts.clips.filter((c) => idSet.has(c.id) && !opts.lanes[c.lane]?.locked)
    if (toRemove.length === 0) {
      return { clips: opts.clips, markers, subtitles, appliedDelta: 0, hitHandleLimit: null, previewFrames: null }
    }
    for (const c of toRemove) removeSet.add(c.id)
    cutStart = Math.min(...toRemove.map((c) => c.start))
    const maxEnd = Math.max(...toRemove.map((c) => c.start + c.duration))
    removedSpan = round3(Math.max(0, maxEnd - cutStart))
  } else {
    return { clips: opts.clips, markers, subtitles, appliedDelta: 0, hitHandleLimit: null, previewFrames: null }
  }

  if (removedSpan <= 1e-4) {
    return { clips: opts.clips, markers, subtitles, appliedDelta: 0, hitHandleLimit: null, previewFrames: null }
  }

  const remaining = opts.clips.filter((c) => !removeSet.has(c.id))

  // Çakışma koruması: syncLock açık ve kilitli olmayan tüm izlerde en dar güvenli kaydırmayı hesapla
  let safeShift = removedSpan
  const affectedLanes = new Set(remaining.map((c) => c.lane))
  for (const laneId of affectedLanes) {
    if (opts.lanes[laneId]?.locked || !isLaneSyncLocked(opts.lanes, laneId)) continue
    const laneSorted = remaining
      .filter((c) => c.lane === laneId)
      .sort((a, b) => a.start - b.start)
    const leftFixed = laneSorted.filter((c) => c.start < cutStart - 1e-4)
    const rightMoving = laneSorted.filter((c) => c.start >= cutStart - 1e-4)
    if (rightMoving.length === 0) continue

    const firstRight = rightMoving[0]
    const lastLeftEnd =
      leftFixed.length > 0 ? Math.max(...leftFixed.map((c) => c.start + c.duration)) : 0
    const availableGap = Math.max(0, firstRight.start - lastLeftEnd)
    safeShift = Math.min(safeShift, availableGap)
  }
  safeShift = round3(Math.max(0, safeShift))

  const nextClips = remaining.map((c) => {
    if (opts.lanes[c.lane]?.locked || !isLaneSyncLocked(opts.lanes, c.lane)) return c
    if (c.start < cutStart - 1e-4) return c
    return {
      ...c,
      start: round3(Math.max(0, c.start - safeShift))
    }
  })

  const nextMarkers = markers.map((m) =>
    m.time >= cutStart - 1e-4
      ? { ...m, time: round3(Math.max(0, m.time - safeShift)) }
      : m
  )

  const nextSubtitles = subtitles.map((s) =>
    s.start >= cutStart - 1e-4
      ? {
          ...s,
          start: round3(Math.max(0, s.start - safeShift)),
          end: round3(Math.max(0.05, s.end - safeShift))
        }
      : s
  )

  return {
    clips: nextClips,
    markers: nextMarkers,
    subtitles: nextSubtitles,
    appliedDelta: -safeShift,
    hitHandleLimit: null,
    previewFrames: null
  }
}

/**
 * J-CUT / L-CUT AYRIŞIK KENAR KIRPMA & KOMŞU SES PAYLAŞIMI:
 * `bypassLink === true` (Alt basılıyken) yalnızca hedef ses/video klibinin kenarını uzatıp kısaltır,
 * çakışan komşu ses kenarını geri çeker ve kesim noktasına 4-6 karelik kısa crossfade ekler.
 */
export function solveSplitEdgeTrim(opts: {
  clips: TimelineClip[]
  lanes: LaneMap
  markers?: CaseMarker[]
  subtitles?: SubtitleSegment[]
  clipId: string
  edge: 'left' | 'right'
  deltaSec: number
  mediaDurations: Record<string, number>
  bypassLink?: boolean
  crossfadeFrames?: number
  fps?: number
}): TimelineEditSolveResult {
  const fps = Math.max(1, opts.fps ?? 30)
  const minDur = 1 / fps
  const crossfadeSec = round3((opts.crossfadeFrames ?? 5) / fps)
  const markers = opts.markers ?? []
  const subtitles = opts.subtitles ?? []

  const target = opts.clips.find((c) => c.id === opts.clipId)
  if (!target || opts.lanes[target.lane]?.locked) {
    return { clips: opts.clips, markers, subtitles, appliedDelta: 0, hitHandleLimit: null, previewFrames: null }
  }

  const spd = getClipSpeed(target)
  const srcDur = getSourceDur(target, opts.mediaDurations)
  let delta = snapToFrame(opts.deltaSec, fps)
  let hitHandleLimit: 'start' | 'end' | null = null

  if (opts.edge === 'left') {
    const minDelta = Math.max(-target.start, -target.in / spd)
    const maxDelta = target.duration - minDur
    if (delta < minDelta) {
      delta = minDelta
      hitHandleLimit = 'start'
    } else if (delta > maxDelta) {
      delta = maxDelta
      hitHandleLimit = 'end'
    }
  } else {
    const minDelta = minDur - target.duration
    const maxDelta = Math.max(0, (srcDur - target.in) / spd - target.duration)
    if (delta < minDelta) {
      delta = minDelta
      hitHandleLimit = 'start'
    } else if (delta > maxDelta) {
      delta = maxDelta
      hitHandleLimit = 'end'
    }
  }
  delta = round3(delta)

  const targetGroupIds = new Set<string>([target.id])
  if (!opts.bypassLink) {
    for (const c of opts.clips) {
      if (isPartnerLinked(target, c) && !opts.lanes[c.lane]?.locked) {
        targetGroupIds.add(c.id)
      }
    }
  }

  // Hedef (ve bağlıysa eş) klipleri güncelle
  let nextClips = opts.clips.map((c) => {
    if (!targetGroupIds.has(c.id)) return c
    const cSpd = getClipSpeed(c)
    if (opts.edge === 'left') {
      const nextDur = round3(Math.max(minDur, c.duration - delta))
      const nextStart = round3(Math.max(0, c.start + delta))
      const nextIn = round3(Math.max(0, c.in + delta * cSpd))
      const nextKfs = applyTrimToVolumeKeyframes(c, Math.max(0, delta), nextDur)
      return {
        ...c,
        start: nextStart,
        in: nextIn,
        duration: nextDur,
        ...(nextKfs ? { volumeKeyframes: nextKfs } : {})
      }
    } else {
      const nextDur = round3(Math.max(minDur, c.duration + delta))
      const nextKfs = applyTrimToVolumeKeyframes(c, 0, nextDur)
      return {
        ...c,
        duration: nextDur,
        ...(nextKfs ? { volumeKeyframes: nextKfs } : {})
      }
    }
  })

  // Komşu ses paylaşımı ve kısa crossfade (4-6 kare)
  const updatedTarget = nextClips.find((c) => c.id === target.id)!
  if (opts.bypassLink) {
    const tStart = updatedTarget.start
    const tEnd = updatedTarget.start + updatedTarget.duration
    let touchedNeighbor = false

    nextClips = nextClips.map((c) => {
      if (c.id === updatedTarget.id || c.lane !== updatedTarget.lane) return c
      const cEnd = c.start + c.duration
      if (opts.edge === 'left' && delta < 0 && c.start < tStart && cEnd > tStart + 1e-4) {
        // J-Cut: B sola uzadı, sol komşu A'nın sağ kenarını geri çek ve crossfade ekle
        const nextDurA = round3(Math.max(minDur, tStart - c.start))
        const nextKfsA = applyTrimToVolumeKeyframes(c, 0, nextDurA)
        touchedNeighbor = true
        return {
          ...c,
          duration: nextDurA,
          fadeOut: Math.max(c.fadeOut, crossfadeSec),
          fadeOutSec: Math.max(c.fadeOutSec ?? c.fadeOut, crossfadeSec),
          ...(nextKfsA ? { volumeKeyframes: nextKfsA } : {})
        }
      }
      if (opts.edge === 'right' && delta > 0 && c.start < tEnd - 1e-4 && cEnd > tEnd) {
        // L-Cut: A sağa uzadı, sağ komşu B'nin sol kenarını geri çek ve crossfade ekle
        const push = round3(tEnd - c.start)
        const nextDurB = round3(Math.max(minDur, c.duration - push))
        const nextKfsB = applyTrimToVolumeKeyframes(c, push, nextDurB)
        touchedNeighbor = true
        return {
          ...c,
          start: round3(tEnd),
          in: round3(c.in + push * getClipSpeed(c)),
          duration: nextDurB,
          fadeIn: Math.max(c.fadeIn, crossfadeSec),
          fadeInSec: Math.max(c.fadeInSec ?? c.fadeIn, crossfadeSec),
          ...(nextKfsB ? { volumeKeyframes: nextKfsB } : {})
        }
      }
      return c
    })

    if (touchedNeighbor) {
      nextClips = nextClips.map((c) => {
        if (c.id !== updatedTarget.id) return c
        return opts.edge === 'left'
          ? {
              ...c,
              fadeIn: Math.max(c.fadeIn, crossfadeSec),
              fadeInSec: Math.max(c.fadeInSec ?? c.fadeIn, crossfadeSec)
            }
          : {
              ...c,
              fadeOut: Math.max(c.fadeOut, crossfadeSec),
              fadeOutSec: Math.max(c.fadeOutSec ?? c.fadeOut, crossfadeSec)
            }
      })
    }
  }

  return {
    clips: nextClips,
    markers,
    subtitles,
    appliedDelta: delta,
    hitHandleLimit,
    previewFrames: null
  }
}
