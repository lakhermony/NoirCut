import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { defaultColorGrade } from '../../../shared/color'
import { defaultCreditConfig } from '../../../shared/credits'
import { createDefaultProjectDocument } from '../../../shared/history-core'
import {
  CURRENT_PROJECT_SCHEMA_VERSION,
  type PendingRecoverySession,
  type ProjectDocument,
  type RecoveryJournalLine
} from '../../../shared/recovery'
import {
  defaultExportSettings,
  defaultSubtitleStyle,
  normalizeLanesMap
} from '../../../shared/timeline'
import type { NoirCutProject } from '../../../shared/project'
import { repairTimelineState } from '../../../shared/timelineInvariants'
import type { AutosaveStatus, MediaItem, RecentProjectEntry } from '../../../shared/types'
import type { useHistoryStore } from '../store/historyStore'

export interface UseProjectPersistenceParams {
  history: ReturnType<typeof useHistoryStore>
  activeMediaId: string | null
  mediaItems: MediaItem[]
  replaceAllMedia: (items: MediaItem[], activeId: string | null) => void
  playing: boolean
  seekTo: (t: number) => void
  setActiveMarkerId: Dispatch<SetStateAction<string | null>>
  setSelectedClipId: (id: string | null) => void
  showLauncher: boolean
  setShowLauncher: Dispatch<SetStateAction<boolean>>
  setRelinkOpen: Dispatch<SetStateAction<boolean>>
  showToast: (msg: string) => void
  projectIdRef: React.MutableRefObject<string>
  pendingJournalRef: React.MutableRefObject<RecoveryJournalLine[]>
  patchesSinceSnapshotRef: React.MutableRefObject<number>
  flushJournalQueue: () => Promise<void>
}

/**
 * Proje kaydetme/açma/paketleme, çift katmanlı çökme kurtarma (WAL + Full Snapshot),
 * otomatik yedekleme, son projeler ve kapanışta kaydet korumasını yöneten domain hook'u.
 */
export function useProjectPersistence(params: UseProjectPersistenceParams) {
  const {
    history,
    activeMediaId,
    mediaItems,
    replaceAllMedia,
    playing,
    seekTo,
    setActiveMarkerId,
    setSelectedClipId,
    showLauncher,
    setShowLauncher,
    setRelinkOpen,
    showToast,
    projectIdRef,
    pendingJournalRef,
    patchesSinceSnapshotRef,
    flushJournalQueue
  } = params

  const {
    clips,
    effectClips,
    lanes,
    customLuts,
    draftCredit,
    fallbackGrade,
    exportSettings,
    markers,
    stills,
    autoDucking,
    subtitles,
    subtitleStyle,
    masterGainDb
  } = history.doc

  const projectPathRef = useRef<string | null>(null)
  const recoverySessionReadyRef = useRef(false)
  const [projectName, setProjectName] = useState('Adsız Proje')
  const [pendingRecovery, setPendingRecovery] = useState<PendingRecoverySession | null>(null)
  const [recoveryBusy, setRecoveryBusy] = useState(false)
  const [autosaveStatus, setAutosaveStatus] = useState<AutosaveStatus | null>(null)
  const [recentProjects, setRecentProjects] = useState<RecentProjectEntry[]>(() => {
    try {
      const raw = window.localStorage.getItem('noircut.recentProjects.v1')
      const parsed = raw ? (JSON.parse(raw) as RecentProjectEntry[]) : []
      return Array.isArray(parsed) ? parsed.slice(0, 8) : []
    } catch {
      return []
    }
  })

  useEffect(() => {
    window.noircut?.getAutosaveStatus?.().then((st) => {
      if (st) setAutosaveStatus(st)
    })
  }, [])

  useEffect(() => {
    if (!showLauncher) return
    window.noircut?.getAutosaveStatus?.().then((st) => {
      if (st) setAutosaveStatus(st)
    })
  }, [showLauncher])

  const recordRecentProject = useCallback((filePath?: string) => {
    if (!filePath) return
    const name = filePath.split(/[\\/]/).pop()?.replace(/\.noircut$/i, '') || 'NoirCut Projesi'
    setRecentProjects((prev) => {
      const next = [
        { name, path: filePath, openedAt: new Date().toISOString() },
        ...prev.filter((p) => p.path !== filePath)
      ].slice(0, 8)
      try {
        window.localStorage.setItem('noircut.recentProjects.v1', JSON.stringify(next))
      } catch {
        // ignore storage errors
      }
      return next
    })
  }, [])

  const buildCurrentDocument = useCallback(
    (): ProjectDocument => ({
      ...history.docRef.current.present,
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      activeMediaId,
      mediaRefs: mediaItems.map((m) => ({
        id: m.id,
        path: m.path,
        name: m.name,
        fileSize: m.fileSize,
        duration: m.duration,
        partialHash: m.partialHash,
        mediaKind: m.mediaKind
      }))
    }),
    [history.docRef, activeMediaId, mediaItems]
  )

  const buildCurrentProject = useCallback(
    (): NoirCutProject => ({
      version: 1,
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      savedAt: new Date().toISOString(),
      activeMediaId,
      mediaRefs: mediaItems.map((m) => ({
        id: m.id,
        path: m.path,
        name: m.name,
        fileSize: m.fileSize,
        duration: m.duration,
        partialHash: m.partialHash,
        mediaKind: m.mediaKind
      })),
      clips,
      effectClips,
      lanes,
      markers,
      stills,
      subtitles,
      subtitleStyle,
      masterGainDb,
      autoDucking,
      customLuts,
      draftCredit,
      fallbackGrade,
      exportSettings
    }),
    [
      activeMediaId,
      autoDucking,
      clips,
      customLuts,
      draftCredit,
      effectClips,
      exportSettings,
      fallbackGrade,
      lanes,
      markers,
      masterGainDb,
      mediaItems,
      stills,
      subtitleStyle,
      subtitles
    ]
  )

  // Kurtarma oturumu başlatma (projeye ilk klip/işaretçi/altyazı eklendiğinde)
  useEffect(() => {
    if (recoverySessionReadyRef.current) return
    if (clips.length === 0 && markers.length === 0 && subtitles.length === 0) return
    recoverySessionReadyRef.current = true
    void window.noircut?.recoveryInitSession?.({
      projectId: projectIdRef.current,
      projectName,
      projectPath: projectPathRef.current,
      document: buildCurrentDocument()
    })
  }, [buildCurrentDocument, clips.length, markers.length, projectIdRef, projectName, subtitles.length])

  // Katman 2 (Full Snapshot): isDirty iken, sürükleme ve oynatma dışındayken her 45sn veya 50 patch'te tam snapshot yaz
  const writeFullRecoverySnapshot = useCallback(async () => {
    if (!window.noircut?.recoveryWriteSnapshot) return
    if (!history.isDirty || history.isInTransaction || playing) return
    await flushJournalQueue()
    await window.noircut.recoveryWriteSnapshot({
      projectId: projectIdRef.current,
      document: buildCurrentDocument()
    })
    patchesSinceSnapshotRef.current = 0
  }, [
    buildCurrentDocument,
    flushJournalQueue,
    history.isDirty,
    history.isInTransaction,
    patchesSinceSnapshotRef,
    playing,
    projectIdRef
  ])

  useEffect(() => {
    if (patchesSinceSnapshotRef.current >= 50 && !history.isInTransaction && !playing) {
      void writeFullRecoverySnapshot()
    }
  }, [
    history.currentRevisionId,
    history.isInTransaction,
    patchesSinceSnapshotRef,
    playing,
    writeFullRecoverySnapshot
  ])

  useEffect(() => {
    const timer = window.setInterval(() => {
      void writeFullRecoverySnapshot()
    }, 45_000)
    return () => window.clearInterval(timer)
  }, [writeFullRecoverySnapshot])

  // Başlangıçta çökme kurtarma kontrolü
  useEffect(() => {
    let alive = true
    void window.noircut?.recoveryCheckPending?.().then((sessions) => {
      if (alive && sessions && sessions.length > 0) {
        setPendingRecovery(sessions[0])
      }
    })
    return () => {
      alive = false
    }
  }, [])

  // Pencere başlığı ve kapanış koruması için isDirty senkronu
  useEffect(() => {
    document.title = `NoirCut — ${projectName}${history.isDirty ? ' •' : ''}`
    window.noircut?.projectSetDirty?.(history.isDirty)
  }, [history.isDirty, projectName])

  // Global slider transaction gruplaması (<input type="range">)
  useEffect(() => {
    let activeSliderTx = false
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      if (target && target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'range') {
        if (!history.docRef.current.transaction) {
          activeSliderTx = true
          history.beginTransaction('Parametre Ayarı')
        }
      }
    }
    const onPointerUp = () => {
      if (activeSliderTx) {
        activeSliderTx = false
        history.commitTransaction()
      }
    }
    const onAbort = () => {
      if (activeSliderTx) {
        activeSliderTx = false
        history.abortTransaction()
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activeSliderTx) {
        e.preventDefault()
        onAbort()
      }
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('pointerup', onPointerUp, true)
    window.addEventListener('pointercancel', onPointerUp, true)
    window.addEventListener('blur', onAbort)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('pointerup', onPointerUp, true)
      window.removeEventListener('pointercancel', onPointerUp, true)
      window.removeEventListener('blur', onAbort)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [history])

  // Eski autosave anlık görüntü desteği (NoirLauncher uyumluluğu)
  useEffect(() => {
    if (clips.length === 0 && markers.length === 0) return
    if (!window.noircut?.writeAutosave) return
    const timer = window.setTimeout(() => {
      void window.noircut?.writeAutosave?.(buildCurrentProject(), 'Otomatik Yedek')
    }, 8000)
    return () => window.clearTimeout(timer)
  }, [buildCurrentProject, clips.length, markers.length])

  const handleSaveProject = useCallback(async (): Promise<boolean> => {
    if (!window.noircut?.saveProject) return false
    const project = buildCurrentProject()
    const res = await window.noircut.saveProject(project)
    if (res.canceled) return false
    if (res.ok) {
      history.markSaved()
      if (res.path) {
        projectPathRef.current = res.path
        setProjectName(res.path.split(/[\\/]/).pop()?.replace(/\.noircut$/i, '') || 'Proje')
        recordRecentProject(res.path)
      }
      patchesSinceSnapshotRef.current = 0
      pendingJournalRef.current = []
      void window.noircut?.recoveryWriteSnapshot?.({
        projectId: projectIdRef.current,
        document: buildCurrentDocument()
      })
      void window.noircut?.dismissAutosave?.()
      showToast(`Proje kaydedildi: ${res.path?.split(/[\\/]/).pop() ?? ''}`)
      return true
    } else {
      alert(`Proje kaydedilemedi:\n${res.error ?? 'Bilinmeyen hata'}`)
      return false
    }
  }, [
    buildCurrentDocument,
    buildCurrentProject,
    history,
    patchesSinceSnapshotRef,
    pendingJournalRef,
    projectIdRef,
    recordRecentProject,
    showToast
  ])

  // Kapanışta "Kaydet" seçildiğinde main process'ten gelen istek
  useEffect(() => {
    if (!window.noircut?.onAppRequestSaveBeforeQuit) return
    return window.noircut.onAppRequestSaveBeforeQuit(() => {
      void handleSaveProject().then((ok) => {
        if (ok) {
          window.noircut?.projectConfirmQuitSaved?.()
        }
      })
    })
  }, [handleSaveProject])

  const handleArchiveProject = useCallback(async () => {
    if (!window.noircut?.archiveProject) return
    const res = await window.noircut.archiveProject(buildCurrentProject())
    if (res.canceled) return
    if (res.ok) {
      showToast(`Proje paketlendi (${res.copiedFiles ?? 0} medya): ${res.dirPath ?? ''}`)
    } else {
      alert(`Proje paketlenemedi:\n${res.error ?? 'Bilinmeyen hata'}`)
    }
  }, [buildCurrentProject, showToast])

  const applyLoadedProjectResult = useCallback(
    (
      res: Awaited<ReturnType<NonNullable<typeof window.noircut>['loadProject']>>,
      opts?: { markDirty?: boolean; overrideName?: string }
    ) => {
      if (!res.ok || !res.project) {
        alert(`Proje açılamadı:\n${res.error ?? 'Bilinmeyen hata'}`)
        return false
      }
      const proj = res.project
      const nextLanes = normalizeLanesMap(proj.lanes, proj.clips)
      const repaired = repairTimelineState({
        clips: proj.clips ?? [],
        lanes: nextLanes
      })
      if (repaired.repairs.length > 0) {
        console.warn('[TimelineRepair] Proje yüklenirken otomatik onarımlar uygulandı:', repaired.repairs)
      }
      const nextDoc: ProjectDocument = {
        schemaVersion: proj.schemaVersion ?? CURRENT_PROJECT_SCHEMA_VERSION,
        activeMediaId: proj.activeMediaId ?? null,
        mediaRefs: proj.mediaRefs ?? [],
        clips: repaired.clips,
        effectClips: proj.effectClips ?? [],
        lanes: repaired.lanes,
        customLuts: proj.customLuts ?? {},
        draftCredit: proj.draftCredit ?? defaultCreditConfig('noir-opening'),
        fallbackGrade: proj.fallbackGrade ?? defaultColorGrade(),
        exportSettings: proj.exportSettings ?? defaultExportSettings(),
        markers: proj.markers ?? [],
        stills: proj.stills ?? [],
        autoDucking: Boolean(proj.autoDucking),
        subtitles: proj.subtitles ?? [],
        subtitleStyle: proj.subtitleStyle ?? defaultSubtitleStyle(),
        masterGainDb: typeof proj.masterGainDb === 'number' ? proj.masterGainDb : 0
      }

      replaceAllMedia(res.mediaItems ?? [], proj.activeMediaId ?? null)
      history.resetDocument(nextDoc, !opts?.markDirty)
      setActiveMarkerId(null)
      setSelectedClipId(null)
      seekTo(0)

      const resolvedName =
        opts?.overrideName ||
        res.path?.split(/[\\/]/).pop()?.replace(/\.noircut$/i, '') ||
        'Adsız Proje'
      projectPathRef.current = res.path ?? null
      setProjectName(resolvedName)
      recoverySessionReadyRef.current = true
      patchesSinceSnapshotRef.current = 0
      pendingJournalRef.current = []

      void window.noircut?.recoveryInitSession?.({
        projectId: projectIdRef.current,
        projectName: resolvedName,
        projectPath: projectPathRef.current,
        document: nextDoc
      })

      if (res.path) recordRecentProject(res.path)
      setShowLauncher(false)

      const offlineLoaded = (res.mediaItems ?? []).filter((m) => m.isOffline)
      if (offlineLoaded.length > 0) {
        setRelinkOpen(true)
        showToast(`${offlineLoaded.length} kayıp medya tespit edildi — Relink penceresi açıldı`)
      } else if (res.mediaErrors && res.mediaErrors.length > 0) {
        alert(`Bazı medya dosyaları bulunamadı:\n${res.mediaErrors.join('\n')}`)
      }
      showToast(
        res.path
          ? `Proje yüklendi: ${res.path.split(/[\\/]/).pop() ?? ''}`
          : 'Otomatik yedekten oturum kurtarıldı'
      )
      return true
    },
    [
      history,
      patchesSinceSnapshotRef,
      pendingJournalRef,
      projectIdRef,
      recordRecentProject,
      replaceAllMedia,
      seekTo,
      setActiveMarkerId,
      setRelinkOpen,
      setSelectedClipId,
      setShowLauncher,
      showToast
    ]
  )

  const handleRestoreAutosave = useCallback(
    async (snapshotId: string) => {
      if (!window.noircut?.restoreAutosave) return
      const res = await window.noircut.restoreAutosave(snapshotId)
      if (applyLoadedProjectResult(res)) {
        const st = await window.noircut.getAutosaveStatus?.()
        if (st) setAutosaveStatus(st)
      }
    },
    [applyLoadedProjectResult]
  )

  const handleDismissAutosave = useCallback(async () => {
    await window.noircut?.dismissAutosave?.()
    setAutosaveStatus((prev) => (prev ? { ...prev, hasUncleanExit: false } : prev))
  }, [])

  const handleLoadProject = useCallback(async () => {
    if (!window.noircut?.loadProject) return
    const res = await window.noircut.loadProject()
    if (res.canceled) return
    applyLoadedProjectResult(res)
  }, [applyLoadedProjectResult])

  const handleOpenRecentProject = useCallback(
    async (filePath: string) => {
      if (!window.noircut?.loadProjectByPath) return
      const res = await window.noircut.loadProjectByPath(filePath)
      applyLoadedProjectResult(res)
    },
    [applyLoadedProjectResult]
  )

  const handleStartFreshStudio = useCallback(() => {
    const freshDoc = createDefaultProjectDocument()
    history.resetDocument(freshDoc, true)
    setActiveMarkerId(null)
    setSelectedClipId(null)
    projectPathRef.current = null
    setProjectName('Adsız Proje')
    recoverySessionReadyRef.current = false
    patchesSinceSnapshotRef.current = 0
    pendingJournalRef.current = []
    replaceAllMedia([], null)
    seekTo(0)
    setShowLauncher(false)
    showToast('Yeni stüdyo kurgusu başlatıldı')
  }, [
    history,
    patchesSinceSnapshotRef,
    pendingJournalRef,
    replaceAllMedia,
    seekTo,
    setActiveMarkerId,
    setSelectedClipId,
    showLauncher,
    setShowLauncher,
    showToast
  ])

  const handleRecoverSession = useCallback(async () => {
    if (
      !pendingRecovery ||
      !window.noircut?.recoveryLoadRecovery ||
      !window.noircut?.projectHydrateDocument
    ) {
      return
    }
    setRecoveryBusy(true)
    try {
      const rec = await window.noircut.recoveryLoadRecovery(pendingRecovery.projectId)
      if (!rec.ok || !rec.document) {
        showToast(rec.error || 'Kurtarma verisi okunamadı')
        setPendingRecovery(null)
        return
      }
      projectIdRef.current = pendingRecovery.projectId
      const hydrated = await window.noircut.projectHydrateDocument(rec.document, rec.projectPath)
      if (applyLoadedProjectResult(hydrated, { markDirty: true, overrideName: rec.projectName })) {
        setPendingRecovery(null)
        showToast(
          `Oturum kurtarıldı (${rec.appliedJournalCount ?? 0} günlük işlemi uygulandı)`
        )
      }
    } finally {
      setRecoveryBusy(false)
    }
  }, [applyLoadedProjectResult, pendingRecovery, projectIdRef, showToast])

  const handleOpenOriginalFromRecovery = useCallback(async () => {
    if (!pendingRecovery) return
    setRecoveryBusy(true)
    try {
      const origPath = pendingRecovery.projectPath
      await window.noircut?.recoveryClearSession?.(pendingRecovery.projectId)
      setPendingRecovery(null)
      if (origPath && window.noircut?.loadProjectByPath) {
        const res = await window.noircut.loadProjectByPath(origPath)
        applyLoadedProjectResult(res)
      } else {
        await handleLoadProject()
      }
    } finally {
      setRecoveryBusy(false)
    }
  }, [applyLoadedProjectResult, handleLoadProject, pendingRecovery])

  const handleSaveAsFromRecovery = useCallback(async () => {
    if (
      !pendingRecovery ||
      !window.noircut?.recoveryLoadRecovery ||
      !window.noircut?.saveProject ||
      !window.noircut?.projectHydrateDocument
    ) {
      return
    }
    setRecoveryBusy(true)
    try {
      const rec = await window.noircut.recoveryLoadRecovery(pendingRecovery.projectId)
      if (!rec.ok || !rec.document) {
        showToast(rec.error || 'Kurtarma verisi okunamadı')
        return
      }
      const d = rec.document
      const projToSave: NoirCutProject = {
        version: 1,
        schemaVersion: d.schemaVersion ?? CURRENT_PROJECT_SCHEMA_VERSION,
        savedAt: new Date().toISOString(),
        activeMediaId: d.activeMediaId,
        mediaRefs: d.mediaRefs,
        clips: d.clips,
        effectClips: d.effectClips,
        lanes: d.lanes,
        customLuts: d.customLuts,
        draftCredit: d.draftCredit,
        fallbackGrade: d.fallbackGrade,
        exportSettings: d.exportSettings,
        markers: d.markers,
        stills: d.stills,
        autoDucking: d.autoDucking,
        subtitles: d.subtitles,
        subtitleStyle: d.subtitleStyle,
        masterGainDb: d.masterGainDb
      }
      const saveRes = await window.noircut.saveProject(projToSave)
      if (saveRes.canceled) return
      if (!saveRes.ok) {
        alert(`Proje kaydedilemedi:\n${saveRes.error ?? 'Bilinmeyen hata'}`)
        return
      }
      await window.noircut?.recoveryClearSession?.(pendingRecovery.projectId)
      const hydrated = await window.noircut.projectHydrateDocument(d, saveRes.path ?? null)
      if (applyLoadedProjectResult(hydrated, { markDirty: false })) {
        setPendingRecovery(null)
      }
    } finally {
      setRecoveryBusy(false)
    }
  }, [applyLoadedProjectResult, pendingRecovery, showToast])

  return {
    projectName,
    pendingRecovery,
    recoveryBusy,
    autosaveStatus,
    recentProjects,
    handleSaveProject,
    handleArchiveProject,
    handleRestoreAutosave,
    handleDismissAutosave,
    handleLoadProject,
    handleOpenRecentProject,
    handleStartFreshStudio,
    handleRecoverSession,
    handleOpenOriginalFromRecovery,
    handleSaveAsFromRecovery
  }
}
