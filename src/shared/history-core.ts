import { applyPatches, enablePatches, produceWithPatches, type Draft, type Patch } from 'immer'
import { defaultColorGrade } from './color'
import { defaultCreditConfig } from './credits'
import { defaultExportSettings, defaultLanes, defaultSubtitleStyle } from './timeline'
import { CURRENT_PROJECT_SCHEMA_VERSION, type HistoryEntry, type ProjectDocument } from './recovery'

enablePatches()

export const MAX_HISTORY_STEPS = 200

export function createDefaultProjectDocument(): ProjectDocument {
  return {
    schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
    activeMediaId: null,
    mediaRefs: [],
    clips: [],
    effectClips: [],
    lanes: defaultLanes(),
    customLuts: {},
    draftCredit: defaultCreditConfig('noir-opening'),
    fallbackGrade: defaultColorGrade(),
    exportSettings: defaultExportSettings(),
    markers: [],
    stills: [],
    autoDucking: false,
    subtitles: [],
    subtitleStyle: defaultSubtitleStyle(),
    masterGainDb: 0
  }
}

export interface ActiveTransaction {
  label: string
  baseDoc: ProjectDocument
  baseRevisionId: number
  patches: Patch[]
  inversePatches: Patch[]
}

export interface HistoryCoreState {
  present: ProjectDocument
  past: HistoryEntry[]
  future: HistoryEntry[]
  currentRevisionId: number
  savedRevisionId: number
  nextRevisionSeq: number
  transaction: ActiveTransaction | null
}

export function createHistoryCoreState(
  initialDoc: ProjectDocument = createDefaultProjectDocument(),
  saved = true
): HistoryCoreState {
  return {
    present: initialDoc,
    past: [],
    future: [],
    currentRevisionId: 0,
    savedRevisionId: saved ? 0 : -1,
    nextRevisionSeq: 1,
    transaction: null
  }
}

export function isHistoryDirty(state: HistoryCoreState): boolean {
  const activeRev = state.transaction ? state.transaction.baseRevisionId : state.currentRevisionId
  if (state.transaction && state.transaction.patches.length > 0) {
    return true
  }
  return activeRev !== state.savedRevisionId
}

export function commitHistoryStep(
  state: HistoryCoreState,
  label: string,
  updater: (draft: Draft<ProjectDocument>) => void,
  maxHistorySteps = MAX_HISTORY_STEPS
): { state: HistoryCoreState; entry: HistoryEntry | null } {
  // Eğer aktif bir transaction varsa, doğrudan transaction içine yazar
  if (state.transaction) {
    return { state: updateHistoryTransaction(state, updater), entry: null }
  }

  const [nextDoc, patches, inversePatches] = produceWithPatches(state.present, updater)
  if (patches.length === 0) {
    return { state, entry: null }
  }

  const rev = state.nextRevisionSeq
  const entry: HistoryEntry = {
    revisionId: rev,
    beforeRevisionId: state.currentRevisionId,
    label,
    timestamp: Date.now(),
    patches,
    inversePatches
  }

  const nextPast = [...state.past, entry]
  const trimmedPast =
    nextPast.length > maxHistorySteps
      ? nextPast.slice(nextPast.length - maxHistorySteps)
      : nextPast

  return {
    state: {
      ...state,
      present: nextDoc,
      past: trimmedPast,
      future: [],
      currentRevisionId: rev,
      nextRevisionSeq: rev + 1
    },
    entry
  }
}

export function beginHistoryTransaction(state: HistoryCoreState, label: string): HistoryCoreState {
  if (state.transaction) {
    // Önceki transaction açık kaldıysa önce commit et
    const flushed = commitHistoryTransaction(state).state
    return beginHistoryTransaction(flushed, label)
  }
  return {
    ...state,
    transaction: {
      label,
      baseDoc: state.present,
      baseRevisionId: state.currentRevisionId,
      patches: [],
      inversePatches: []
    }
  }
}

export function updateHistoryTransaction(
  state: HistoryCoreState,
  updater: (draft: Draft<ProjectDocument>) => void
): HistoryCoreState {
  const tx = state.transaction
  if (!tx) {
    return commitHistoryStep(state, 'Düzenleme', updater).state
  }
  const [nextDoc, patches, inversePatches] = produceWithPatches(state.present, updater)
  if (patches.length === 0) {
    return state
  }
  return {
    ...state,
    present: nextDoc,
    transaction: {
      ...tx,
      patches: [...tx.patches, ...patches],
      inversePatches: [...inversePatches, ...tx.inversePatches]
    }
  }
}

export function commitHistoryTransaction(
  state: HistoryCoreState,
  maxHistorySteps = MAX_HISTORY_STEPS
): { state: HistoryCoreState; entry: HistoryEntry | null } {
  const tx = state.transaction
  if (!tx) return { state, entry: null }
  if (tx.patches.length === 0 || state.present === tx.baseDoc) {
    return {
      state: { ...state, transaction: null },
      entry: null
    }
  }

  const rev = state.nextRevisionSeq
  const entry: HistoryEntry = {
    revisionId: rev,
    beforeRevisionId: tx.baseRevisionId,
    label: tx.label,
    timestamp: Date.now(),
    patches: tx.patches,
    inversePatches: tx.inversePatches
  }

  const nextPast = [...state.past, entry]
  const trimmedPast =
    nextPast.length > maxHistorySteps
      ? nextPast.slice(nextPast.length - maxHistorySteps)
      : nextPast

  return {
    state: {
      ...state,
      past: trimmedPast,
      future: [],
      currentRevisionId: rev,
      nextRevisionSeq: rev + 1,
      transaction: null
    },
    entry
  }
}

export function abortHistoryTransaction(state: HistoryCoreState): HistoryCoreState {
  const tx = state.transaction
  if (!tx) return state
  return {
    ...state,
    present: tx.baseDoc,
    currentRevisionId: tx.baseRevisionId,
    transaction: null
  }
}

export function undoHistory(
  state: HistoryCoreState
): { state: HistoryCoreState; entry: HistoryEntry | null } {
  if (state.transaction) {
    const aborted = abortHistoryTransaction(state)
    return { state: aborted, entry: null }
  }
  if (state.past.length === 0) return { state, entry: null }

  const entry = state.past[state.past.length - 1]
  const prevDoc = applyPatches(state.present, entry.inversePatches)

  return {
    state: {
      ...state,
      present: prevDoc,
      past: state.past.slice(0, -1),
      future: [...state.future, entry],
      currentRevisionId: entry.beforeRevisionId
    },
    entry
  }
}

export function redoHistory(
  state: HistoryCoreState
): { state: HistoryCoreState; entry: HistoryEntry | null } {
  if (state.transaction || state.future.length === 0) return { state, entry: null }

  const entry = state.future[state.future.length - 1]
  const nextDoc = applyPatches(state.present, entry.patches)

  return {
    state: {
      ...state,
      present: nextDoc,
      past: [...state.past, entry],
      future: state.future.slice(0, -1),
      currentRevisionId: entry.revisionId
    },
    entry
  }
}

export function markHistorySaved(state: HistoryCoreState): HistoryCoreState {
  const flushed = state.transaction ? commitHistoryTransaction(state).state : state
  return {
    ...flushed,
    savedRevisionId: flushed.currentRevisionId
  }
}
