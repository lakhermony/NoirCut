import { cloneColorGrade } from './color'
import { cloneCreditConfig } from './credits'
import { cloneEffects } from './effects'
import { normalizeAudioFxRack } from './audioAutomation'
import {
  cloneKeyframes,
  getEffectiveLinkGroupId,
  getOrderedAudioLanes,
  getOrderedVideoLanesAsc,
  isAudioLane,
  isFxLane,
  isVideoLane,
  round3,
  type LaneId,
  type LaneMap,
  type TimelineClip
} from './timeline'

export interface TimelineClipboardEntry {
  clip: TimelineClip
  relativeOffsetSec: number
}

let pasteSeq = 0

function makeUniqueId(prefix: string): string {
  pasteSeq += 1
  return `${prefix}-${Date.now().toString(36)}-${pasteSeq.toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`
}

export function deepCloneTimelineClip(
  c: TimelineClip,
  regenerateChildIds = false,
  seen: Set<TimelineClip> = new Set()
): TimelineClip {
  if (!c || typeof c !== 'object') return c
  if (seen.has(c)) {
    return { ...c, nestedClips: undefined }
  }
  const nextSeen = new Set(seen)
  nextSeen.add(c)

  const clonedKfs = cloneKeyframes(c.keyframes)?.map((k) =>
    regenerateChildIds ? { ...k, id: makeUniqueId('kf') } : k
  )
  const clonedEffects = cloneEffects(c.effects)?.map((ef) =>
    regenerateChildIds
      ? {
          ...ef,
          id: makeUniqueId('fx'),
          keyframes: ef.keyframes
            ? ef.keyframes.map((k) => ({ ...k, id: makeUniqueId('fxkf') }))
            : undefined
        }
      : ef
  )
  const clonedVolKfs = c.volumeKeyframes?.map((k) =>
    regenerateChildIds ? { ...k, id: makeUniqueId('vkf') } : { ...k }
  )
  const clonedGainKfs = c.gainKeyframes?.map((k) =>
    regenerateChildIds ? { ...k, id: makeUniqueId('gkf') } : { ...k }
  )
  const clonedMask = c.mask
    ? {
        ...c.mask,
        keyframes: c.mask.keyframes
          ? c.mask.keyframes.map((k) =>
              regenerateChildIds ? { ...k, id: makeUniqueId('mkf') } : { ...k }
            )
          : undefined
      }
    : undefined
  const clonedSpeedRamp = c.speedRamp?.map((p) =>
    regenerateChildIds ? { ...p, id: makeUniqueId('sr') } : { ...p }
  )

  return {
    ...c,
    grade: c.grade ? cloneColorGrade(c.grade) : undefined,
    credit: c.credit ? cloneCreditConfig(c.credit) : undefined,
    transform: c.transform ? { ...c.transform } : undefined,
    keyframes: clonedKfs,
    effects: clonedEffects,
    volumeKeyframes: clonedVolKfs,
    gainKeyframes: clonedGainKfs,
    audioEffects: c.audioEffects ? { ...c.audioEffects } : undefined,
    audioFx: c.audioFx ? normalizeAudioFxRack(c.audioFx) : undefined,
    mask: clonedMask,
    speedRamp: clonedSpeedRamp,
    nestedClips: Array.isArray(c.nestedClips)
      ? c.nestedClips.map((child) => deepCloneTimelineClip(child, regenerateChildIds, nextSeen))
      : undefined
  }
}

export function copyClipsToClipboard(
  clips: TimelineClip[],
  selectedIds: string[]
): TimelineClipboardEntry[] | null {
  if (!selectedIds || selectedIds.length === 0) return null
  const selSet = new Set(selectedIds)

  // Seçili klip linkGroupId veya linkedClipId ile bağlıysa bağlı eş klibi de tutarlı biçimde dahil et
  const expandedSet = new Set(selSet)
  for (const c of clips) {
    if (!selSet.has(c.id)) continue
    if (c.linkedClipId) expandedSet.add(c.linkedClipId)
    const lg = getEffectiveLinkGroupId(c)
    if (lg) {
      for (const peer of clips) {
        if (getEffectiveLinkGroupId(peer) === lg) {
          expandedSet.add(peer.id)
        }
      }
    }
  }

  const chosen = clips.filter((c) => expandedSet.has(c.id))
  if (chosen.length === 0) return null

  const minStart = Math.min(...chosen.map((c) => c.start))
  return chosen.map((c) => ({
    clip: deepCloneTimelineClip(c, false),
    relativeOffsetSec: round3(Math.max(0, c.start - minStart))
  }))
}

function hasLaneOverlap(
  laneClips: TimelineClip[],
  start: number,
  duration: number
): boolean {
  const end = start + duration
  for (const c of laneClips) {
    const cEnd = c.start + c.duration
    if (start < cEnd - 1e-4 && end > c.start + 1e-4) {
      return true
    }
  }
  return false
}

function findNearestNonOverlappingStart(
  laneClips: TimelineClip[],
  desiredStart: number,
  duration: number
): number {
  let candidate = Math.max(0, round3(desiredStart))
  const sorted = [...laneClips].sort((a, b) => a.start - b.start)
  for (const c of sorted) {
    const cEnd = c.start + c.duration
    if (candidate < cEnd - 1e-4 && candidate + duration > c.start + 1e-4) {
      candidate = round3(cEnd)
    }
  }
  return candidate
}

function getCompatibleUnlockedLanes(
  originalLane: LaneId,
  lanes: LaneMap,
  allClips: TimelineClip[]
): LaneId[] {
  let ordered: LaneId[]
  if (isAudioLane(originalLane)) {
    ordered = getOrderedAudioLanes(lanes, allClips)
  } else if (isFxLane(originalLane)) {
    ordered = Object.keys(lanes).filter((id) => isFxLane(id))
  } else {
    ordered = getOrderedVideoLanesAsc(lanes, allClips)
  }
  const unlocked = ordered.filter((id) => !lanes[id]?.locked)
  if (unlocked.includes(originalLane)) {
    return [originalLane, ...unlocked.filter((id) => id !== originalLane)]
  }
  return unlocked
}

export function pasteClipsFromClipboard(opts: {
  clipboard: TimelineClipboardEntry[]
  clips: TimelineClip[]
  lanes: LaneMap
  playheadSec: number
}): {
  ok: boolean
  nextClips: TimelineClip[]
  pastedIds: string[]
  error?: string
} {
  const { clipboard, clips, lanes, playheadSec } = opts
  if (!clipboard || clipboard.length === 0) {
    return { ok: false, nextClips: clips, pastedIds: [] }
  }

  const baseTime = Math.max(0, round3(playheadSec))
  const newIdByOldId = new Map<string, string>()
  const newLinkGroupByOld = new Map<string, string>()
  const newGroupByOld = new Map<string, string>()
  const newSyncPairByOld = new Map<string, string>()

  for (const item of clipboard) {
    newIdByOldId.set(item.clip.id, makeUniqueId('clip'))
    if (item.clip.linkGroupId && !newLinkGroupByOld.has(item.clip.linkGroupId)) {
      newLinkGroupByOld.set(item.clip.linkGroupId, makeUniqueId('linkgrp'))
    }
    if (item.clip.groupId && !newGroupByOld.has(item.clip.groupId)) {
      newGroupByOld.set(item.clip.groupId, makeUniqueId('grp'))
    }
    if (item.clip.syncPairId && !newSyncPairByOld.has(item.clip.syncPairId)) {
      newSyncPairByOld.set(item.clip.syncPairId, makeUniqueId('sync'))
    }
  }

  const workingClips = [...clips]
  const pastedIds: string[] = []

  for (const item of clipboard) {
    const compatLanes = getCompatibleUnlockedLanes(item.clip.lane, lanes, workingClips)
    if (compatLanes.length === 0) {
      return {
        ok: false,
        nextClips: clips,
        pastedIds: [],
        error: 'Tüm uyumlu kanallar kilitli; yapıştırma iptal edildi.'
      }
    }

    const desiredStart = round3(baseTime + item.relativeOffsetSec)
    let chosenLane = compatLanes[0]
    let chosenStart = desiredStart
    let placedCleanly = false

    for (const candidateLane of compatLanes) {
      const peers = workingClips.filter((c) => c.lane === candidateLane)
      if (!hasLaneOverlap(peers, desiredStart, item.clip.duration)) {
        chosenLane = candidateLane
        chosenStart = desiredStart
        placedCleanly = true
        break
      }
    }

    if (!placedCleanly) {
      chosenLane = compatLanes[0]
      const peers = workingClips.filter((c) => c.lane === chosenLane)
      chosenStart = findNearestNonOverlappingStart(peers, desiredStart, item.clip.duration)
    }

    const cloned = deepCloneTimelineClip(item.clip, true)
    const newId = newIdByOldId.get(item.clip.id)!
    const newLinkedClipId =
      item.clip.linkedClipId && newIdByOldId.has(item.clip.linkedClipId)
        ? newIdByOldId.get(item.clip.linkedClipId)!
        : null

    const pastedClip: TimelineClip = {
      ...cloned,
      id: newId,
      lane: chosenLane,
      start: chosenStart,
      linkedClipId: newLinkedClipId,
      linkGroupId: item.clip.linkGroupId
        ? newLinkGroupByOld.get(item.clip.linkGroupId)!
        : cloned.linkGroupId ?? null,
      groupId: item.clip.groupId
        ? newGroupByOld.get(item.clip.groupId)!
        : cloned.groupId ?? null,
      syncPairId: item.clip.syncPairId
        ? newSyncPairByOld.get(item.clip.syncPairId)!
        : cloned.syncPairId ?? null
    }

    workingClips.push(pastedClip)
    pastedIds.push(newId)
  }

  return {
    ok: true,
    nextClips: workingClips,
    pastedIds
  }
}
