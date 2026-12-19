import { useCallback, useRef, useState } from 'react'
import type { Draft } from 'immer'
import {
  abortHistoryTransaction,
  beginHistoryTransaction,
  commitHistoryStep,
  commitHistoryTransaction,
  createDefaultProjectDocument,
  createHistoryCoreState,
  isHistoryDirty,
  markHistorySaved,
  redoHistory,
  undoHistory,
  updateHistoryTransaction,
  type HistoryCoreState
} from '../../../shared/history-core'
import type { HistoryEntry, ProjectDocument } from '../../../shared/recovery'
import { validateTimelineInvariants } from '../../../shared/timelineInvariants'

export type DocumentUpdater = (draft: Draft<ProjectDocument>) => void

function checkInvariantsInDev(actionLabel: string, doc: ProjectDocument): void {
  const isProd = typeof process !== 'undefined' && process.env?.NODE_ENV === 'production'
  if (isProd) return
  const violations = validateTimelineInvariants({
    clips: doc.clips,
    lanes: doc.lanes,
    mediaIds: doc.mediaRefs.map((m) => m.id)
  })
  if (violations.length > 0) {
    console.error(`[TimelineInvariant] "${actionLabel}" sonrası ${violations.length} ihlal tespit edildi:`, violations)
  }
}

export function useHistoryStore(onCommitEntry?: (entry: HistoryEntry) => void) {
  const [state, setState] = useState<HistoryCoreState>(() =>
    createHistoryCoreState(createDefaultProjectDocument(), true)
  )
  const stateRef = useRef<HistoryCoreState>(state)
  stateRef.current = state

  const onCommitRef = useRef(onCommitEntry)
  onCommitRef.current = onCommitEntry

  const commit = useCallback((label: string, updater: DocumentUpdater) => {
    const res = commitHistoryStep(stateRef.current, label, updater)
    if (res.state !== stateRef.current) {
      checkInvariantsInDev(label, res.state.present)
      stateRef.current = res.state
      setState(res.state)
    }
    if (res.entry) {
      onCommitRef.current?.(res.entry)
    }
    return res.entry
  }, [])

  const beginTransaction = useCallback((label: string) => {
    const next = beginHistoryTransaction(stateRef.current, label)
    stateRef.current = next
    setState(next)
  }, [])

  const updateTransaction = useCallback((updater: DocumentUpdater) => {
    const next = updateHistoryTransaction(stateRef.current, updater)
    if (next !== stateRef.current) {
      stateRef.current = next
      setState(next)
    }
  }, [])

  const commitTransaction = useCallback(() => {
    const res = commitHistoryTransaction(stateRef.current)
    if (res.state !== stateRef.current) {
      checkInvariantsInDev(res.entry?.label ?? 'Transaction', res.state.present)
      stateRef.current = res.state
      setState(res.state)
    }
    if (res.entry) {
      onCommitRef.current?.(res.entry)
    }
    return res.entry
  }, [])

  const abortTransaction = useCallback(() => {
    const next = abortHistoryTransaction(stateRef.current)
    if (next !== stateRef.current) {
      stateRef.current = next
      setState(next)
    }
  }, [])

  const undo = useCallback(() => {
    const res = undoHistory(stateRef.current)
    if (res.state !== stateRef.current) {
      checkInvariantsInDev(`Undo: ${res.entry?.label ?? ''}`, res.state.present)
      stateRef.current = res.state
      setState(res.state)
    }
    return res.entry
  }, [])

  const redo = useCallback(() => {
    const res = redoHistory(stateRef.current)
    if (res.state !== stateRef.current) {
      checkInvariantsInDev(`Redo: ${res.entry?.label ?? ''}`, res.state.present)
      stateRef.current = res.state
      setState(res.state)
    }
    return res.entry
  }, [])

  const markSaved = useCallback(() => {
    const next = markHistorySaved(stateRef.current)
    stateRef.current = next
    setState(next)
  }, [])

  const resetDocument = useCallback((doc: ProjectDocument, saved = true) => {
    const next = createHistoryCoreState(doc, saved)
    stateRef.current = next
    setState(next)
  }, [])

  return {
    doc: state.present,
    docRef: stateRef,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    isDirty: isHistoryDirty(state),
    isInTransaction: state.transaction !== null,
    currentRevisionId: state.currentRevisionId,
    commit,
    beginTransaction,
    updateTransaction,
    commitTransaction,
    abortTransaction,
    undo,
    redo,
    markSaved,
    resetDocument
  }
}
