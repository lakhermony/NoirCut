import { defaultColorGrade } from './color'
import { defaultCreditConfig } from './credits'
import type { NoirCutProject } from './project'
import {
  defaultExportSettings,
  defaultLanes,
  defaultSubtitleStyle,
  normalizeLanesMap,
  type LaneMap,
  type TimelineClip
} from './timeline'

export const CURRENT_PROJECT_SCHEMA_VERSION = 2

export type ProjectMigrationFn = (raw: Record<string, unknown>) => Record<string, unknown>

export type MigrateProjectResult =
  | {
      ok: true
      project: NoirCutProject
      fromVersion: number
      toVersion: number
      migrated: boolean
    }
  | {
      ok: false
      errorCode: 'INVALID_PROJECT' | 'FUTURE_SCHEMA_VERSION'
      error: string
      detectedVersion?: number
    }

function deepCloneRecord<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value)
  }
  return JSON.parse(JSON.stringify(value)) as T
}

function asArray<T>(val: unknown): T[] {
  return Array.isArray(val) ? (val as T[]) : []
}

function asObject(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {}
}

/**
 * Saf şema migrasyon zinciri: her adım v -> v + 1 dönüşümünü girdi nesnesini
 * mutasyona uğratmadan (deep clone üzerinden) uygular.
 */
export const projectMigrations: Record<number, ProjectMigrationFn> = {
  // v0 (sürümsüz eski dosyalar) -> v1
  0: (raw) => {
    const next = deepCloneRecord(raw)
    next.version = 1
    next.schemaVersion = 1
    if (typeof next.savedAt !== 'string') next.savedAt = new Date().toISOString()
    if (next.activeMediaId === undefined) next.activeMediaId = null
    next.mediaRefs = asArray(next.mediaRefs)
    next.clips = asArray(next.clips)
    next.effectClips = asArray(next.effectClips)
    next.lanes = next.lanes && typeof next.lanes === 'object' ? next.lanes : defaultLanes()
    next.customLuts = asObject(next.customLuts)
    if (!next.draftCredit || typeof next.draftCredit !== 'object') {
      next.draftCredit = defaultCreditConfig('noir-opening')
    }
    if (!next.fallbackGrade || typeof next.fallbackGrade !== 'object') {
      next.fallbackGrade = defaultColorGrade()
    }
    if (!next.exportSettings || typeof next.exportSettings !== 'object') {
      next.exportSettings = defaultExportSettings()
    }
    next.markers = asArray(next.markers)
    next.stills = asArray(next.stills)
    next.autoDucking = Boolean(next.autoDucking)
    next.subtitles = asArray(next.subtitles)
    if (!next.subtitleStyle || typeof next.subtitleStyle !== 'object') {
      next.subtitleStyle = defaultSubtitleStyle()
    }
    next.masterGainDb = typeof next.masterGainDb === 'number' && Number.isFinite(next.masterGainDb)
      ? next.masterGainDb
      : 0
    return next
  },

  // v1 -> v2 (locked/syncLock iz bayrakları, linkGroupId eşitleme, ses/metin yeni alanları)
  1: (raw) => {
    const next = deepCloneRecord(raw)
    next.schemaVersion = 2

    const rawClips = asArray<TimelineClip>(next.clips)
    const normLanes: LaneMap = normalizeLanesMap(
      (next.lanes && typeof next.lanes === 'object' ? next.lanes : defaultLanes()) as LaneMap,
      rawClips
    )
    for (const laneId of Object.keys(normLanes)) {
      const lane = normLanes[laneId]
      normLanes[laneId] = {
        ...lane,
        muted: Boolean(lane.muted),
        solo: Boolean(lane.solo),
        locked: Boolean(lane.locked),
        syncLock: lane.syncLock !== false
      }
    }
    next.lanes = normLanes

    next.clips = rawClips.map((c) => {
      const clip = deepCloneRecord(c)
      const effectiveGroup = clip.linkGroupId ?? clip.groupId ?? clip.syncPairId ?? null
      if (effectiveGroup && !clip.linkGroupId) {
        clip.linkGroupId = effectiveGroup
      }
      if (clip.credit) {
        clip.credit = {
          ...clip.credit,
          x: typeof clip.credit.x === 'number' && Number.isFinite(clip.credit.x) ? clip.credit.x : 0.5,
          y: typeof clip.credit.y === 'number' && Number.isFinite(clip.credit.y) ? clip.credit.y : 0.5,
          textAlign: clip.credit.textAlign ?? 'center'
        }
      }
      if (clip.fadeInSec === undefined) clip.fadeInSec = clip.fadeIn ?? 0
      if (clip.fadeOutSec === undefined) clip.fadeOutSec = clip.fadeOut ?? 0
      return clip
    })

    if (next.draftCredit && typeof next.draftCredit === 'object') {
      const dc = next.draftCredit as Record<string, unknown>
      if (typeof dc.x !== 'number' || !Number.isFinite(dc.x)) dc.x = 0.5
      if (typeof dc.y !== 'number' || !Number.isFinite(dc.y)) dc.y = 0.5
      if (!dc.textAlign) dc.textAlign = 'center'
    }

    return next
  }
}

export function detectProjectSchemaVersion(raw: Record<string, unknown>): number {
  if (typeof raw.schemaVersion === 'number' && Number.isFinite(raw.schemaVersion)) {
    return Math.max(0, Math.trunc(raw.schemaVersion))
  }
  return 0
}

export function migrateProjectData(rawInput: unknown): MigrateProjectResult {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    return {
      ok: false,
      errorCode: 'INVALID_PROJECT',
      error: 'Geçersiz .noircut proje dosyası: kök nesne okunamadı.'
    }
  }

  const rawObj = rawInput as Record<string, unknown>
  if (!Array.isArray(rawObj.clips)) {
    return {
      ok: false,
      errorCode: 'INVALID_PROJECT',
      error: 'Geçersiz .noircut proje dosyası: clips dizisi bulunamadı.'
    }
  }
  if (rawObj.version !== undefined && rawObj.version !== 1) {
    return {
      ok: false,
      errorCode: 'INVALID_PROJECT',
      error: `Desteklenmeyen proje formatı (version=${String(rawObj.version)}).`
    }
  }

  const fromVersion = detectProjectSchemaVersion(rawObj)

  // İleri sürüm koruması (Forward Compatibility Guard)
  if (fromVersion > CURRENT_PROJECT_SCHEMA_VERSION) {
    return {
      ok: false,
      errorCode: 'FUTURE_SCHEMA_VERSION',
      detectedVersion: fromVersion,
      error: `Bu proje dosyası NoirCut'ın daha yeni bir sürümüyle kaydedilmiş (şema v${fromVersion}, mevcut v${CURRENT_PROJECT_SCHEMA_VERSION}). Veri kaybını önlemek için açılmadı.`
    }
  }

  let current = deepCloneRecord(rawObj)
  let v = fromVersion
  while (v < CURRENT_PROJECT_SCHEMA_VERSION) {
    const step = projectMigrations[v]
    if (!step) {
      return {
        ok: false,
        errorCode: 'INVALID_PROJECT',
        error: `Şema migrasyon adımı bulunamadı: v${v} -> v${v + 1}`
      }
    }
    current = step(current)
    v += 1
  }

  return {
    ok: true,
    project: current as unknown as NoirCutProject,
    fromVersion,
    toVersion: CURRENT_PROJECT_SCHEMA_VERSION,
    migrated: fromVersion < CURRENT_PROJECT_SCHEMA_VERSION
  }
}
