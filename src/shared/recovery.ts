import type { Patch } from 'immer'
import type { ColorGrade } from './color'
import type { CreditConfig } from './credits'
import type { EffectClip } from './effects'
import type { Lut3D } from './lut'
import type { ProjectMediaRef } from './project'
import type {
  CaseMarker,
  ExportSettings,
  GradeStill,
  LaneMap,
  SubtitleSegment,
  SubtitleStyleConfig,
  TimelineClip
} from './timeline'

export const CURRENT_PROJECT_SCHEMA_VERSION = 1

export interface ProjectDocument {
  schemaVersion: number
  activeMediaId: string | null
  mediaRefs: ProjectMediaRef[]
  clips: TimelineClip[]
  effectClips: EffectClip[]
  lanes: LaneMap
  customLuts: Record<string, Lut3D>
  draftCredit: CreditConfig
  fallbackGrade: ColorGrade
  exportSettings: ExportSettings
  markers: CaseMarker[]
  stills: GradeStill[]
  autoDucking: boolean
  subtitles: SubtitleSegment[]
  subtitleStyle: SubtitleStyleConfig
  masterGainDb: number
}

export interface HistoryEntry {
  revisionId: number
  beforeRevisionId: number
  label: string
  timestamp: number
  patches: Patch[]
  inversePatches: Patch[]
}

export interface RecoveryJournalLine {
  revisionId: number
  label: string
  timestamp: number
  patches: Patch[]
}

export interface RecoverySessionLock {
  pid: number
  projectId: string
  projectName: string
  projectPath: string | null
  openedAt: string
}

export interface PendingRecoverySession {
  projectId: string
  projectName: string
  projectPath: string | null
  openedAt: string
  lastUpdatedAt: string
  appliedJournalCount: number
  snapshotSource: 'autosave' | 'backup'
}

export interface RecoveryInitRequest {
  projectId: string
  projectName: string
  projectPath: string | null
  document: ProjectDocument
}

export interface RecoveryAppendPatchRequest {
  projectId: string
  entries: RecoveryJournalLine[]
}

export interface RecoveryWriteSnapshotRequest {
  projectId: string
  document: ProjectDocument
}

export interface RecoveryLoadResult {
  ok: boolean
  document?: ProjectDocument
  projectName?: string
  projectPath?: string | null
  appliedJournalCount?: number
  snapshotSource?: 'autosave' | 'backup'
  error?: string
}
