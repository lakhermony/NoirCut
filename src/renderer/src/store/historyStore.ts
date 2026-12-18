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

export type DocumentUpdater = (draft: Draft<ProjectDocument>) => void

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
      stateRef.current = res.state
      setState(res.state)
    }
    return res.entry
  }, [])

  const redo = useCallback(() => {
    const res = redoHistory(stateRef.current)
    if (res.state !== stateRef.current) {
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
