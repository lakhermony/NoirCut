import { useCallback, useEffect, useRef, useState } from 'react'
import type { EffectClip } from '../../../shared/effects'
import type { Lut3D } from '../../../shared/lut'
import {
  EXPORT_RESOLUTION_DIM,
  isCreditClip,
  projectEnd,
  type CreditExportOverlay,
  type ExportSettings,
  type LaneMap,
  type SubtitleSegment,
  type SubtitleStyleConfig,
  type TimelineClip
} from '../../../shared/timeline'
import type { ExportQueueJob } from '../components/ExportWorkspace'
import { renderCreditToPng, renderSubtitlesToPngOverlays } from '../lib/credit-export'
import { ensureCreditFontsReady } from '../lib/custom-fonts'

export interface UseExportFlowParams {
  clips: TimelineClip[]
  effectClips: EffectClip[]
  lanes: LaneMap
  customLuts: Record<string, Lut3D>
  subtitles: SubtitleSegment[]
  subtitleStyle: SubtitleStyleConfig
  masterGainDb: number
  exportSettings: ExportSettings
  autoDucking: boolean
  inPoint: number | null
  outPoint: number | null
  hasOfflineTimelineClip: boolean
  onOpenRelink: () => void
  showToast: (msg: string) => void
}

/**
 * Tekli dışa aktarma, toplu render kuyruğu (queue), ilerleme/ETA takibi ve
 * jenerik/altyazı PNG bindirme üretimini yöneten domain hook'u.
 */
export function useExportFlow(params: UseExportFlowParams) {
  const {
    clips,
    effectClips,
    lanes,
    customLuts,
    subtitles,
    subtitleStyle,
    masterGainDb,
    exportSettings,
    autoDucking,
    inPoint,
    outPoint,
    hasOfflineTimelineClip,
    onOpenRelink,
    showToast
  } = params

  const [exportOpen, setExportOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportProgress, setExportProgress] = useState(0)
  const [exportResultPath, setExportResultPath] = useState<string | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const [exportQueue, setExportQueue] = useState<ExportQueueJob[]>([])
  const [queueRunning, setQueueRunning] = useState(false)
  const [queuePaused, setQueuePaused] = useState(false)
  const [renderLogs, setRenderLogs] = useState<string[]>([])
  const activeQueueJobIdRef = useRef<string | null>(null)
  const activeJobStartWallRef = useRef<number>(0)

  useEffect(() => {
    if (!window.noircut?.onExportProgress) return
    return window.noircut.onExportProgress((pct) => {
      setExportProgress(pct)
      const qid = activeQueueJobIdRef.current
      if (qid) {
        const elapsedSec = Math.max(0.1, (performance.now() - activeJobStartWallRef.current) / 1000)
        const etaSec = pct >= 4 && pct < 100 ? ((100 - pct) / pct) * elapsedSec : null
        setExportQueue((prev) =>
          prev.map((j) => (j.id === qid ? { ...j, progress: pct, etaSec } : j))
        )
      }
    })
  }, [])

  const buildCreditOverlays = useCallback(
    async (resKey: ExportSettings['resolution']) => {
      const creditList = clips
        .filter((c) => isCreditClip(c) && c.credit)
        .map((c) => c.credit!)
      if (creditList.length > 0) {
        await ensureCreditFontsReady(creditList)
      }
      const { width, height } = EXPORT_RESOLUTION_DIM[resKey]
      const creditOverlays: Record<string, CreditExportOverlay> = {}
      for (const c of clips) {
        if (isCreditClip(c) && c.credit) {
          creditOverlays[c.id] = renderCreditToPng(c.credit, width, height)
        }
      }
      return creditOverlays
    },
    [clips]
  )

  const buildSubtitleOverlays = useCallback(
    (settings: ExportSettings) => {
      if (settings.burnInSubtitles === false || subtitles.length === 0) return []
      const { width, height } = EXPORT_RESOLUTION_DIM[settings.resolution]
      return renderSubtitlesToPngOverlays(subtitles, subtitleStyle, width, height)
    },
    [subtitleStyle, subtitles]
  )

  const handleStartExport = useCallback(async () => {
    if (exporting || !window.noircut?.exportProject) return
    if (hasOfflineTimelineClip) {
      setExportOpen(false)
      onOpenRelink()
      showToast('Kayıp medya dosyaları bağlanmadan dışa aktarma başlatılamaz')
      return
    }
    setExporting(true)
    setExportProgress(0)
    setExportResultPath(null)
    setExportError(null)
    try {
      const creditOverlays = await buildCreditOverlays(exportSettings.resolution)
      const subtitleOverlays = buildSubtitleOverlays(exportSettings)
      const useRange = Boolean(
        exportSettings.useInOutRange && (inPoint !== null || outPoint !== null)
      )
      const res = await window.noircut.exportProject({
        clips,
        effectClips,
        lanes,
        customLuts,
        creditOverlays,
        subtitleOverlays,
        subtitles,
        subtitleStyle,
        masterGainDb,
        settings: exportSettings,
        autoDucking,
        rangeStart: useRange ? (inPoint ?? 0) : null,
        rangeEnd: useRange ? (outPoint ?? projectEnd(clips)) : null
      })
      if (res.canceled) return
      if (res.ok && res.path) {
        setExportResultPath(res.path)
        setRenderLogs((prev) => [
          ...prev,
          `[${new Date().toLocaleTimeString()}] TAMAMLANDI: ${res.path}`
        ])
      } else {
        setExportError(res.error ?? 'Bilinmeyen hata')
        setRenderLogs((prev) => [
          ...prev,
          `[${new Date().toLocaleTimeString()}] HATA: ${res.error ?? 'Bilinmeyen hata'}`
        ])
      }
    } finally {
      setExporting(false)
    }
  }, [
    autoDucking,
    buildCreditOverlays,
    buildSubtitleOverlays,
    clips,
    customLuts,
    effectClips,
    exportSettings,
    exporting,
    hasOfflineTimelineClip,
    inPoint,
    lanes,
    masterGainDb,
    onOpenRelink,
    outPoint,
    showToast,
    subtitleStyle,
    subtitles
  ])

  const handleAddToQueue = useCallback(async () => {
    if (!window.noircut?.selectExportPath) return
    if (clips.length === 0) {
      showToast('Kuyruğa eklenecek klip bulunmuyor')
      return
    }
    const ext = exportSettings.format === 'mov' ? 'mov' : 'mp4'
    const defaultName = `NoirCut-${exportSettings.resolution}-${exportSettings.fps}fps.${ext}`
    const targetPath = await window.noircut.selectExportPath(exportSettings.format, defaultName)
    if (!targetPath) return
    const useRange = Boolean(
      exportSettings.useInOutRange && (inPoint !== null || outPoint !== null)
    )
    const job: ExportQueueJob = {
      id: `qjob-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: `${EXPORT_RESOLUTION_DIM[exportSettings.resolution].label} · ${exportSettings.fps}fps · ${(exportSettings.codec ?? 'h264').toUpperCase()} · ${exportSettings.format.toUpperCase()}`,
      outputPath: targetPath,
      settings: { ...exportSettings },
      rangeStart: useRange ? (inPoint ?? 0) : null,
      rangeEnd: useRange ? (outPoint ?? projectEnd(clips)) : null,
      status: 'pending',
      progress: 0
    }
    setExportQueue((prev) => [...prev, job])
    showToast('Render kuyruğuna eklendi')
  }, [clips, exportSettings, inPoint, outPoint, showToast])

  const handlePauseResumeQueue = useCallback(async () => {
    if (!queueRunning) return
    if (!queuePaused) {
      await window.noircut?.pauseExport?.()
      setQueuePaused(true)
      const qid = activeQueueJobIdRef.current
      if (qid) {
        setExportQueue((prev) =>
          prev.map((j) => (j.id === qid ? { ...j, status: 'paused' } : j))
        )
      }
      showToast('Render duraklatıldı')
    } else {
      await window.noircut?.resumeExport?.()
      setQueuePaused(false)
      const qid = activeQueueJobIdRef.current
      if (qid) {
        setExportQueue((prev) =>
          prev.map((j) => (j.id === qid ? { ...j, status: 'running' } : j))
        )
      }
      showToast('Render devam ediyor')
    }
  }, [queuePaused, queueRunning, showToast])

  const handleRetryQueueJob = useCallback((jobId: string) => {
    setExportQueue((prev) =>
      prev.map((j) =>
        j.id === jobId ? { ...j, status: 'pending', progress: 0, error: undefined, etaSec: null } : j
      )
    )
  }, [])

  const handleCancelQueueJob = useCallback(async (jobId: string) => {
    if (activeQueueJobIdRef.current === jobId) {
      await window.noircut?.cancelExport?.()
    } else {
      setExportQueue((prev) =>
        prev.map((j) => (j.id === jobId ? { ...j, status: 'canceled' } : j))
      )
    }
  }, [])

  const handleStartQueue = useCallback(async () => {
    if (queueRunning || exporting || !window.noircut?.exportProject) return
    const pendingJobs = exportQueue.filter((j) => j.status === 'pending')
    if (pendingJobs.length === 0) return
    setQueueRunning(true)
    setQueuePaused(false)
    setExporting(true)
    try {
      for (const job of pendingJobs) {
        activeQueueJobIdRef.current = job.id
        activeJobStartWallRef.current = performance.now()
        setExportProgress(0)
        setRenderLogs((prev) => [
          ...prev,
          `[${new Date().toLocaleTimeString()}] BAŞLATILDI: ${job.label} → ${job.outputPath}`
        ])
        setExportQueue((prev) =>
          prev.map((j) =>
            j.id === job.id
              ? { ...j, status: 'running', progress: 0, startedAt: Date.now(), etaSec: null }
              : j
          )
        )
        const creditOverlays = await buildCreditOverlays(job.settings.resolution)
        const subtitleOverlays = buildSubtitleOverlays(job.settings)
        const res = await window.noircut.exportProject({
          clips,
          effectClips,
          lanes,
          customLuts,
          creditOverlays,
          subtitleOverlays,
          subtitles,
          subtitleStyle,
          masterGainDb,
          settings: job.settings,
          autoDucking,
          outputPath: job.outputPath,
          rangeStart: job.rangeStart,
          rangeEnd: job.rangeEnd
        })
        setRenderLogs((prev) => [
          ...prev,
          res.ok
            ? `[${new Date().toLocaleTimeString()}] TAMAMLANDI: ${job.outputPath}`
            : `[${new Date().toLocaleTimeString()}] ${res.canceled ? 'İPTAL' : 'HATA'}: ${res.error ?? job.outputPath}`
        ])
        setExportQueue((prev) =>
          prev.map((j) =>
            j.id === job.id
              ? {
                  ...j,
                  status: res.canceled ? 'canceled' : res.ok ? 'done' : 'error',
                  progress: res.ok ? 100 : j.progress,
                  etaSec: null,
                  error: res.error
                }
              : j
          )
        )
        if (res.canceled) break
      }
    } finally {
      activeQueueJobIdRef.current = null
      setExporting(false)
      setQueueRunning(false)
      setQueuePaused(false)
    }
  }, [
    autoDucking,
    buildCreditOverlays,
    buildSubtitleOverlays,
    clips,
    customLuts,
    effectClips,
    exportQueue,
    exporting,
    lanes,
    masterGainDb,
    queueRunning,
    subtitleStyle,
    subtitles
  ])

  const clearRenderLogs = useCallback(() => setRenderLogs([]), [])

  return {
    exportOpen,
    setExportOpen,
    exporting,
    exportProgress,
    exportResultPath,
    setExportResultPath,
    exportError,
    setExportError,
    exportQueue,
    setExportQueue,
    queueRunning,
    queuePaused,
    renderLogs,
    clearRenderLogs,
    handleStartExport,
    handleAddToQueue,
    handlePauseResumeQueue,
    handleRetryQueueJob,
    handleCancelQueueJob,
    handleStartQueue
  }
}
