import {
  getEffectiveLinkGroupId,
  isFxLane,
  normalizeLanesMap,
  type LaneId,
  type LaneMap,
  type TimelineClip
} from './timeline'

export type InvariantSeverity = 'error' | 'warning'

export type InvariantViolationCode =
  | 'CLIP_TIME_INVALID'
  | 'CLIP_DURATION_INVALID'
  | 'CLIP_LANE_MISSING'
  | 'CLIP_LANE_OVERLAP'
  | 'CLIP_MEDIA_MISSING'
  | 'ORPHAN_LINK_GROUP'
  | 'LINKED_CLIP_MISSING'
  | 'SYNC_DELTA_INVALID'
  | 'KEYFRAME_INVALID'
  | 'KEYFRAME_ORDER_INVALID'
  | 'EFFECT_PARAM_INVALID'
  | 'GHOST_SELECTION'

export interface InvariantViolation {
  code: InvariantViolationCode
  severity: InvariantSeverity
  message: string
  entityIds: string[]
}

export interface TimelineInvariantInput {
  clips: TimelineClip[]
  lanes: LaneMap
  mediaIds?: Iterable<string>
  selectedClipIds?: string[]
}

const TIME_EPSILON = 1e-6

function isGenerativeClip(clip: TimelineClip): boolean {
  if (isFxLane(clip.lane)) return true
  if (clip.credit) return true
  if (Array.isArray(clip.nestedClips) && clip.nestedClips.length > 0) return true
  const mid = clip.mediaId || ''
  return (
    mid === 'text-overlay' ||
    mid.startsWith('text-') ||
    mid.startsWith('title-') ||
    mid.startsWith('sfx-') ||
    mid.startsWith('nested-')
  )
}

export function validateTimelineInvariants(input: TimelineInvariantInput): InvariantViolation[] {
  const violations: InvariantViolation[] = []
  const clips = input.clips ?? []
  const lanes = input.lanes ?? {}
  const mediaSet = input.mediaIds ? new Set(input.mediaIds) : null
  const clipById = new Map<string, TimelineClip>()
  for (const c of clips) {
    clipById.set(c.id, c)
  }

  // 1. Zaman, süre, iz varlığı, medya referansı, keyframe & efekt parametreleri
  const clipsByLane = new Map<LaneId, TimelineClip[]>()
  const linkGroups = new Map<string, TimelineClip[]>()

  for (const clip of clips) {
    // 1a. Zaman ve süre
    if (
      !Number.isFinite(clip.start) ||
      clip.start < 0 ||
      !Number.isFinite(clip.in) ||
      clip.in < 0
    ) {
      violations.push({
        code: 'CLIP_TIME_INVALID',
        severity: 'error',
        message: `Klip "${clip.name || clip.id}" geçersiz start (${clip.start}) veya in (${clip.in}) değerine sahip.`,
        entityIds: [clip.id]
      })
    }
    if (!Number.isFinite(clip.duration) || clip.duration <= 0) {
      violations.push({
        code: 'CLIP_DURATION_INVALID',
        severity: 'error',
        message: `Klip "${clip.name || clip.id}" geçersiz süreye sahip (duration=${clip.duration}).`,
        entityIds: [clip.id]
      })
    }
    if (
      (clip.markIn != null && (!Number.isFinite(clip.markIn) || clip.markIn < 0)) ||
      (clip.markOut != null && (!Number.isFinite(clip.markOut) || clip.markOut < 0)) ||
      (clip.freezeAtSourceTime != null &&
        (!Number.isFinite(clip.freezeAtSourceTime) || clip.freezeAtSourceTime < 0))
    ) {
      violations.push({
        code: 'CLIP_TIME_INVALID',
        severity: 'error',
        message: `Klip "${clip.name || clip.id}" geçersiz markIn/markOut/freeze zamanına sahip.`,
        entityIds: [clip.id]
      })
    }

    // 1b. İz varlığı
    if (!Object.prototype.hasOwnProperty.call(lanes, clip.lane)) {
      violations.push({
        code: 'CLIP_LANE_MISSING',
        severity: 'error',
        message: `Klip "${clip.name || clip.id}" mevcut olmayan ize (${clip.lane}) referans veriyor.`,
        entityIds: [clip.id]
      })
    }
    const laneList = clipsByLane.get(clip.lane) ?? []
    laneList.push(clip)
    clipsByLane.set(clip.lane, laneList)

    // 1c. Medya havuzu referansı
    if (mediaSet && !isGenerativeClip(clip)) {
      if (!clip.mediaId || !mediaSet.has(clip.mediaId)) {
        violations.push({
          code: 'CLIP_MEDIA_MISSING',
          severity: 'error',
          message: `Klip "${clip.name || clip.id}" medya havuzunda bulunmayan mediaId (${clip.mediaId}) kullanıyor.`,
          entityIds: [clip.id]
        })
      }
    }

    // 1d. Bağlı klip & syncDelta
    const gid = getEffectiveLinkGroupId(clip)
    if (gid) {
      const grp = linkGroups.get(gid) ?? []
      grp.push(clip)
      linkGroups.set(gid, grp)
    }
    if (clip.linkedClipId && !clipById.has(clip.linkedClipId)) {
      violations.push({
        code: 'LINKED_CLIP_MISSING',
        severity: 'error',
        message: `Klip "${clip.name || clip.id}" silinmiş eş klibe (${clip.linkedClipId}) bağlanıyor.`,
        entityIds: [clip.id]
      })
    }
    const rawSyncDelta = (clip as TimelineClip & { syncDelta?: unknown }).syncDelta
    if (
      rawSyncDelta !== undefined &&
      rawSyncDelta !== null &&
      (typeof rawSyncDelta !== 'number' || !Number.isFinite(rawSyncDelta))
    ) {
      violations.push({
        code: 'SYNC_DELTA_INVALID',
        severity: 'error',
        message: `Klip "${clip.name || clip.id}" geçersiz syncDelta değerine sahip.`,
        entityIds: [clip.id]
      })
    }

    // 1e. Transform keyframes
    if (Array.isArray(clip.keyframes) && clip.keyframes.length > 0) {
      const lastTimeByParam = new Map<string, number>()
      for (const kf of clip.keyframes) {
        if (!Number.isFinite(kf.time) || kf.time < 0 || !Number.isFinite(kf.value)) {
          violations.push({
            code: 'KEYFRAME_INVALID',
            severity: 'error',
            message: `Klip "${clip.name || clip.id}" içinde geçersiz transform keyframe (${kf.param}) bulundu.`,
            entityIds: [clip.id, kf.id]
          })
          continue
        }
        const prev = lastTimeByParam.get(kf.param)
        if (prev !== undefined && kf.time <= prev + 1e-9) {
          violations.push({
            code: 'KEYFRAME_ORDER_INVALID',
            severity: 'error',
            message: `Klip "${clip.name || clip.id}" transform keyframe zamanları (${kf.param}) artan sırada değil.`,
            entityIds: [clip.id, kf.id]
          })
        }
        lastTimeByParam.set(kf.param, kf.time)
      }
    }

    // 1f. Volume keyframes
    if (Array.isArray(clip.volumeKeyframes) && clip.volumeKeyframes.length > 0) {
      let prevTime = -Infinity
      for (const vkf of clip.volumeKeyframes) {
        if (!Number.isFinite(vkf.timeSec) || vkf.timeSec < 0 || !Number.isFinite(vkf.gainDb)) {
          violations.push({
            code: 'KEYFRAME_INVALID',
            severity: 'error',
            message: `Klip "${clip.name || clip.id}" içinde geçersiz volume keyframe bulundu.`,
            entityIds: [clip.id, vkf.id]
          })
          continue
        }
        if (vkf.timeSec <= prevTime + 1e-9) {
          violations.push({
            code: 'KEYFRAME_ORDER_INVALID',
            severity: 'error',
            message: `Klip "${clip.name || clip.id}" volume keyframe zamanları artan sırada değil.`,
            entityIds: [clip.id, vkf.id]
          })
        }
        prevTime = vkf.timeSec
      }
    }

    // 1g. Efekt parametreleri ve efekt keyframe'leri
    if (Array.isArray(clip.effects)) {
      for (const fx of clip.effects) {
        if (fx.params && typeof fx.params === 'object') {
          for (const [pKey, pVal] of Object.entries(fx.params)) {
            if (typeof pVal === 'number' && !Number.isFinite(pVal)) {
              violations.push({
                code: 'EFFECT_PARAM_INVALID',
                severity: 'error',
                message: `Klip "${clip.name || clip.id}" efekti (${fx.name}) geçersiz ${pKey} değerine sahip.`,
                entityIds: [clip.id, fx.id]
              })
            }
          }
        }
        if (Array.isArray(fx.keyframes) && fx.keyframes.length > 0) {
          const lastFxTime = new Map<string, number>()
          for (const fkf of fx.keyframes) {
            if (!Number.isFinite(fkf.time) || fkf.time < 0 || !Number.isFinite(fkf.value)) {
              violations.push({
                code: 'KEYFRAME_INVALID',
                severity: 'error',
                message: `Klip "${clip.name || clip.id}" efekt keyframe (${fkf.param}) geçersiz.`,
                entityIds: [clip.id, fx.id, fkf.id]
              })
              continue
            }
            const prev = lastFxTime.get(fkf.param)
            if (prev !== undefined && fkf.time <= prev + 1e-9) {
              violations.push({
                code: 'KEYFRAME_ORDER_INVALID',
                severity: 'error',
                message: `Klip "${clip.name || clip.id}" efekt keyframe zamanları (${fkf.param}) artan sırada değil.`,
                entityIds: [clip.id, fx.id, fkf.id]
              })
            }
            lastFxTime.set(fkf.param, fkf.time)
          }
        }
      }
    }
  }

  // 2. Aynı iz üzerindeki çakışmalar
  for (const [laneId, laneClips] of clipsByLane.entries()) {
    const sorted = laneClips.slice().sort((a, b) => a.start - b.start)
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1]
      const curr = sorted[i]
      if (Number.isFinite(prev.start) && Number.isFinite(prev.duration) && Number.isFinite(curr.start)) {
        const overlap = prev.start + prev.duration - curr.start
        if (overlap > TIME_EPSILON) {
          violations.push({
            code: 'CLIP_LANE_OVERLAP',
            severity: 'error',
            message: `${laneId} izinde "${prev.name || prev.id}" ve "${curr.name || curr.id}" klipleri ${overlap.toFixed(4)}s çakışıyor.`,
            entityIds: [prev.id, curr.id]
          })
        }
      }
    }
  }

  // 3. Sahipsiz linkGroupId (tek başına kalmış grup)
  for (const [gid, grp] of linkGroups.entries()) {
    if (grp.length < 2) {
      violations.push({
        code: 'ORPHAN_LINK_GROUP',
        severity: 'error',
        message: `Sahipsiz linkGroupId (${gid}): yalnızca ${grp.length} klip kaldı.`,
        entityIds: grp.map((c) => c.id)
      })
    }
  }

  // 4. Seçim (Selection) bütünlüğü
  if (Array.isArray(input.selectedClipIds)) {
    const ghostIds = input.selectedClipIds.filter((id) => !clipById.has(id))
    if (ghostIds.length > 0) {
      violations.push({
        code: 'GHOST_SELECTION',
        severity: 'error',
        message: `Seçim listesinde timeline'da bulunmayan hayalet klip ID'leri var: ${ghostIds.join(', ')}`,
        entityIds: ghostIds
      })
    }
  }

  return violations
}

export interface RepairTimelineResult {
  clips: TimelineClip[]
  lanes: LaneMap
  selectedClipIds: string[]
  repairs: string[]
}

/**
 * Diskten yüklenen eski veya kısmen bozuk timeline durumunu deterministik olarak onarır.
 */
export function repairTimelineState(input: {
  clips: TimelineClip[]
  lanes: LaneMap
  selectedClipIds?: string[]
}): RepairTimelineResult {
  const repairs: string[] = []
  const validClips: TimelineClip[] = []

  for (const raw of input.clips ?? []) {
    if (!Number.isFinite(raw.duration) || raw.duration <= 0) {
      repairs.push(`Geçersiz süreli klip kaldırıldı: ${raw.id} (duration=${raw.duration})`)
      continue
    }

    const clip: TimelineClip = { ...raw }
    if (!Number.isFinite(clip.start) || clip.start < 0) {
      repairs.push(`Klip başlangıcı 0'a çekildi: ${clip.id}`)
      clip.start = 0
    }
    if (!Number.isFinite(clip.in) || clip.in < 0) {
      repairs.push(`Klip giriş (in) noktası 0'a çekildi: ${clip.id}`)
      clip.in = 0
    }

    // Transform keyframes temizliği + sıralama
    if (Array.isArray(clip.keyframes) && clip.keyframes.length > 0) {
      const cleaned = clip.keyframes
        .filter((k) => Number.isFinite(k.time) && k.time >= 0 && Number.isFinite(k.value))
        .sort((a, b) => a.time - b.time)
      const deduped: typeof cleaned = []
      const lastByParam = new Map<string, number>()
      for (const kf of cleaned) {
        const prev = lastByParam.get(kf.param)
        if (prev !== undefined && Math.abs(kf.time - prev) <= 1e-9) {
          repairs.push(`Çakışan transform keyframe elendi: ${clip.id}/${kf.param}`)
          continue
        }
        lastByParam.set(kf.param, kf.time)
        deduped.push(kf)
      }
      if (deduped.length !== clip.keyframes.length) {
        repairs.push(`Klip keyframe dizisi onarıldı: ${clip.id}`)
      }
      clip.keyframes = deduped
    }

    // Volume keyframes temizliği + sıralama
    if (Array.isArray(clip.volumeKeyframes) && clip.volumeKeyframes.length > 0) {
      const cleaned = clip.volumeKeyframes
        .filter((k) => Number.isFinite(k.timeSec) && k.timeSec >= 0 && Number.isFinite(k.gainDb))
        .sort((a, b) => a.timeSec - b.timeSec)
      const deduped: typeof cleaned = []
      let prevTime = -Infinity
      for (const vkf of cleaned) {
        if (vkf.timeSec <= prevTime + 1e-9) {
          repairs.push(`Çakışan volume keyframe elendi: ${clip.id}`)
          continue
        }
        prevTime = vkf.timeSec
        deduped.push(vkf)
      }
      clip.volumeKeyframes = deduped
    }

    // Efekt parametreleri & efekt keyframe temizliği
    if (Array.isArray(clip.effects)) {
      clip.effects = clip.effects.map((fx) => {
        const nextParams = { ...fx.params }
        for (const [k, v] of Object.entries(nextParams)) {
          if (typeof v === 'number' && !Number.isFinite(v)) {
            repairs.push(`NaN/Infinity efekt parametresi 0'a çekildi: ${clip.id}/${fx.id}/${k}`)
            nextParams[k] = 0
          }
        }
        let nextKfs = fx.keyframes
        if (Array.isArray(nextKfs) && nextKfs.length > 0) {
          const sorted = nextKfs
            .filter((fk) => Number.isFinite(fk.time) && fk.time >= 0 && Number.isFinite(fk.value))
            .sort((a, b) => a.time - b.time)
          const deduped: typeof sorted = []
          const lastParam = new Map<string, number>()
          for (const fk of sorted) {
            const prev = lastParam.get(fk.param)
            if (prev !== undefined && Math.abs(fk.time - prev) <= 1e-9) continue
            lastParam.set(fk.param, fk.time)
            deduped.push(fk)
          }
          nextKfs = deduped
        }
        return { ...fx, params: nextParams, keyframes: nextKfs }
      })
    }

    validClips.push(clip)
  }

  // İz haritasını klip izleriyle senkronla
  const lanes = normalizeLanesMap(input.lanes, validClips)

  // Aynı izdeki çakışmaları sağa kaydırarak deterministik çöz
  const byLane = new Map<LaneId, TimelineClip[]>()
  for (const c of validClips) {
    const arr = byLane.get(c.lane) ?? []
    arr.push(c)
    byLane.set(c.lane, arr)
  }
  for (const [laneId, arr] of byLane.entries()) {
    arr.sort((a, b) => a.start - b.start)
    for (let i = 1; i < arr.length; i++) {
      const prev = arr[i - 1]
      const curr = arr[i]
      const minStart = prev.start + prev.duration
      if (minStart - curr.start > TIME_EPSILON) {
        repairs.push(
          `${laneId} izindeki çakışma düzeltildi: ${curr.id} (${curr.start.toFixed(3)}s -> ${minStart.toFixed(3)}s)`
        )
        curr.start = Number(minStart.toFixed(6))
      }
    }
  }

  // Sahipsiz linkGroupId ve geçersiz linkedClipId temizliği
  const validIdSet = new Set(validClips.map((c) => c.id))
  const groupCounts = new Map<string, number>()
  for (const c of validClips) {
    const gid = getEffectiveLinkGroupId(c)
    if (gid) groupCounts.set(gid, (groupCounts.get(gid) ?? 0) + 1)
  }
  for (const c of validClips) {
    const gid = getEffectiveLinkGroupId(c)
    if (gid && (groupCounts.get(gid) ?? 0) < 2) {
      repairs.push(`Sahipsiz linkGroupId temizlendi: ${c.id} (${gid})`)
      c.linkGroupId = null
      c.groupId = null
      c.syncPairId = null
    }
    if (c.linkedClipId && !validIdSet.has(c.linkedClipId)) {
      repairs.push(`Geçersiz linkedClipId temizlendi: ${c.id} (${c.linkedClipId})`)
      c.linkedClipId = null
    }
  }

  const selectedClipIds = (input.selectedClipIds ?? []).filter((id) => validIdSet.has(id))
  if (input.selectedClipIds && selectedClipIds.length !== input.selectedClipIds.length) {
    repairs.push('Seçim listesindeki hayalet klip ID’leri temizlendi.')
  }

  return { clips: validClips, lanes, selectedClipIds, repairs }
}
