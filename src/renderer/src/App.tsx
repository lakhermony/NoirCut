import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  estimateBpmFromTimestamps,
  splitClipListAtTimes,
  splitEffectClipsAtTimes
} from '../../shared/beat-sync'
import { repairTimelineState } from '../../shared/timelineInvariants'
import {
  cloneColorGrade,
  computeAutoWhiteBalance,
  computeWhiteBalanceFromRgb,
  defaultColorGrade,
  evaluateColorGrade,
  type ColorGrade
} from '../../shared/color'
import {
  cloneCreditConfig,
  defaultCreditConfig,
  type CreditConfig,
  type CreditTemplateId
} from '../../shared/credits'
import { BUILTIN_LUTS, type Lut3D } from '../../shared/lut'
import {
  EXPORT_RESOLUTION_DIM,
  NOIR_SOUNDSCAPE_PRESETS,
  clipAt,
  clipEnd,
  clipEndExact,
  cloneKeyframes,
  defaultClipMask,
  defaultClipTransform,
  defaultExportSettings,
  defaultLanes,
  defaultSubtitleStyle,
  getOrderedAudioLanes,
  getOrderedVideoLanesAsc,
  isAudioLane,
  isCreditClip,
  isLaneAudible,
  isVideoLane,
  laneNumber,
  nextAudioLaneId,
  nextFxLaneId,
  nextVideoLaneId,
  normalizeLanesMap,
  projectEnd,
  rippleCloseGap,
  round3,
  type CaseMarker,
  type CaseMarkerColor,
  type CreditExportOverlay,
  type ExportSettings,
  type GradeStill,
  type LaneId,
  type LaneMap,
  type NoirSoundscapeId,
  type SubtitleSegment,
  type SubtitleStyleConfig,
  type TimelineClip
} from '../../shared/timeline'
import { splitKeyframesAt } from '../../shared/audioAutomation'
import { createDefaultProjectDocument } from '../../shared/history-core'
import {
  solveRippleDelete,
  solveSplitEdgeTrim,
  type SolverPreviewFrames
} from '../../shared/timelineEditSolver'
import {
  copyClipsToClipboard,
  pasteClipsFromClipboard,
  type TimelineClipboardEntry
} from '../../shared/timelineClipboard'
import type { EditTool } from './components/timeline/TimelineToolbar'
import type { NoirCutProject } from '../../shared/project'
import {
  CURRENT_PROJECT_SCHEMA_VERSION,
  type HistoryEntry as PatchHistoryEntry,
  type PendingRecoverySession,
  type ProjectDocument,
  type RecoveryJournalLine
} from '../../shared/recovery'
import type {
  AutosaveStatus,
  EngineInfo,
  MediaItem,
  RecentProjectEntry,
  RelinkApplyEntry,
  SilenceRegion
} from '../../shared/types'
import AudioWorkspace from './components/AudioWorkspace'
import CommandIsland, { MAIN_TABS } from './components/CommandIsland'
import AboutModal from './components/AboutModal'
import { MediaRelinkModal } from './components/MediaRelinkModal'
import ExportModal from './components/ExportModal'
import ExportWorkspace, { type ExportQueueJob } from './components/ExportWorkspace'
import EffectsLibraryPanel from './components/effects/EffectsLibraryPanel'
import EffectStackPanel from './components/effects/EffectStackPanel'
import GradeWorkspace from './components/GradeWorkspace'
import {
  createEffectClip,
  createEffectInstance,
  findEffectKeyframeAt,
  sortEffectsByOrder,
  type EffectClip,
  type EffectEasing,
  type EffectType,
  type TimelineTransitionKind
} from '../../shared/effects'
import LeftPanel from './components/LeftPanel'
import Monitor from './components/Monitor'
import NoirLauncher, { type ProjectTemplateId } from './components/NoirLauncher'
import RightPanel from './components/RightPanel'
import SubtitlesWorkspace from './components/SubtitlesWorkspace'
import Timeline from './components/Timeline'
import { useMediaLibrary } from './hooks/useMediaLibrary'
import { getPlayableUrl, usePlayer } from './hooks/usePlayer'
import { trackVideoMaskRegion } from './lib/motion-tracker'
import { renderCreditToPng, renderSubtitlesToPngOverlays } from './lib/credit-export'
import { ensureCreditFontsReady } from './lib/custom-fonts'
import {
  THEME_OPTIONS,
  type ProxyPlaybackMode,
  type ProxyResolutionScale,
  type Tab,
  type ThemeId
} from './types'
import {
  DEFAULT_TIMELINE_HEIGHT,
  THEME_STORAGE_KEY,
  cloneClipItem,
  cloneClipList,
  cloneLaneMap,
  cloneMarkerList,
  getInitialTheme
} from './lib/app-helpers'
import { usePanelResizers } from './hooks/usePanelResizers'
import { useHistoryStore } from './store/historyStore'
import RecoveryModal from './components/RecoveryModal'

export default function App() {
  const [tab, setTab] = useState<Tab>('CUT')
  const [theme, setTheme] = useState<ThemeId>(getInitialTheme)
  const {
    leftWidth,
    setLeftWidth,
    rightWidth,
    setRightWidth,
    timelineHeight,
    setTimelineHeight,
    startLeftResize,
    startRightResize,
    startTimelineResize
  } = usePanelResizers()

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      // ignore storage errors
    }
  }, [theme])
  const projectIdRef = useRef<string>(
    `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  )
  const projectPathRef = useRef<string | null>(null)
  const [projectName, setProjectName] = useState('Adsız Proje')
  const [pendingRecovery, setPendingRecovery] = useState<PendingRecoverySession | null>(null)
  const [recoveryBusy, setRecoveryBusy] = useState(false)
  const pendingJournalRef = useRef<RecoveryJournalLine[]>([])
  const patchesSinceSnapshotRef = useRef(0)
  const journalFlushTimerRef = useRef<number | null>(null)
  const recoverySessionReadyRef = useRef(false)

  const flushJournalQueue = useCallback(async () => {
    if (journalFlushTimerRef.current !== null) {
      window.clearTimeout(journalFlushTimerRef.current)
      journalFlushTimerRef.current = null
    }
    const batch = pendingJournalRef.current
    if (batch.length === 0) return
    pendingJournalRef.current = []
    try {
      await window.noircut?.recoveryAppendPatch?.({
        projectId: projectIdRef.current,
        entries: batch
      })
    } catch {
      // Kurtarma günlüğü yazılamazsa bir sonraki flush'ta tekrar dener
      pendingJournalRef.current = [...batch, ...pendingJournalRef.current]
    }
  }, [])

  const onCommitPatchEntry = useCallback(
    (entry: PatchHistoryEntry) => {
      pendingJournalRef.current.push({
        revisionId: entry.revisionId,
        label: entry.label,
        timestamp: entry.timestamp,
        patches: entry.patches
      })
      patchesSinceSnapshotRef.current += 1
      if (journalFlushTimerRef.current !== null) {
        window.clearTimeout(journalFlushTimerRef.current)
      }
      journalFlushTimerRef.current = window.setTimeout(() => {
        void flushJournalQueue()
      }, 1000)
    },
    [flushJournalQueue]
  )

  const history = useHistoryStore(onCommitPatchEntry)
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

  const pendingHistoryLabelRef = useRef<string | null>(null)
  const makeDocSetter = useCallback(
    <K extends keyof ProjectDocument>(field: K, defaultLabel: string) =>
      (valueOrFn: ProjectDocument[K] | ((prev: ProjectDocument[K]) => ProjectDocument[K])) => {
        const label = pendingHistoryLabelRef.current ?? defaultLabel
        pendingHistoryLabelRef.current = null
        history.commit(label, (draft) => {
          const cur = draft[field] as ProjectDocument[K]
          const next =
            typeof valueOrFn === 'function'
              ? (valueOrFn as (prev: ProjectDocument[K]) => ProjectDocument[K])(cur)
              : valueOrFn
          ;(draft as Record<string, unknown>)[field] = next
        })
      },
    [history.commit]
  )

  const setFallbackGrade = useMemo(() => makeDocSetter('fallbackGrade', 'Renk Düzenleme'), [makeDocSetter])
  const setCustomLuts = useMemo(() => makeDocSetter('customLuts', 'LUT Ekle/Güncelle'), [makeDocSetter])
  const setDraftCredit = useMemo(() => makeDocSetter('draftCredit', 'Jenerik/Metin Düzenleme'), [makeDocSetter])
  const setClips = useMemo(() => makeDocSetter('clips', 'Timeline Düzenleme'), [makeDocSetter])
  const setLanes = useMemo(() => makeDocSetter('lanes', 'Kanal Düzenleme'), [makeDocSetter])
  const setMarkers = useMemo(() => makeDocSetter('markers', 'İşaretçi Düzenleme'), [makeDocSetter])
  const setStills = useMemo(() => makeDocSetter('stills', 'Referans Kare'), [makeDocSetter])
  const setAutoDucking = useMemo(() => makeDocSetter('autoDucking', 'Auto-Ducking'), [makeDocSetter])
  const setMasterGainDb = useMemo(() => makeDocSetter('masterGainDb', 'Master Ses Seviyesi'), [makeDocSetter])
  const setSubtitles = useMemo(() => makeDocSetter('subtitles', 'Altyazı Düzenleme'), [makeDocSetter])
  const setSubtitleStyle = useMemo(() => makeDocSetter('subtitleStyle', 'Altyazı Stili'), [makeDocSetter])
  const setEffectClips = useMemo(() => makeDocSetter('effectClips', 'Efekt Bloğu Düzenleme'), [makeDocSetter])
  const setExportSettings = useMemo(() => makeDocSetter('exportSettings', 'Export Ayarları'), [makeDocSetter])

  const [engine, setEngine] = useState<EngineInfo | null>(null)
  const [activeMarkerId, setActiveMarkerId] = useState<string | null>(null)
  const [analyzingMarkers, setAnalyzingMarkers] = useState(false)
  const [copiedGrade, setCopiedGrade] = useState<ColorGrade | null>(null)
  const [proxyPlaybackMode, setProxyPlaybackMode] = useState<ProxyPlaybackMode>('auto')
  const [proxyScale, setProxyScale] = useState<ProxyResolutionScale>('1/2')
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([])
  const [selectedEffectClipId, setSelectedEffectClipId] = useState<string | null>(null)
  const [selectedTransitionClipId, setSelectedTransitionClipId] = useState<string | null>(null)
  const [focusedEffectId, setFocusedEffectId] = useState<string | null>(null)
  const [editTool, setEditTool] = useState<EditTool>('select')
  const [twoUpPreview, setTwoUpPreview] = useState<SolverPreviewFrames | null>(null)
  const [timelineClipboard, setTimelineClipboard] = useState<TimelineClipboardEntry[]>([])
  const selectedClipId = selectedClipIds[0] ?? null

  const setSelectedClipId = useCallback((id: string | null) => {
    setSelectedClipIds(id ? [id] : [])
  }, [])

  const handleSelectClip = useCallback(
    (id: string | null, opts?: { toggle?: boolean }) => {
      if (id === null) {
        setSelectedClipIds([])
        return
      }
      if (opts?.toggle) {
        setSelectedClipIds((prev) =>
          prev.includes(id) ? prev.filter((item) => item !== id) : [id, ...prev]
        )
        return
      }
      setSelectedClipIds([id])
    },
    []
  )

  const handleSelectClips = useCallback((ids: string[]) => {
    const unique = Array.from(new Set(ids))
    setSelectedClipIds(unique)
  }, [])

  const [inPoint, setInPoint] = useState<number | null>(null)
  const [outPoint, setOutPoint] = useState<number | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [relinkOpen, setRelinkOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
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
  const [rippleMode, setRippleMode] = useState(false)
  const [autosaveStatus, setAutosaveStatus] = useState<AutosaveStatus | null>(null)
  const [statusToast, setStatusToast] = useState<string | null>(null)
  const [wbPickerActive, setWbPickerActive] = useState(false)
  const [showLauncher, setShowLauncher] = useState(true)
  const [appVersion, setAppVersion] = useState('1.0.16')
  const [recentProjects, setRecentProjects] = useState<RecentProjectEntry[]>(() => {
    try {
      const raw = window.localStorage.getItem('noircut.recentProjects.v1')
      return raw ? (JSON.parse(raw) as RecentProjectEntry[]) : []
    } catch {
      return []
    }
  })

  useEffect(() => {
    window.noircut?.getAppVersion?.().then((v) => {
      if (v) setAppVersion(v)
    })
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
  const nextId = useRef(100)

  const lib = useMediaLibrary()
  const mediaMap = useMemo(() => new Map(lib.items.map((m) => [m.id, m])), [lib.items])
  const player = usePlayer(clips, lanes, lib.items, autoDucking, proxyPlaybackMode, masterGainDb)

  const handleProxyPlaybackModeChange = useCallback(
    (mode: ProxyPlaybackMode) => {
      setProxyPlaybackMode(mode)
      void window.noircut?.setProxyConfig?.({ playbackMode: mode })
    },
    []
  )

  const handleProxyScaleChange = useCallback(
    (scale: ProxyResolutionScale) => {
      setProxyScale(scale)
      void window.noircut?.setProxyConfig?.({ resolutionScale: scale })
    },
    []
  )

  const handleBatchProxyGenerate = useCallback(async () => {
    const res = await window.noircut?.generateBatchProxies?.(undefined, proxyScale)
    if (res && res.started > 0) {
      setStatusToast(`${res.started} medya için toplu proxy üretimi başlatıldı (${proxyScale})`)
    } else {
      setStatusToast('Proxy üretilecek video bulunamadı')
    }
  }, [proxyScale])

  const makeClip = useCallback(
    (m: MediaItem, lane: LaneId, start: number): TimelineClip => ({
      id: `clip-${nextId.current++}`,
      mediaId: m.id,
      lane,
      name: m.name,
      start: round3(start),
      in: 0,
      duration: round3(m.duration),
      gainDb: 0,
      fadeIn: 0,
      fadeOut: 0,
      audioDetached: false,
      grade: isVideoLane(lane) ? defaultColorGrade() : undefined,
      transform: isVideoLane(lane) ? defaultClipTransform() : undefined,
      speed: 100,
      reverse: false,
      transitionType: 'none',
      transitionDuration: 0.8,
      pan: 0,
      audioPreset: 'none'
    }),
    []
  )

  useEffect(() => {
    window.noircut?.getEngineInfo().then(setEngine)
  }, [])

  // Pencere dışından dosya sürükle-bırak yapıldığında tarayıcı gezinmesini engelle
  useEffect(() => {
    const preventNav = (e: DragEvent) => {
      e.preventDefault()
    }
    window.addEventListener('dragover', preventNav)
    window.addEventListener('drop', preventNav)
    return () => {
      window.removeEventListener('dragover', preventNav)
      window.removeEventListener('drop', preventNav)
    }
  }, [])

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

  // Aktif medya seçimi yalnızca seçimi günceller; timeline kurgusunu sıfırlamaz.

  const total = useMemo(() => projectEnd(clips), [clips])

  // Renk düzenleme hedef klibi: seçili video/görsel klibi -> playhead'deki aktif video klibi -> ilk video klibi
  const targetGradeClip = useMemo(() => {
    if (selectedClipId) {
      const sel = clips.find((c) => c.id === selectedClipId && isVideoLane(c.lane) && !isCreditClip(c))
      if (sel) return sel
    }
    return (
      player.activePrimaryClip ??
      clips.find((c) => isVideoLane(c.lane) && !isCreditClip(c)) ??
      null
    )
  }, [clips, selectedClipId, player.activePrimaryClip])

  // Kurgu (EDIT) hedef klibi: seçili herhangi bir klip -> playhead'deki aktif video klibi -> ilk klip
  const targetEditClip = useMemo(() => {
    if (selectedClipId) {
      const sel = clips.find((c) => c.id === selectedClipId)
      if (sel) return sel
    }
    return player.activePrimaryClip ?? clips[0] ?? null
  }, [clips, selectedClipId, player.activePrimaryClip])

  const v1Clips = useMemo(
    () =>
      clips
        .filter((c) => isVideoLane(c.lane) && !isCreditClip(c))
        .sort((a, b) => a.start - b.start || laneNumber(a.lane) - laneNumber(b.lane)),
    [clips]
  )

  const activeGrade: ColorGrade = useMemo(
    () => targetGradeClip?.grade ?? fallbackGrade,
    [targetGradeClip, fallbackGrade]
  )

  const stateSnapshotRef = useRef({
    clips,
    fallbackGrade,
    lanes,
    markers,
    autoDucking,
    selectedClipId,
    selectedClipIds,
    inPoint,
    outPoint
  })
  stateSnapshotRef.current = {
    clips,
    fallbackGrade,
    lanes,
    markers,
    autoDucking,
    selectedClipId,
    selectedClipIds,
    inPoint,
    outPoint
  }

  const recordHistory = useCallback(
    (label: string, _coalesceKey?: string) => {
      if (history.docRef.current.transaction) return
      pendingHistoryLabelRef.current = label
    },
    [history.docRef]
  )

  const updateActiveGrade = useCallback(
    (next: ColorGrade) => {
      recordHistory('Renk Düzenleme', `grade-${targetGradeClip?.id ?? 'fallback'}`)
      if (!targetGradeClip) {
        setFallbackGrade(next)
        return
      }
      const targetId = targetGradeClip.id
      setClips((cs) => cs.map((c) => (c.id === targetId ? { ...c, grade: cloneColorGrade(next) } : c)))
    },
    [recordHistory, targetGradeClip]
  )

  const applyGradeToAllV1 = useCallback(
    (next: ColorGrade) => {
      recordHistory('Tüm Kliplere Noir Look Uygula')
      setClips((cs) =>
        cs.map((c) =>
          isVideoLane(c.lane) && !isCreditClip(c) ? { ...c, grade: cloneColorGrade(next) } : c
        )
      )
    },
    [recordHistory]
  )

  const registerImportedLut = useCallback((lut: Lut3D) => {
    setCustomLuts((prev) => ({ ...prev, [lut.id]: lut }))
  }, [])

  const activeLut: Lut3D | null = useMemo(() => {
    if (!activeGrade.lutId) return null
    return (
      customLuts[activeGrade.lutId] ??
      BUILTIN_LUTS.find((l) => l.id === activeGrade.lutId) ??
      null
    )
  }, [activeGrade.lutId, customLuts])

  const handleImportLut = useCallback(async () => {
    const res = window.noircut?.gradeImportCubeLut
      ? await window.noircut.gradeImportCubeLut()
      : window.noircut?.importLut
        ? await window.noircut.importLut()
        : null
    if (!res || res.canceled) return
    if (res.error) {
      alert(`LUT içe aktarılamadı: ${res.error}`)
      return
    }
    if (res.lut) {
      const imported = res.lut
      setCustomLuts((prev) => ({ ...prev, [imported.id]: imported }))
      updateActiveGrade({ ...activeGrade, lutId: imported.id })
    }
  }, [activeGrade, setCustomLuts, updateActiveGrade])

  // Playhead konumundan klip bölme (Razor / C)
  const cut = useCallback(() => {
    const t = round3(player.timeRef.current)
    const cs = stateSnapshotRef.current.clips
    const canSplit = (c: TimelineClip) =>
      !stateSnapshotRef.current.lanes[c.lane]?.locked &&
      t > c.start + 0.05 &&
      t < clipEndExact(c) - 0.05
    const selected = selectedClipId ? cs.find((c) => c.id === selectedClipId && canSplit(c)) : undefined
    const targets = selected
      ? cs.filter(
          (c) =>
            canSplit(c) &&
            (c.id === selected.id ||
              (selected.linkedClipId && c.id === selected.linkedClipId) ||
              c.linkedClipId === selected.id ||
              (selected.groupId && c.groupId === selected.groupId))
        )
      : cs.filter(canSplit)
    if (targets.length === 0) return

    recordHistory('Klip Kesme')
    const targetIds = new Set(targets.map((c) => c.id))
    const rightIdMap = new Map<string, string>()
    for (const c of targets) {
      rightIdMap.set(c.id, `clip-${nextId.current++}`)
    }
    setClips((prev) =>
      prev.flatMap((c) => {
        if (!targetIds.has(c.id)) return [c]
        const leftDur = round3(t - c.start)
        const rightDur = round3(clipEndExact(c) - t)
        const spd = Math.max(0.25, Math.min(4.0, (c.speed ?? 100) / 100))
        const leftKfs = c.keyframes
          ? c.keyframes.filter((k) => k.time <= leftDur).map((k) => ({ ...k }))
          : undefined
        const rightKfs = c.keyframes
          ? c.keyframes
              .filter((k) => k.time > leftDur)
              .map((k) => ({ ...k, time: round3(k.time - leftDur) }))
          : undefined
        const rightLinkedId =
          c.linkedClipId && rightIdMap.has(c.linkedClipId) ? rightIdMap.get(c.linkedClipId)! : null
        const volSplit =
          c.volumeKeyframes && c.volumeKeyframes.length > 0
            ? splitKeyframesAt(c.volumeKeyframes, leftDur, c.gainDb)
            : null
        const left: TimelineClip = {
          ...c,
          duration: leftDur,
          fadeIn: Math.min(c.fadeIn, leftDur),
          fadeOut: 0,
          fadeInSec: c.fadeInSec !== undefined ? Math.min(c.fadeInSec, leftDur) : undefined,
          fadeOutSec: c.fadeOutSec !== undefined ? 0 : undefined,
          ...(volSplit ? { volumeKeyframes: volSplit.left } : {}),
          grade: c.grade ? cloneColorGrade(c.grade) : undefined,
          transform: c.transform ? { ...c.transform } : undefined,
          keyframes: leftKfs
        }
        const right: TimelineClip = {
          ...c,
          id: rightIdMap.get(c.id)!,
          start: t,
          in: round3(c.in + leftDur * spd),
          duration: rightDur,
          fadeIn: 0,
          fadeOut: Math.min(c.fadeOut, rightDur),
          fadeInSec: c.fadeInSec !== undefined ? 0 : undefined,
          fadeOutSec: c.fadeOutSec !== undefined ? Math.min(c.fadeOutSec, rightDur) : undefined,
          ...(volSplit ? { volumeKeyframes: volSplit.right } : {}),
          grade: c.grade ? cloneColorGrade(c.grade) : undefined,
          transform: c.transform ? { ...c.transform } : undefined,
          keyframes: rightKfs,
          linkedClipId: rightLinkedId
        }
        return [left, right]
      })
    )
  }, [player.timeRef, recordHistory, selectedClipId])

  const showToast = useCallback((msg: string) => {
    setStatusToast(msg)
    window.setTimeout(() => {
      setStatusToast((cur) => (cur === msg ? null : cur))
    }, 3000)
  }, [])

  // Seçili klipleri silme (Delete / Backspace — tekli veya çoklu seçim)
  const deleteSelected = useCallback(() => {
    const ids = stateSnapshotRef.current.selectedClipIds
    if (ids.length === 0) return
    const idSet = new Set(ids)
    recordHistory(ids.length > 1 ? `Toplu Klip Silme (${ids.length})` : 'Klip Silme')
    setClips((cs) => cs.filter((c) => !idSet.has(c.id)))
    setSelectedClipIds([])
    if (ids.length > 1) {
      showToast(`${ids.length} seçili klip silindi`)
    }
  }, [recordHistory, showToast])

  // Ripple Silme: seçili klip(ler)i sil ve aynı kanaldaki sonraki klipleri boşluksuz geri kaydır
  const rippleDeleteSelected = useCallback(() => {
    const ids = stateSnapshotRef.current.selectedClipIds
    if (ids.length === 0) return
    const idSet = new Set(ids)
    const removed = stateSnapshotRef.current.clips.filter((c) => idSet.has(c.id))
    if (removed.length === 0) return
    recordHistory(removed.length > 1 ? `Toplu Ripple Silme (${removed.length})` : 'Ripple Klip Silme')
    setClips((cs) => {
      const remaining = cs.filter((c) => !idSet.has(c.id))
      return remaining.map((c) => {
        const shift = removed
          .filter((r) => r.lane === c.lane && clipEndExact(r) <= c.start + 0.02)
          .reduce((sum, r) => sum + r.duration, 0)
        if (shift <= 0) return c
        return { ...c, start: Math.max(0, round3(c.start - shift)) }
      })
    })
    setSelectedClipIds([])
    showToast(
      removed.length > 1
        ? `Ripple Silme: ${removed.length} klip silindi`
        : `Ripple Silme: ${removed[0].name}`
    )
  }, [recordHistory, showToast])

  // Seçili kanaldaki (veya seçili klipler arasındaki) boşlukları kapat
  const closeGaps = useCallback(
    (lane?: LaneId) => {
      const snap = stateSnapshotRef.current
      const selIds = new Set(snap.selectedClipIds)
      const selClips = snap.clips.filter((c) => selIds.has(c.id))

      // Eğer birden fazla klip seçiliyse ve belirli bir kanal zorlanmadıysa, seçili kliplerin bulunduğu kanallardaki aralıkları kapat
      if (!lane && selClips.length >= 2) {
        const affectedLanes = Array.from(new Set(selClips.map((c) => c.lane)))
        recordHistory('Seçili Klipler Arası Boşlukları Kapat')
        setClips((cs) => {
          const repositioned = new Map<string, number>()
          for (const ln of affectedLanes) {
            const laneClips = cs
              .filter((c) => c.lane === ln)
              .slice()
              .sort((a, b) => a.start - b.start)
            const laneSel = laneClips.filter((c) => selIds.has(c.id))
            if (laneSel.length >= 2) {
              const firstSelIdx = laneClips.findIndex((c) => c.id === laneSel[0].id)
              let cursor = round3(laneClips[firstSelIdx].start)
              for (let i = firstSelIdx; i < laneClips.length; i++) {
                const c = laneClips[i]
                repositioned.set(c.id, round3(cursor))
                cursor = round3(cursor + c.duration)
              }
            } else {
              let cursor = 0
              for (const c of laneClips) {
                repositioned.set(c.id, round3(cursor))
                cursor = round3(cursor + c.duration)
              }
            }
          }
          return cs.map((c) => (repositioned.has(c.id) ? { ...c, start: repositioned.get(c.id)! } : c))
        })
        showToast('Seçili klipler arasındaki boşluklar kapatıldı')
        return
      }

      const targetLane: LaneId = lane ?? selClips[0]?.lane ?? 'V1'
      recordHistory('Boşlukları Kapat')
      setClips((cs) => {
        const laneClips = cs
          .filter((c) => c.lane === targetLane)
          .slice()
          .sort((a, b) => a.start - b.start)
        let cursor = 0
        const repositioned = new Map<string, number>()
        for (const c of laneClips) {
          repositioned.set(c.id, round3(cursor))
          cursor = round3(cursor + c.duration)
        }
        return cs.map((c) => (repositioned.has(c.id) ? { ...c, start: repositioned.get(c.id)! } : c))
      })
      showToast(`${targetLane} kanalındaki boşluklar kapatıldı`)
    },
    [recordHistory, showToast]
  )

  // İki klip arasındaki boşluğa sağ tıklanıp "Boşluğu Kapat (Ripple Delete Gap)" seçildiğinde sağdaki klipleri boşluksuz sola yapıştır
  const handleRippleCloseGap = useCallback(
    (lane: LaneId, gapStart: number, gapEnd: number) => {
      const gapDur = round3(gapEnd - gapStart)
      if (gapDur <= 0.001) return
      recordHistory('Boşluğu Kapat (Ripple Delete Gap)')
      setClips((cs) => rippleCloseGap(cs, lane, gapStart, gapEnd).clips)
      showToast(`Boşluk kapatıldı (${lane} · ${gapDur.toFixed(2)}s)`)
    },
    [recordHistory, showToast]
  )

  const detachSelected = useCallback(() => {
    if (!selectedClipId) return
    const target = stateSnapshotRef.current.clips.find((c) => c.id === selectedClipId)
    if (!target || !isVideoLane(target.lane) || isCreditClip(target) || target.audioDetached) return
    recordHistory('Sesi Ayırma')
    setClips((cs) => {
      const curTarget = cs.find((c) => c.id === selectedClipId)
      if (!curTarget || !isVideoLane(curTarget.lane) || isCreditClip(curTarget) || curTarget.audioDetached) {
        return cs
      }
      const newAudioId = `clip-${nextId.current++}`
      const avGroupId = `avgrp-${nextId.current++}`
      const audioClip: TimelineClip = {
        ...curTarget,
        id: newAudioId,
        lane: 'A1',
        audioDetached: false,
        grade: undefined,
        effects: undefined,
        groupId: avGroupId,
        linkedClipId: curTarget.id,
        syncPairId: avGroupId
      }
      return cs
        .map((c) =>
          c.id === curTarget.id
            ? {
                ...c,
                audioDetached: true,
                groupId: avGroupId,
                linkedClipId: newAudioId,
                syncPairId: avGroupId
              }
            : c
        )
        .concat(audioClip)
    })
  }, [recordHistory, selectedClipId])

  // Belirli bir klibi (ve bağlı A/V veya grup eşlerini) verilen saniyeden böl (Razor Aracı)
  const cutClipAt = useCallback(
    (clipId: string, splitTime: number) => {
      const t = round3(splitTime)
      const cs = stateSnapshotRef.current.clips
      const primary = cs.find((c) => c.id === clipId)
      if (!primary) return
      const canSplit = (c: TimelineClip) =>
        !stateSnapshotRef.current.lanes[c.lane]?.locked &&
        t > c.start + 0.05 &&
        t < clipEndExact(c) - 0.05
      const targets = cs.filter(
        (c) =>
          canSplit(c) &&
          (c.id === primary.id ||
            (primary.linkedClipId && c.id === primary.linkedClipId) ||
            c.linkedClipId === primary.id ||
            (primary.groupId && c.groupId === primary.groupId))
      )
      if (targets.length === 0) return

      recordHistory('Klip Kesme (Jilet)')
      const targetIds = new Set(targets.map((c) => c.id))
      const rightIdMap = new Map<string, string>()
      for (const c of targets) {
        rightIdMap.set(c.id, `clip-${nextId.current++}`)
      }
      setClips((prev) =>
        prev.flatMap((c) => {
          if (!targetIds.has(c.id)) return [c]
          const leftDur = round3(t - c.start)
          const rightDur = round3(clipEndExact(c) - t)
          const spd = Math.max(0.25, Math.min(4.0, (c.speed ?? 100) / 100))
          const leftKfs = c.keyframes
            ? c.keyframes.filter((k) => k.time <= leftDur).map((k) => ({ ...k }))
            : undefined
          const rightKfs = c.keyframes
            ? c.keyframes
                .filter((k) => k.time > leftDur)
                .map((k) => ({ ...k, time: round3(k.time - leftDur) }))
            : undefined
          const rightLinkedId =
            c.linkedClipId && rightIdMap.has(c.linkedClipId) ? rightIdMap.get(c.linkedClipId)! : null
          const volSplit =
            c.volumeKeyframes && c.volumeKeyframes.length > 0
              ? splitKeyframesAt(c.volumeKeyframes, leftDur, c.gainDb)
              : null
          const left: TimelineClip = {
            ...c,
            duration: leftDur,
            fadeIn: Math.min(c.fadeIn, leftDur),
            fadeOut: 0,
            fadeInSec: c.fadeInSec !== undefined ? Math.min(c.fadeInSec, leftDur) : undefined,
            fadeOutSec: c.fadeOutSec !== undefined ? 0 : undefined,
            ...(volSplit ? { volumeKeyframes: volSplit.left } : {}),
            grade: c.grade ? cloneColorGrade(c.grade) : undefined,
            transform: c.transform ? { ...c.transform } : undefined,
            keyframes: leftKfs
          }
          const right: TimelineClip = {
            ...c,
            id: rightIdMap.get(c.id)!,
            start: t,
            in: round3(c.in + leftDur * spd),
            duration: rightDur,
            fadeIn: 0,
            fadeOut: Math.min(c.fadeOut, rightDur),
            fadeInSec: c.fadeInSec !== undefined ? 0 : undefined,
            fadeOutSec: c.fadeOutSec !== undefined ? Math.min(c.fadeOutSec, rightDur) : undefined,
            ...(volSplit ? { volumeKeyframes: volSplit.right } : {}),
            grade: c.grade ? cloneColorGrade(c.grade) : undefined,
            transform: c.transform ? { ...c.transform } : undefined,
            keyframes: rightKfs,
            linkedClipId: rightLinkedId
          }
          return [left, right]
        })
      )
    },
    [recordHistory]
  )

  const handleGroupSelected = useCallback(() => {
    const ids = stateSnapshotRef.current.selectedClipIds
    if (ids.length === 0) return
    const idSet = new Set(ids)
    const allClips = stateSnapshotRef.current.clips
    const selClips = allClips.filter((c) => idSet.has(c.id))
    const hasGroupOrLink = selClips.some((c) => Boolean(c.groupId) || Boolean(c.linkedClipId))

    if (hasGroupOrLink) {
      const targetGroups = new Set(
        selClips.map((c) => c.groupId).filter((g): g is string => Boolean(g))
      )
      const targetLinks = new Set<string>()
      for (const c of selClips) {
        if (c.linkedClipId) {
          targetLinks.add(c.id)
          targetLinks.add(c.linkedClipId)
        }
      }
      recordHistory('Klip Grubunu Çöz')
      setClips((cs) =>
        cs.map((c) => {
          const inGroup = Boolean(c.groupId && targetGroups.has(c.groupId))
          const inLink =
            targetLinks.has(c.id) || (c.linkedClipId ? targetLinks.has(c.linkedClipId) : false)
          return inGroup || inLink ? { ...c, groupId: null, linkedClipId: null } : c
        })
      )
      if (selectedClipId) {
        setSelectedClipIds([selectedClipId])
      }
      showToast('Klip grubu / bağlantısı çözüldü')
    } else if (selClips.length >= 2) {
      const newGroupId = `grp-${Date.now()}`
      recordHistory(`Klipleri Grupla (${selClips.length})`)
      setClips((cs) =>
        cs.map((c) => (idSet.has(c.id) ? { ...c, groupId: newGroupId } : c))
      )
      showToast(`${selClips.length} klip gruplandı`)
    }
  }, [recordHistory, selectedClipId, showToast])

  const handleLinkSelected = useCallback(() => {
    const ids = stateSnapshotRef.current.selectedClipIds
    if (ids.length === 0) return
    const idSet = new Set(ids)
    const selClips = stateSnapshotRef.current.clips.filter((c) => idSet.has(c.id))
    const hasLinked = selClips.some((c) => Boolean(c.linkedClipId))
    if (hasLinked) {
      const linkedTargets = new Set<string>()
      for (const c of selClips) {
        linkedTargets.add(c.id)
        if (c.linkedClipId) linkedTargets.add(c.linkedClipId)
      }
      recordHistory('Video & Ses Bağını Çöz')
      setClips((cs) =>
        cs.map((c) =>
          linkedTargets.has(c.id) || (c.linkedClipId && linkedTargets.has(c.linkedClipId))
            ? { ...c, linkedClipId: null }
            : c
        )
      )
      showToast('Video ve ses bağı çözüldü')
      return
    }
    if (selClips.length >= 2) {
      const vClip = selClips.find((c) => isVideoLane(c.lane)) ?? selClips[0]
      const aClip = selClips.find((c) => c.id !== vClip.id && isAudioLane(c.lane)) ?? selClips[1]
      recordHistory('Video & Ses Bağla (A/V Link)')
      setClips((cs) =>
        cs.map((c) => {
          if (c.id === vClip.id) return { ...c, linkedClipId: aClip.id }
          if (c.id === aClip.id) return { ...c, linkedClipId: vClip.id }
          return c
        })
      )
      showToast(`${vClip.name} ve ${aClip.name} A/V olarak bağlandı`)
    }
  }, [recordHistory, showToast])

  const handleNestSelected = useCallback(() => {
    const ids = stateSnapshotRef.current.selectedClipIds
    if (ids.length < 2) return
    const idSet = new Set(ids)
    const selClips = stateSnapshotRef.current.clips
      .filter((c) => idSet.has(c.id))
      .sort((a, b) => a.start - b.start)
    if (selClips.length < 2) return

    const primary = selClips.find((c) => isVideoLane(c.lane) && !isCreditClip(c)) ?? selClips[0]
    const minStart = round3(Math.min(...selClips.map((c) => c.start)))
    const maxEnd = round3(Math.max(...selClips.map((c) => clipEndExact(c))))
    const totalDur = Math.max(0.2, round3(maxEnd - minStart))
    const nestedId = `clip-${nextId.current++}`
    const nestedClip: TimelineClip = {
      ...cloneClipItem(primary),
      id: nestedId,
      name: `İç İçe Sekans (${selClips.length} Klip)`,
      start: minStart,
      in: 0,
      duration: totalDur,
      groupId: null,
      linkedClipId: null,
      nestedClips: selClips.map((c) => cloneClipItem(c))
    }
    recordHistory(`İç İçe Sekans Oluştur (${selClips.length} klip)`)
    setClips((cs) => cs.filter((c) => !idSet.has(c.id)).concat(nestedClip))
    setSelectedClipIds([nestedId])
    showToast(`İç İçe Sekans oluşturuldu (${totalDur.toFixed(2)}s)`)
  }, [recordHistory, showToast])

  const updateClip = useCallback(
    (id: string, patch: Partial<TimelineClip>) => {
      const isKeyframeToggle =
        patch.keyframes !== undefined && patch.transform === undefined
      recordHistory(
        isKeyframeToggle ? 'Keyframe Güncelleme' : 'Klip Ayarı',
        isKeyframeToggle ? undefined : `clip-${id}`
      )
      setClips((cs) =>
        cs.map((c) => {
          if (c.id !== id) return c
          const next = { ...c, ...patch }
          if (patch.lane && isVideoLane(patch.lane) && !isCreditClip(next)) {
            if (!next.grade) next.grade = defaultColorGrade()
            if (!next.transform) next.transform = defaultClipTransform()
          }
          return next
        })
      )
    },
    [recordHistory]
  )

  const batchUpdateClips = useCallback(
    (updates: Array<{ id: string; patch: Partial<TimelineClip> }>) => {
      if (updates.length === 0) return
      recordHistory(
        updates.length > 1 ? `Çoklu Klip Taşıma (${updates.length})` : 'Klip Ayarı',
        'batch-clip-move'
      )
      const patchMap = new Map(updates.map((u) => [u.id, u.patch]))
      setClips((cs) =>
        cs.map((c) => {
          const patch = patchMap.get(c.id)
          if (!patch) return c
          const next = { ...c, ...patch }
          if (patch.lane && isVideoLane(patch.lane) && !isCreditClip(next)) {
            if (!next.grade) next.grade = defaultColorGrade()
            if (!next.transform) next.transform = defaultClipTransform()
          }
          return next
        })
      )
    },
    [recordHistory]
  )

  const handleSelectAllClips = useCallback(() => {
    const allIds = stateSnapshotRef.current.clips.map((c) => c.id)
    if (allIds.length === 0) return
    setSelectedClipIds(allIds)
    showToast(`Tüm klipler seçildi (${allIds.length} klip)`)
  }, [showToast])

  const handleClearSelection = useCallback(() => {
    setSelectedClipIds([])
    setActiveMarkerId(null)
  }, [])

  const toggleMute = useCallback(
    (lane: LaneId) => {
      recordHistory(`${lane} Mute`)
      setLanes((ls) => {
        const cur = ls[lane] ?? { muted: false, solo: false }
        return { ...ls, [lane]: { ...cur, muted: !cur.muted } }
      })
    },
    [recordHistory]
  )

  const toggleSolo = useCallback(
    (lane: LaneId) => {
      recordHistory(`${lane} Solo`)
      setLanes((ls) => {
        const cur = ls[lane] ?? { muted: false, solo: false }
        return { ...ls, [lane]: { ...cur, solo: !cur.solo } }
      })
    },
    [recordHistory]
  )

  const toggleLockLane = useCallback(
    (lane: LaneId) => {
      recordHistory(`${lane} Kilitle/Aç`)
      setLanes((ls) => {
        const cur = ls[lane] ?? { muted: false, solo: false }
        return { ...ls, [lane]: { ...cur, locked: !cur.locked } }
      })
    },
    [recordHistory]
  )

  const toggleSyncLock = useCallback(
    (lane: LaneId) => {
      recordHistory(`${lane} Sync-Lock`)
      setLanes((ls) => {
        const cur = ls[lane] ?? { muted: false, solo: false }
        const curSync = cur.syncLock !== false
        return { ...ls, [lane]: { ...cur, syncLock: !curSync } }
      })
    },
    [recordHistory]
  )

  const handleReplaceClips = useCallback(
    (nextClips: TimelineClip[]) => {
      setClips(nextClips)
    },
    [setClips]
  )

  const copySelectedClips = useCallback(() => {
    const ids = stateSnapshotRef.current.selectedClipIds
    if (ids.length === 0) return
    const copied = copyClipsToClipboard(history.docRef.current.present.clips, ids)
    if (!copied || copied.length === 0) return
    setTimelineClipboard(copied)
    showToast(
      copied.length > 1 ? `${copied.length} klip panoya kopyalandı` : 'Klip kopyalandı'
    )
  }, [history.docRef, showToast])

  const pasteClipsAction = useCallback(() => {
    if (timelineClipboard.length === 0) return
    const doc = history.docRef.current.present
    const res = pasteClipsFromClipboard({
      clipboard: timelineClipboard,
      clips: doc.clips,
      lanes: doc.lanes,
      playheadSec: player.timeRef.current
    })
    if (!res.ok) {
      if (res.error) showToast(res.error)
      return
    }
    history.commit(
      res.pastedIds.length > 1
        ? `Toplu Klip Yapıştır (${res.pastedIds.length})`
        : 'Klip Yapıştır',
      (draft) => {
        draft.clips = res.nextClips
      }
    )
    setSelectedClipIds(res.pastedIds)
    showToast(
      res.pastedIds.length > 1
        ? `${res.pastedIds.length} klip playhead konumuna yapıştırıldı`
        : 'Playhead konumuna yapıştırıldı'
    )
  }, [history, player.timeRef, showToast, timelineClipboard])

  const handleAtomicRippleDelete = useCallback(() => {
    const ids = stateSnapshotRef.current.selectedClipIds
    if (ids.length === 0) return
    const doc = history.docRef.current.present
    const res = solveRippleDelete({
      clips: doc.clips,
      lanes: doc.lanes,
      markers: doc.markers,
      subtitles: doc.subtitles,
      targetClipIds: ids
    })
    history.commit(ids.length > 1 ? `Toplu Ripple Silme (${ids.length})` : 'Ripple Delete', (draft) => {
      draft.clips = res.clips
      draft.markers = res.markers
      draft.subtitles = res.subtitles
    })
    setSelectedClipIds([])
    showToast(`Ripple Delete (${Math.abs(res.appliedDelta).toFixed(2)}s kaydırıldı)`)
  }, [history, showToast])

  const handleApplyJLCutMacro = useCallback(
    (kind: 'j' | 'l', frames = 12) => {
      const selId = stateSnapshotRef.current.selectedClipId
      const doc = history.docRef.current.present
      const target =
        (selId ? doc.clips.find((c) => c.id === selId) : undefined) ??
        doc.clips.find((c) => isAudioLane(c.lane) && player.time >= c.start && player.time <= clipEnd(c))
      if (!target) {
        showToast('J/L-Cut için bir ses klibi seçin')
        return
      }
      const fps = player.currentMedia?.fps || 30
      const deltaSec = (frames / fps) * (kind === 'j' ? -1 : 1)
      const mediaDurations: Record<string, number> = {}
      for (const m of lib.items) {
        if (m.duration > 0) mediaDurations[m.id] = m.duration
      }
      const res = solveSplitEdgeTrim({
        clips: doc.clips,
        lanes: doc.lanes,
        clipId: target.id,
        edge: kind === 'j' ? 'left' : 'right',
        deltaSec,
        mediaDurations,
        bypassLink: true,
        crossfadeFrames: 5,
        fps
      })
      history.commit(kind === 'j' ? 'J-Cut Makrosu' : 'L-Cut Makrosu', (draft) => {
        draft.clips = res.clips
      })
      showToast(`${kind === 'j' ? 'J-Cut' : 'L-Cut'} (${frames} kare) uygulandı`)
    },
    [history, lib.items, player.currentMedia?.fps, player.time, showToast]
  )

  const toggleHideLane = useCallback(
    (lane: LaneId) => {
      recordHistory(`${lane} Gizle/Göster`)
      setLanes((ls) => {
        const cur = ls[lane] ?? { muted: false, solo: false }
        return { ...ls, [lane]: { ...cur, hidden: !cur.hidden } }
      })
    },
    [recordHistory]
  )

  const duplicateLane = useCallback(
    (lane: LaneId) => {
      const isVid = isVideoLane(lane)
      const newLane = isVid
        ? nextVideoLaneId(stateSnapshotRef.current.lanes)
        : nextAudioLaneId(stateSnapshotRef.current.lanes)
      recordHistory(`Kanalı Çoğalt (${lane} → ${newLane})`)
      setLanes((ls) => ({
        ...ls,
        [newLane]: { ...(ls[lane] ?? { muted: false, solo: false }) }
      }))
      setClips((cs) => {
        const sourceClips = cs.filter((c) => c.lane === lane)
        const copies = sourceClips.map((c) => ({
          ...cloneClipItem(c),
          id: `clip-${nextId.current++}`,
          lane: newLane,
          linkedClipId: null,
          groupId: null
        }))
        return [...cs, ...copies]
      })
      showToast(`${lane} kanalı ${newLane} olarak çoğaltıldı`)
    },
    [recordHistory, showToast]
  )

  const reorderLane = useCallback(
    (lane: LaneId, dir: -1 | 1) => {
      const isVid = isVideoLane(lane)
      const curLanes = stateSnapshotRef.current.lanes
      const group = Object.keys(curLanes)
        .filter((k) => (isVid ? isVideoLane(k) : isAudioLane(k)))
        .sort((a, b) => {
          const oa = curLanes[a]?.order
          const ob = curLanes[b]?.order
          if (typeof oa === 'number' && typeof ob === 'number' && oa !== ob) return oa - ob
          return isVid ? laneNumber(b) - laneNumber(a) : laneNumber(a) - laneNumber(b)
        })
      const idx = group.indexOf(lane)
      const targetIdx = idx + dir
      if (idx < 0 || targetIdx < 0 || targetIdx >= group.length) return
      const swapped = [...group]
      const tmp = swapped[idx]
      swapped[idx] = swapped[targetIdx]
      swapped[targetIdx] = tmp
      recordHistory(`Kanal Sırası Değiştir (${lane})`)
      setLanes((ls) => {
        const next = { ...ls }
        swapped.forEach((lid, i) => {
          next[lid] = { ...(next[lid] ?? { muted: false, solo: false }), order: i }
        })
        return next
      })
    },
    [recordHistory]
  )

  const addVideoLane = useCallback(() => {
    const newLane = nextVideoLaneId(stateSnapshotRef.current.lanes)
    recordHistory(`Video Kanalı Ekle (${newLane})`)
    setLanes((ls) => ({
      ...ls,
      [newLane]: { muted: false, solo: false }
    }))
    showToast(`${newLane} video kanalı eklendi`)
  }, [recordHistory, showToast])

  const addAudioLane = useCallback(() => {
    const newLane = nextAudioLaneId(stateSnapshotRef.current.lanes)
    recordHistory(`Ses Kanalı Ekle (${newLane})`)
    setLanes((ls) => ({
      ...ls,
      [newLane]: { muted: false, solo: false }
    }))
    showToast(`${newLane} ses kanalı eklendi`)
  }, [recordHistory, showToast])

  const addFxLane = useCallback(() => {
    const newLane = nextFxLaneId(stateSnapshotRef.current.lanes)
    recordHistory(`Efekt Kanalı Ekle (${newLane})`)
    setLanes((ls) => ({
      ...ls,
      [newLane]: { muted: false, solo: false }
    }))
    showToast(`${newLane} efekt kanalı eklendi`)
  }, [recordHistory, showToast])

  const removeLane = useCallback(
    (lane: LaneId) => {
      if (laneNumber(lane) <= 2) return
      if (stateSnapshotRef.current.clips.some((c) => c.lane === lane)) return
      recordHistory(`Kanal Kaldır (${lane})`)
      setLanes((ls) => {
        const next = { ...ls }
        delete next[lane]
        return next
      })
      showToast(`${lane} kanalı kaldırıldı`)
    },
    [recordHistory, showToast]
  )

  const dropMediaToLane = useCallback(
    (mediaId: string, lane: LaneId, dropTimeSec?: number) => {
      const m = mediaMap.get(mediaId)
      if (!m) return
      const targetLane: LaneId =
        m.mediaKind === 'audio'
          ? isAudioLane(lane)
            ? lane
            : 'A1'
          : isVideoLane(lane)
            ? lane
            : 'V1'
      recordHistory('Klip Ekleme')
      setClips((cs) => {
        const laneEnd = cs
          .filter((c) => c.lane === targetLane)
          .reduce((max, c) => Math.max(max, clipEndExact(c)), 0)
        const startAt =
          typeof dropTimeSec === 'number' && Number.isFinite(dropTimeSec)
            ? Math.max(0, round3(dropTimeSec))
            : round3(laneEnd)
        return [...cs, makeClip(m, targetLane, startAt)]
      })
    },
    [mediaMap, makeClip, recordHistory]
  )

  const appendMediaToTimeline = useCallback(
    (mediaId: string) => {
      const m = mediaMap.get(mediaId)
      if (!m) return
      const targetLane: LaneId = m.mediaKind === 'audio' ? 'A1' : 'V1'
      dropMediaToLane(mediaId, targetLane)
      showToast(`Timeline'a eklendi (${targetLane}): ${m.name}`)
    },
    [mediaMap, dropMediaToLane, showToast]
  )

  const addEffectToClip = useCallback(
    (clipId: string, effectType: EffectType) => {
      const target = clips.find((c) => c.id === clipId)
      if (!target || !isVideoLane(target.lane)) return
      const existing = sortEffectsByOrder(target.effects)
      const nextOrder = existing.length > 0 ? existing[existing.length - 1].order + 1 : 0
      const fx = createEffectInstance(effectType, `fx_${nextId.current++}`, nextOrder)
      recordHistory(`Efekt Ekle (${fx.name})`)
      setClips((cs) =>
        cs.map((c) =>
          c.id === clipId ? { ...c, effects: [...sortEffectsByOrder(c.effects), fx] } : c
        )
      )
      setSelectedClipId(clipId)
      showToast(`Efekt eklendi: ${fx.name}`)
    },
    [clips, recordHistory, setSelectedClipId, showToast]
  )

  const toggleClipEffectBypass = useCallback(
    (effectId: string, explicitClipId?: string) => {
      const targetId = explicitClipId ?? (targetGradeClip ?? targetEditClip)?.id
      if (!targetId) return
      recordHistory('Efekt Bypass')
      setClips((cs) =>
        cs.map((c) =>
          c.id === targetId
            ? {
                ...c,
                effects: (c.effects ?? []).map((e) =>
                  e.id === effectId ? { ...e, enabled: !e.enabled } : e
                )
              }
            : c
        )
      )
    },
    [targetGradeClip, targetEditClip, recordHistory]
  )

  const removeClipEffect = useCallback(
    (effectId: string) => {
      const target = targetGradeClip ?? targetEditClip
      if (!target) return
      recordHistory('Efekt Kaldır')
      setClips((cs) =>
        cs.map((c) =>
          c.id === target.id
            ? {
                ...c,
                effects: (c.effects ?? [])
                  .filter((e) => e.id !== effectId)
                  .map((e, idx) => ({ ...e, order: idx }))
              }
            : c
        )
      )
    },
    [targetGradeClip, targetEditClip, recordHistory]
  )

  const reorderClipEffects = useCallback(
    (fromIndex: number, toIndex: number) => {
      const target = targetGradeClip ?? targetEditClip
      if (!target) return
      recordHistory('Efekt Sırala')
      setClips((cs) =>
        cs.map((c) => {
          if (c.id !== target.id) return c
          const list = sortEffectsByOrder(c.effects)
          if (
            fromIndex < 0 ||
            toIndex < 0 ||
            fromIndex >= list.length ||
            toIndex >= list.length
          ) {
            return c
          }
          const [moved] = list.splice(fromIndex, 1)
          list.splice(toIndex, 0, moved)
          return {
            ...c,
            effects: list.map((e, idx) => ({ ...e, order: idx }))
          }
        })
      )
    },
    [targetGradeClip, targetEditClip, recordHistory]
  )

  const updateClipEffectParam = useCallback(
    (effectId: string, param: string, value: number) => {
      const target = targetGradeClip ?? targetEditClip
      if (!target) return
      const localTime = Math.max(0, Math.min(target.duration, player.time - target.start))
      setClips((cs) =>
        cs.map((c) => {
          if (c.id !== target.id) return c
          return {
            ...c,
            effects: (c.effects ?? []).map((e) => {
              if (e.id !== effectId) return e
              const hasParamKfs = (e.keyframes ?? []).some((k) => k.param === param)
              if (!hasParamKfs) {
                return { ...e, params: { ...e.params, [param]: value } }
              }
              const atCur = findEffectKeyframeAt(e, param, localTime)
              const nextKfs = atCur
                ? (e.keyframes ?? []).map((k) => (k.id === atCur.id ? { ...k, value } : k))
                : [
                    ...(e.keyframes ?? []),
                    {
                      id: `ekf_${nextId.current++}`,
                      time: Number(localTime.toFixed(3)),
                      param,
                      value,
                      easing: 'ease-in-out' as EffectEasing
                    }
                  ]
              return { ...e, params: { ...e.params, [param]: value }, keyframes: nextKfs }
            })
          }
        })
      )
    },
    [targetGradeClip, targetEditClip, player.time]
  )

  const toggleClipEffectKeyframe = useCallback(
    (effectId: string, param: string, currentValue: number) => {
      const target = targetGradeClip ?? targetEditClip
      if (!target) return
      const localTime = Math.max(0, Math.min(target.duration, player.time - target.start))
      recordHistory('Efekt Keyframe')
      setClips((cs) =>
        cs.map((c) => {
          if (c.id !== target.id) return c
          return {
            ...c,
            effects: (c.effects ?? []).map((e) => {
              if (e.id !== effectId) return e
              const atCur = findEffectKeyframeAt(e, param, localTime)
              if (atCur) {
                return {
                  ...e,
                  keyframes: (e.keyframes ?? []).filter((k) => k.id !== atCur.id)
                }
              }
              return {
                ...e,
                keyframes: [
                  ...(e.keyframes ?? []),
                  {
                    id: `ekf_${nextId.current++}`,
                    time: Number(localTime.toFixed(3)),
                    param,
                    value: currentValue,
                    easing: 'ease-in-out'
                  }
                ]
              }
            })
          }
        })
      )
    },
    [targetGradeClip, targetEditClip, player.time, recordHistory]
  )

  const addEffectClipAt = useCallback(
    (effectType: EffectType, trackId?: LaneId, startTime?: number) => {
      const targetTrack = trackId ?? 'FX1'
      const atTime =
        typeof startTime === 'number' && Number.isFinite(startTime)
          ? Math.max(0, startTime)
          : Math.max(0, player.timeRef.current ?? player.time)
      const ec = createEffectClip(
        effectType,
        `fxc_${nextId.current++}`,
        targetTrack,
        atTime,
        2.0
      )
      setLanes((ls) => (ls[targetTrack] ? ls : { ...ls, [targetTrack]: { muted: false, solo: false } }))
      setEffectClips((prev) => [...prev, ec])
      setSelectedEffectClipId(ec.id)
      setSelectedTransitionClipId(null)
      showToast(`${ec.name} (${targetTrack} @ ${ec.startTime.toFixed(1)}s)`)
    },
    [player.time, showToast]
  )

  const updateEffectClip = useCallback((id: string, patch: Partial<EffectClip>) => {
    setEffectClips((prev) => prev.map((ec) => (ec.id === id ? { ...ec, ...patch } : ec)))
  }, [])

  const toggleEffectClipBypass = useCallback((id: string) => {
    setEffectClips((prev) =>
      prev.map((ec) => (ec.id === id ? { ...ec, enabled: !ec.enabled } : ec))
    )
  }, [])

  const removeEffectClip = useCallback((id: string) => {
    setEffectClips((prev) => prev.filter((ec) => ec.id !== id))
    setSelectedEffectClipId((cur) => (cur === id ? null : cur))
  }, [])

  const updateEffectClipParam = useCallback(
    (id: string, param: string, value: number) => {
      const target = effectClips.find((ec) => ec.id === id)
      if (!target) return
      const localTime = Math.max(0, Math.min(target.duration, player.time - target.startTime))
      setEffectClips((prev) =>
        prev.map((ec) => {
          if (ec.id !== id) return ec
          const hasKfs = (ec.keyframes ?? []).some((k) => k.param === param)
          if (!hasKfs) {
            return { ...ec, params: { ...ec.params, [param]: value } }
          }
          const atCur = findEffectKeyframeAt(ec, param, localTime)
          const nextKfs = atCur
            ? (ec.keyframes ?? []).map((k) => (k.id === atCur.id ? { ...k, value } : k))
            : [
                ...(ec.keyframes ?? []),
                {
                  id: `eckf_${nextId.current++}`,
                  time: Number(localTime.toFixed(3)),
                  param,
                  value,
                  easing: ec.easing ?? 'ease-in-out'
                }
              ]
          return { ...ec, params: { ...ec.params, [param]: value }, keyframes: nextKfs }
        })
      )
    },
    [effectClips, player.time]
  )

  const toggleEffectClipKeyframe = useCallback(
    (id: string, param: string, currentValue: number) => {
      const target = effectClips.find((ec) => ec.id === id)
      if (!target) return
      const localTime = Math.max(0, Math.min(target.duration, player.time - target.startTime))
      setEffectClips((prev) =>
        prev.map((ec) => {
          if (ec.id !== id) return ec
          const atCur = findEffectKeyframeAt(ec, param, localTime)
          if (atCur) {
            return {
              ...ec,
              keyframes: (ec.keyframes ?? []).filter((k) => k.id !== atCur.id)
            }
          }
          return {
            ...ec,
            keyframes: [
              ...(ec.keyframes ?? []),
              {
                id: `eckf_${nextId.current++}`,
                time: Number(localTime.toFixed(3)),
                param,
                value: currentValue,
                easing: ec.easing ?? 'ease-in-out'
              }
            ]
          }
        })
      )
    },
    [effectClips, player.time]
  )

  const setEffectClipKeyframeEasing = useCallback(
    (id: string, param: string, easing: EffectEasing) => {
      const target = effectClips.find((ec) => ec.id === id)
      if (!target) return
      const localTime = Math.max(0, Math.min(target.duration, player.time - target.startTime))
      setEffectClips((prev) =>
        prev.map((ec) => {
          if (ec.id !== id) return ec
          const atCur = findEffectKeyframeAt(ec, param, localTime)
          if (!atCur) return { ...ec, easing }
          return {
            ...ec,
            easing,
            keyframes: (ec.keyframes ?? []).map((k) =>
              k.id === atCur.id ? { ...k, easing } : k
            )
          }
        })
      )
    },
    [effectClips, player.time]
  )

  const applyTransitionToClip = useCallback(
    (clipId: string, transitionType: TimelineTransitionKind) => {
      const target = clips.find((c) => c.id === clipId)
      if (!target || !isVideoLane(target.lane)) return
      recordHistory(`Geçiş Ekle (${transitionType})`)
      setClips((cs) =>
        cs.map((c) =>
          c.id === clipId
            ? {
                ...c,
                transitionType,
                transitionDuration: c.transitionDuration ?? 0.5,
                transitionEasing: c.transitionEasing ?? 'ease-in-out'
              }
            : c
        )
      )
      setSelectedTransitionClipId(clipId)
      showToast(`Geçiş uygulandı: ${transitionType}`)
    },
    [clips, recordHistory, showToast]
  )

  const updateClipTransition = useCallback(
    (
      clipId: string,
      patch: { transitionDuration?: number; transitionEasing?: EffectEasing }
    ) => {
      setClips((cs) => cs.map((c) => (c.id === clipId ? { ...c, ...patch } : c)))
    },
    []
  )

  const removeClipTransition = useCallback(
    (clipId: string) => {
      recordHistory('Geçişi Kaldır')
      setClips((cs) =>
        cs.map((c) =>
          c.id === clipId
            ? { ...c, transitionType: 'none', transitionDuration: undefined }
            : c
        )
      )
      setSelectedTransitionClipId((cur) => (cur === clipId ? null : cur))
    },
    [recordHistory]
  )

  const handleFreezeFrame = useCallback(
    (clipId: string, localTime: number) => {
      const target = clips.find((c) => c.id === clipId)
      if (!target) return
      const freezeDur = 2.0
      const srcTime = Number((target.in + localTime * ((target.speed ?? 100) / 100)).toFixed(3))
      const cutAt = Number((target.start + localTime).toFixed(3))
      recordHistory('Freeze Frame (Kare Dondur)')
      setClips((cs) => {
        const before: TimelineClip = {
          ...target,
          duration: Math.max(0.1, Number(localTime.toFixed(3)))
        }
        const frozen: TimelineClip = {
          ...target,
          id: `c_frz_${nextId.current++}`,
          name: `${target.name} (Freeze)`,
          start: cutAt,
          in: srcTime,
          duration: freezeDur,
          speed: 25,
          freezeAtSourceTime: srcTime,
          keyframes: undefined
        }
        const after: TimelineClip | null =
          target.duration - localTime > 0.1
            ? {
                ...target,
                id: `c_aft_${nextId.current++}`,
                start: Number((cutAt + freezeDur).toFixed(3)),
                in: srcTime,
                duration: Number((target.duration - localTime).toFixed(3))
              }
            : null
        const out: TimelineClip[] = []
        for (const c of cs) {
          if (c.id === clipId) {
            if (localTime > 0.08) out.push(before)
            out.push(frozen)
            if (after) out.push(after)
          } else if (c.lane === target.lane && c.start >= cutAt) {
            out.push({ ...c, start: Number((c.start + freezeDur).toFixed(3)) })
          } else {
            out.push(c)
          }
        }
        return out
      })
      showToast(`Freeze Frame eklendi (${freezeDur}s @ ${srcTime.toFixed(2)}s)`)
    },
    [clips, recordHistory, showToast]
  )

  const setClipEffectKeyframeEasing = useCallback(
    (effectId: string, param: string, easing: EffectEasing) => {
      const target = targetGradeClip ?? targetEditClip
      if (!target) return
      const localTime = Math.max(0, Math.min(target.duration, player.time - target.start))
      recordHistory('Efekt Keyframe Eğrisi')
      setClips((cs) =>
        cs.map((c) => {
          if (c.id !== target.id) return c
          return {
            ...c,
            effects: (c.effects ?? []).map((e) => {
              if (e.id !== effectId) return e
              const atCur = findEffectKeyframeAt(e, param, localTime)
              if (!atCur) return e
              return {
                ...e,
                keyframes: (e.keyframes ?? []).map((k) =>
                  k.id === atCur.id ? { ...k, easing } : k
                )
              }
            })
          }
        })
      )
    },
    [targetGradeClip, targetEditClip, player.time, recordHistory]
  )

  const handleRemoveMedia = useCallback(
    (mediaId: string) => {
      const usedInTimeline = clips.some((c) => c.mediaId === mediaId)
      if (usedInTimeline) {
        const confirmed = window.confirm(
          "Bu medya timeline'da kullanılıyor. Silinirse timeline'daki ilgili klipler de kaldırılacak. Devam edilsin mi?"
        )
        if (!confirmed) return
        recordHistory('Medya ve Klipleri Kaldır')
        setClips((cs) => cs.filter((c) => c.mediaId !== mediaId))
        if (selectedClipId && clips.some((c) => c.id === selectedClipId && c.mediaId === mediaId)) {
          setSelectedClipId(null)
        }
      }
      lib.removeMedia(mediaId)
      showToast('Medya havuzdan kaldırıldı')
    },
    [clips, selectedClipId, setSelectedClipId, recordHistory, lib, showToast]
  )

  const selectedV2Clip = useMemo(
    () => (selectedClipId ? clips.find((c) => c.id === selectedClipId && isCreditClip(c)) ?? null : null),
    [clips, selectedClipId]
  )

  const activeCredit = selectedV2Clip?.credit ?? draftCredit

  const handleSelectCreditTemplate = useCallback(
    (templateId: CreditTemplateId) => {
      const fresh = defaultCreditConfig(templateId)
      if (selectedV2Clip) {
        setClips((cs) =>
          cs.map((c) =>
            c.id === selectedV2Clip.id
              ? { ...c, name: fresh.title || templateId, duration: fresh.duration, credit: fresh }
              : c
          )
        )
      } else {
        setDraftCredit(fresh)
      }
    },
    [selectedV2Clip]
  )

  const handleUpdateCredit = useCallback(
    (next: CreditConfig) => {
      if (selectedV2Clip) {
        setClips((cs) =>
          cs.map((c) =>
            c.id === selectedV2Clip.id
              ? {
                  ...c,
                  name: next.title || next.templateId,
                  duration: next.duration,
                  credit: cloneCreditConfig(next)
                }
              : c
          )
        )
      } else {
        setDraftCredit(next)
      }
    },
    [selectedV2Clip]
  )

  const handleAddCreditToTimeline = useCallback(() => {
    const cfg = cloneCreditConfig(activeCredit)
    const id = `clip-${nextId.current++}`
    setClips((cs) => {
      const v2Clips = cs.filter((c) => c.lane === 'V2')
      const startAtPlayhead = player.timeRef.current
      const overlaps = v2Clips.some(
        (c) => startAtPlayhead < clipEnd(c) && startAtPlayhead + cfg.duration > c.start
      )
      const start = overlaps
        ? v2Clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0)
        : startAtPlayhead

      const newClip: TimelineClip = {
        id,
        mediaId: '__credit__',
        lane: 'V2',
        name: cfg.title.trim() || cfg.templateId,
        start,
        in: 0,
        duration: cfg.duration,
        gainDb: 0,
        fadeIn: 0,
        fadeOut: 0,
        audioDetached: false,
        credit: cfg
      }
      return [...cs, newClip]
    })
    setSelectedClipId(id)
  }, [activeCredit, player.timeRef])

  // Geri Al (Undo - Ctrl+Z) — yalnızca kalıcı doküman durumunu geri alır (seçim/playhead/zoom korunur)
  const handleUndo = useCallback(() => {
    const entry = history.undo()
    if (entry) {
      showToast(`↶ Geri Alındı: ${entry.label}`)
    }
  }, [history, showToast])

  // Yinele (Redo - Ctrl+Shift+Z / Ctrl+Y)
  const handleRedo = useCallback(() => {
    const entry = history.redo()
    if (entry) {
      showToast(`↷ Yinelendi: ${entry.label}`)
    }
  }, [history, showToast])

  // NLE Giriş (I) ve Çıkış (O) Noktası İşaretleme
  const handleMarkIn = useCallback(() => {
    const t = Number(player.timeRef.current.toFixed(3))
    recordHistory('Giriş (In) İşareti')
    setInPoint(t)
    if (outPoint !== null && outPoint <= t) {
      setOutPoint(null)
    }
    if (targetEditClip && t >= targetEditClip.start && t <= clipEnd(targetEditClip)) {
      const local = Number((t - targetEditClip.start).toFixed(3))
      setClips((cs) =>
        cs.map((c) => (c.id === targetEditClip.id ? { ...c, markIn: local } : c))
      )
    }
    showToast(`[ I · Giriş (In) Noktası: ${t.toFixed(2)}s`)
  }, [outPoint, player.timeRef, recordHistory, showToast, targetEditClip])

  const handleMarkOut = useCallback(() => {
    const t = Number(player.timeRef.current.toFixed(3))
    recordHistory('Çıkış (Out) İşareti')
    setOutPoint(t)
    if (inPoint !== null && inPoint >= t) {
      setInPoint(null)
    }
    if (targetEditClip && t >= targetEditClip.start && t <= clipEnd(targetEditClip)) {
      const local = Number((t - targetEditClip.start).toFixed(3))
      setClips((cs) =>
        cs.map((c) => (c.id === targetEditClip.id ? { ...c, markOut: local } : c))
      )
    }
    showToast(`O ] · Çıkış (Out) Noktası: ${t.toFixed(2)}s`)
  }, [inPoint, player.timeRef, recordHistory, showToast, targetEditClip])

  const handleClearInOut = useCallback(() => {
    recordHistory('In/Out Temizle')
    setInPoint(null)
    setOutPoint(null)
    setClips((cs) => cs.map((c) => ({ ...c, markIn: null, markOut: null })))
    showToast('In / Out işaretleri temizlendi')
  }, [recordHistory, showToast])

  // 1) Sahne İşaretçileri ve Yönetmen Notları (Case Markers)
  const handleAddMarkerAtPlayhead = useCallback(() => {
    const t = Number(player.timeRef.current.toFixed(3))
    const cur = stateSnapshotRef.current.markers
    const existing = cur.find((m) => Math.abs(m.time - t) < 0.08)
    if (existing) {
      setActiveMarkerId(existing.id)
      showToast(`◆ Sahne İşaretçisi açıldı: ${existing.title}`)
      return
    }
    const palette: CaseMarkerColor[] = ['amber', 'crimson', 'emerald', 'cyan', 'violet']
    const color = palette[cur.length % palette.length]
    const newMarker: CaseMarker = {
      id: `marker-${nextId.current++}`,
      time: t,
      title: `Sahne #${cur.length + 1}`,
      note: '',
      color
    }
    recordHistory('Sahne İşaretçisi Ekle')
    setMarkers((ms) => [...ms, newMarker].sort((a, b) => a.time - b.time))
    setActiveMarkerId(newMarker.id)
    showToast(`◆ Sahne İşaretçisi eklendi (${t.toFixed(2)}s)`)
  }, [player.timeRef, recordHistory, showToast])

  const handleDetectMarkers = useCallback(
    async (kind: 'scene-cut' | 'audio-transient') => {
      const clip = targetEditClip
      if (!clip || !clip.mediaId || analyzingMarkers) return
      setAnalyzingMarkers(true)
      try {
        const res =
          kind === 'scene-cut'
            ? await window.noircut?.detectSceneCuts?.(clip.mediaId, 0.32)
            : await window.noircut?.detectAudioTransients?.(clip.mediaId, 0.65)
        if (!res?.ok) {
          showToast(res?.error || 'Analiz başarısız oldu')
          return
        }
        const spd = Math.max(0.25, Math.min(4, (clip.speed ?? 100) / 100))
        const srcEnd = clip.in + clip.duration * spd
        const mapped = res.timestamps
          .filter((ts) => ts > clip.in + 0.05 && ts < srcEnd - 0.05)
          .map((ts) => Number((clip.start + (ts - clip.in) / spd).toFixed(3)))
        if (mapped.length === 0) {
          showToast(
            kind === 'scene-cut'
              ? 'Seçili klipte sert sahne kesimi bulunamadı'
              : 'Seçili klipte belirgin ses transient vuruşu bulunamadı'
          )
          return
        }
        recordHistory(kind === 'scene-cut' ? 'Sahne Kesimi İşaretçileri' : 'Ses Transient İşaretçileri')
        const added: CaseMarker[] = mapped.map((timeSec, idx) => ({
          id: `marker-${nextId.current++}-${idx}`,
          time: timeSec,
          title: kind === 'scene-cut' ? `Kesim ${idx + 1}` : `Vuruş ${idx + 1}`,
          note: kind === 'scene-cut' ? 'FFmpeg Scene Cut' : 'PCM Audio Transient',
          color: kind === 'scene-cut' ? 'amber' : 'cyan',
          kind
        }))
        setMarkers((ms) => [...ms.filter((m) => m.kind !== kind), ...added].sort((a, b) => a.time - b.time))
        const bpmEst = kind === 'audio-transient' ? estimateBpmFromTimestamps(mapped) : null
        showToast(
          `${added.length} ${kind === 'scene-cut' ? 'sahne kesimi' : 'ses transient'} işaretçisi eklendi${
            bpmEst ? ` (~${bpmEst.bpm} BPM)` : ''
          }`
        )
      } finally {
        setAnalyzingMarkers(false)
      }
    },
    [analyzingMarkers, recordHistory, showToast, targetEditClip]
  )

  const audioTransientTimes = useMemo(
    () =>
      markers
        .filter((m) => m.kind === 'audio-transient')
        .map((m) => m.time)
        .sort((a, b) => a - b),
    [markers]
  )

  const detectedBpm = useMemo(
    () => estimateBpmFromTimestamps(audioTransientTimes)?.bpm ?? null,
    [audioTransientTimes]
  )

  const handleClearTransients = useCallback(() => {
    recordHistory('Ritim İşaretçilerini Temizle')
    setMarkers((ms) => ms.filter((m) => m.kind !== 'audio-transient'))
    showToast('Ses transient işaretçileri temizlendi')
  }, [recordHistory, showToast])

  const handleBeatSyncSplit = useCallback(() => {
    if (audioTransientTimes.length === 0) {
      showToast('Önce "Ses Transient" ile ritim noktalarını algılayın')
      return
    }
    const snap = stateSnapshotRef.current
    const lockedLanes: Record<string, boolean> = {}
    for (const [k, v] of Object.entries(snap.lanes)) {
      if (v?.locked) lockedLanes[k] = true
    }

    if (selectedEffectClipId) {
      const targetIds = new Set([selectedEffectClipId])
      const res = splitEffectClipsAtTimes(
        effectClips,
        targetIds,
        audioTransientTimes,
        () => `fxc_${nextId.current++}`
      )
      if (res.splitCount === 0) {
        showToast('Seçili FX bloğunun içinde bölünecek ritim noktası yok')
        return
      }
      recordHistory('Beat Sync FX Bölme')
      setEffectClips(res.effectClips)
      showToast(
        `${res.splitCount} FX ritim kesimi uygulandı${detectedBpm ? ` (${detectedBpm} BPM)` : ''}`
      )
      return
    }

    const chosenIds = new Set<string>(
      snap.selectedClipIds.length > 0
        ? snap.selectedClipIds
        : snap.selectedClipId
          ? [snap.selectedClipId]
          : snap.clips.filter((c) => c.lane === 'V1').map((c) => c.id)
    )
    // Bağlı A/V veya grup eşlerini de dahil et
    for (const c of snap.clips) {
      if (!chosenIds.has(c.id)) continue
      for (const other of snap.clips) {
        if (
          other.id === c.linkedClipId ||
          other.linkedClipId === c.id ||
          (c.groupId && other.groupId === c.groupId)
        ) {
          chosenIds.add(other.id)
        }
      }
    }

    const res = splitClipListAtTimes(
      snap.clips,
      chosenIds,
      audioTransientTimes,
      lockedLanes,
      () => `clip-${nextId.current++}`
    )
    if (res.splitCount === 0) {
      showToast('Seçili kliplerin içinde bölünecek ritim noktası yok')
      return
    }
    recordHistory('Beat Sync Ritim Kesimi')
    setClips(res.clips)
    showToast(
      `${res.splitCount} ritim kesimi uygulandı${detectedBpm ? ` (${detectedBpm} BPM)` : ''}`
    )
  }, [audioTransientTimes, detectedBpm, effectClips, recordHistory, selectedEffectClipId, showToast])

  const handleUpdateMarker = useCallback(
    (id: string, patch: Partial<CaseMarker>) => {
      recordHistory('Yönetmen Notu Güncelle', `marker-${id}`)
      setMarkers((ms) =>
        ms.map((m) => (m.id === id ? { ...m, ...patch } : m)).sort((a, b) => a.time - b.time)
      )
    },
    [recordHistory]
  )

  const handleDeleteMarker = useCallback(
    (id: string) => {
      recordHistory('Sahne İşaretçisi Sil')
      setMarkers((ms) => ms.filter((m) => m.id !== id))
      setActiveMarkerId((cur) => (cur === id ? null : cur))
      showToast('Sahne işaretçisi silindi')
    },
    [recordHistory, showToast]
  )

  const handleStepMarker = useCallback(
    (dir: -1 | 1) => {
      const sorted = [...stateSnapshotRef.current.markers].sort((a, b) => a.time - b.time)
      if (sorted.length === 0) return
      const curT = player.timeRef.current
      let target: CaseMarker | undefined
      if (dir > 0) {
        target = sorted.find((m) => m.time > curT + 0.04) ?? sorted[0]
      } else {
        for (let i = sorted.length - 1; i >= 0; i--) {
          if (sorted[i].time < curT - 0.04) {
            target = sorted[i]
            break
          }
        }
        if (!target) target = sorted[sorted.length - 1]
      }
      if (target) {
        player.seek(target.time)
        setActiveMarkerId(target.id)
        showToast(`◆ ${target.title} (${target.time.toFixed(2)}s)`)
      }
    },
    [player, showToast]
  )

  // 2) Anlık Kare Yakalama (Grab Still) & Renk Kopyala / Yapıştır
  const handleGrabStill = useCallback(() => {
    const w = 320
    const h = 180
    const thumbCanvas = document.createElement('canvas')
    thumbCanvas.width = w
    thumbCanvas.height = h
    const ctx = thumbCanvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return

    let capturedFromWebGL = false
    const glCanvas = document.querySelector(
      'canvas[data-testid="video-graded-canvas"]'
    ) as HTMLCanvasElement | null
    if (glCanvas && glCanvas.width > 0 && glCanvas.height > 0 && glCanvas.dataset.falseColor !== '1') {
      try {
        ctx.drawImage(glCanvas, 0, 0, w, h)
        capturedFromWebGL = true
      } catch {
        capturedFromWebGL = false
      }
    }

    if (!capturedFromWebGL) {
      const video = player.videoRef.current
      if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        try {
          ctx.drawImage(video, 0, 0, w, h)
        } catch {
          // fallback below
        }
      } else {
        const grad = ctx.createLinearGradient(0, 0, 0, h)
        grad.addColorStop(0, '#5d7a96')
        grad.addColorStop(0.55, '#c9b79a')
        grad.addColorStop(1, '#d9a76a')
        ctx.fillStyle = grad
        ctx.fillRect(0, 0, w, h)
      }
      const imgData = ctx.getImageData(0, 0, w, h)
      const d = imgData.data
      for (let i = 0; i < d.length; i += 4) {
        const [r, g, b] = evaluateColorGrade(
          d[i] / 255,
          d[i + 1] / 255,
          d[i + 2] / 255,
          activeGrade,
          activeLut
        )
        d[i] = Math.round(r * 255)
        d[i + 1] = Math.round(g * 255)
        d[i + 2] = Math.round(b * 255)
      }
      ctx.putImageData(imgData, 0, 0)
    }

    const thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.86)
    const sec = Math.max(0, player.timeRef.current)
    const mm = String(Math.floor(sec / 60)).padStart(2, '0')
    const ss = String(Math.floor(sec % 60)).padStart(2, '0')
    const ff = String(Math.floor((sec % 1) * 24)).padStart(2, '0')
    const newStill: GradeStill = {
      id: `still-${nextId.current++}`,
      name: `${targetGradeClip?.name ?? 'Sahne'} · #${stills.length + 1}`,
      timecode: `${mm}:${ss}:${ff}`,
      createdAt: new Date().toISOString(),
      thumbnailDataUrl,
      grade: cloneColorGrade(activeGrade)
    }
    setStills((prev) => [newStill, ...prev])
    setCopiedGrade(cloneColorGrade(activeGrade))
    showToast(`Kare Yakalandı ve Renk Kopyalandı: ${newStill.name}`)
  }, [activeGrade, activeLut, player.timeRef, player.videoRef, showToast, stills.length, targetGradeClip])

  const handleCopyGrade = useCallback(() => {
    setCopiedGrade(cloneColorGrade(activeGrade))
    showToast(`Renk kopyalandı (${targetGradeClip?.name ?? 'Aktif Sahne'})`)
  }, [activeGrade, showToast, targetGradeClip])

  const handlePasteGrade = useCallback(() => {
    if (!copiedGrade) return
    updateActiveGrade(cloneColorGrade(copiedGrade))
    showToast(`Renk yapıştırıldı → ${targetGradeClip?.name ?? 'Aktif Sahne'}`)
  }, [copiedGrade, showToast, targetGradeClip, updateActiveGrade])

  const handleApplyStill = useCallback(
    (still: GradeStill) => {
      updateActiveGrade(cloneColorGrade(still.grade))
      setCopiedGrade(cloneColorGrade(still.grade))
      showToast(`Referans kare rengi uygulandı: ${still.name}`)
    },
    [showToast, updateActiveGrade]
  )

  const handleDeleteStill = useCallback(
    (stillId: string) => {
      setStills((prev) => prev.filter((s) => s.id !== stillId))
      showToast('Referans kare silindi')
    },
    [showToast]
  )

  // 3) Sinematik Ses Tasarımı & Auto-Ducking (Noir Soundscape)
  const handleToggleAutoDucking = useCallback(() => {
    recordHistory('Auto-Ducking Değiştir')
    setAutoDucking((prev) => {
      const next = !prev
      showToast(
        next
          ? 'Auto-Ducking Aktif: Diyalog yükseldiğinde A2 müziği otomatik kısılır (-11dB)'
          : 'Auto-Ducking Kapatıldı'
      )
      return next
    })
  }, [recordHistory, showToast])

  const handleAddSoundscapeClip = useCallback(
    async (presetId: NoirSoundscapeId) => {
      if (!window.noircut?.generateSoundscape) return
      const item = await window.noircut.generateSoundscape(presetId)
      if (!item) {
        showToast('Ses efekti sentezlenemedi')
        return
      }
      lib.registerVirtualMedia(item)
      const preset = NOIR_SOUNDSCAPE_PRESETS.find((p) => p.id === presetId)
      recordHistory(`SFX Ekle: ${preset?.label ?? item.name}`)

      const id = `clip-${nextId.current++}`
      const playhead = Number(player.timeRef.current.toFixed(2))
      setClips((cs) => {
        const overlapsOnLane = (lane: LaneId, s: number, dur: number) =>
          cs.some((c) => c.lane === lane && s < clipEnd(c) && s + dur > c.start)

        let targetLane: LaneId = 'A2'
        let start = playhead
        if (overlapsOnLane('A2', playhead, item.duration)) {
          if (!overlapsOnLane('A1', playhead, item.duration)) {
            targetLane = 'A1'
          } else {
            start = cs
              .filter((c) => c.lane === 'A2')
              .reduce((max, c) => Math.max(max, clipEnd(c)), playhead)
          }
        }
        const sfxClip: TimelineClip = {
          id,
          mediaId: item.id,
          lane: targetLane,
          name: item.name,
          start,
          in: 0,
          duration: item.duration,
          gainDb: presetId === 'night-rain' ? -4 : 0,
          fadeIn: presetId === 'night-rain' ? 0.6 : 0.15,
          fadeOut: presetId === 'night-rain' ? 0.8 : 0.35,
          audioDetached: false,
          speed: 100,
          reverse: false,
          transitionType: 'none',
          transitionDuration: 0.8,
          pan: 0,
          audioPreset: presetId === 'sub-drop' ? 'bass-boost' : 'none'
        }
        return [...cs, sfxClip]
      })
      setSelectedClipId(id)
      showToast(`${item.name} timeline'a eklendi (${playhead.toFixed(2)}s)`)
    },
    [lib, player.timeRef, recordHistory, showToast]
  )

  // Otomatik Beyaz Dengesi (Auto WB): Aktif video karesini örnekleyip Gray-World / Highlight-Neutral analizi yapar
  const handleAutoWhiteBalance = useCallback(() => {
    const video = player.videoRef.current
    const canvas = document.createElement('canvas')
    const w = 96
    const h = 54
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return

    if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      try {
        ctx.drawImage(video, 0, 0, w, h)
      } catch {
        // fallback to scene gradient below
      }
    } else {
      // Video seçili değilse yer tutucu günbatımı sahnesini örnekle
      const grad = ctx.createLinearGradient(0, 0, 0, h)
      grad.addColorStop(0, '#5d7a96')
      grad.addColorStop(0.55, '#c9b79a')
      grad.addColorStop(1, '#d9a76a')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, w, h)
    }

    const imgData = ctx.getImageData(0, 0, w, h)
    const { temperature, tint } = computeAutoWhiteBalance(imgData.data, activeGrade.exposure)
    updateActiveGrade({
      ...activeGrade,
      temperature,
      tint
    })
    setWbPickerActive(false)
    const tStr = temperature > 0 ? `+${temperature}` : `${temperature}`
    const tnStr = tint > 0 ? `+${tint}` : `${tint}`
    showToast(`Auto WB uygulandı · Sıcaklık: ${tStr}, Ton: ${tnStr}`)
  }, [activeGrade, player.videoRef, showToast, updateActiveGrade])

  // Damlalık Seçici (Eyedropper WB Picker): Tıklanan pikselin RGB değerine göre beyaz dengesini kalibre eder
  const handlePickWbRgb = useCallback(
    (r01: number, g01: number, b01: number) => {
      const { temperature, tint } = computeWhiteBalanceFromRgb(
        r01,
        g01,
        b01,
        activeGrade.exposure
      )
      updateActiveGrade({
        ...activeGrade,
        temperature,
        tint
      })
      setWbPickerActive(false)
      const tStr = temperature > 0 ? `+${temperature}` : `${temperature}`
      const tnStr = tint > 0 ? `+${tint}` : `${tint}`
      showToast(`Damlalık WB kalibre edildi · Sıcaklık: ${tStr}, Ton: ${tnStr}`)
    },
    [activeGrade, showToast, updateActiveGrade]
  )

  // Sessizlik Algılama (Silence Detection) Aksiyonları (Kullanıcı Onaylı)
  const handleAddMarkersFromSilence = useCallback(
    (regions: SilenceRegion[]) => {
      if (regions.length === 0) return
      recordHistory(`Sessizlik İşaretçileri (${regions.length})`)
      setMarkers((ms) => {
        const added: CaseMarker[] = regions.map((r, idx) => ({
          id: `marker-${nextId.current++}`,
          time: round3(r.start),
          title: `Sessiz #${idx + 1} (${r.duration.toFixed(2)}s)`,
          note: `${r.avgDb} dB · ${r.start.toFixed(2)}s – ${r.end.toFixed(2)}s`,
          color: 'cyan'
        }))
        return [...ms, ...added].sort((a, b) => a.time - b.time)
      })
      showToast(`${regions.length} sessiz bölge için timeline işaretçisi eklendi`)
    },
    [recordHistory, showToast]
  )

  const handleSplitClipsAtSilence = useCallback(
    (regions: SilenceRegion[], syncLinked: boolean) => {
      if (regions.length === 0) return
      recordHistory('Sessizlik Sınırlarından Klipleri Böl')
      const cutTimes = Array.from(
        new Set(regions.flatMap((r) => [round3(r.start), round3(r.end)]))
      ).sort((a, b) => a - b)

      setClips((prev) => {
        let current = prev
        for (const t of cutTimes) {
          current = current.flatMap((c) => {
            if (stateSnapshotRef.current.lanes[c.lane]?.locked) return [c]
            if (!syncLinked && isVideoLane(c.lane) && c.audioDetached) return [c]
            if (t <= c.start + 0.06 || t >= clipEndExact(c) - 0.06) return [c]
            const leftDur = round3(t - c.start)
            const rightDur = round3(clipEndExact(c) - t)
            const spd = Math.max(0.25, Math.min(4.0, (c.speed ?? 100) / 100))
            const left: TimelineClip = {
              ...c,
              duration: leftDur,
              fadeIn: Math.min(c.fadeIn, leftDur),
              fadeOut: 0
            }
            const right: TimelineClip = {
              ...c,
              id: `clip-${nextId.current++}`,
              start: t,
              in: round3(c.in + leftDur * spd),
              duration: rightDur,
              fadeIn: 0,
              fadeOut: Math.min(c.fadeOut, rightDur),
              linkedClipId: null
            }
            return [left, right]
          })
        }
        return current
      })
      showToast(`${regions.length} sessiz bölge sınırından klipler bölündü`)
    },
    [recordHistory, showToast]
  )

  const handleRemoveDetectedSilence = useCallback(
    (regions: SilenceRegion[], syncLinked: boolean) => {
      if (regions.length === 0) return
      recordHistory('Sessiz Bölgeleri Çıkar & Boşlukları Kapat')
      const sortedRegs = [...regions].sort((a, b) => a.start - b.start)

      setClips((prev) => {
        let current = prev
        for (const reg of sortedRegs) {
          current = current.flatMap((c) => {
            if (stateSnapshotRef.current.lanes[c.lane]?.locked) return [c]
            if (!syncLinked && isVideoLane(c.lane) && c.audioDetached) return [c]
            const cEnd = clipEndExact(c)
            if (reg.end <= c.start + 0.04 || reg.start >= cEnd - 0.04) return [c]
            const spd = Math.max(0.25, Math.min(4.0, (c.speed ?? 100) / 100))
            const pieces: TimelineClip[] = []
            if (reg.start > c.start + 0.08) {
              const leftDur = round3(reg.start - c.start)
              pieces.push({
                ...c,
                duration: leftDur,
                fadeIn: Math.min(c.fadeIn, leftDur),
                fadeOut: 0
              })
            }
            if (reg.end < cEnd - 0.08) {
              const offset = round3(reg.end - c.start)
              const rightDur = round3(cEnd - reg.end)
              pieces.push({
                ...c,
                id: pieces.length === 0 ? c.id : `clip-${nextId.current++}`,
                start: round3(reg.end),
                in: round3(c.in + offset * spd),
                duration: rightDur,
                fadeIn: 0,
                fadeOut: Math.min(c.fadeOut, rightDur),
                linkedClipId: null
              })
            }
            return pieces
          })
        }
        // Her kanalda oluşan boşlukları sırayla kapat
        const byLane = new Map<LaneId, TimelineClip[]>()
        for (const c of current) {
          const arr = byLane.get(c.lane) ?? []
          arr.push(c)
          byLane.set(c.lane, arr)
        }
        const repositioned = new Map<string, number>()
        for (const [, laneList] of byLane.entries()) {
          laneList.sort((a, b) => a.start - b.start)
          let cursor = 0
          for (const c of laneList) {
            repositioned.set(c.id, round3(cursor))
            cursor = round3(cursor + c.duration)
          }
        }
        return current.map((c) =>
          repositioned.has(c.id) ? { ...c, start: repositioned.get(c.id)! } : c
        )
      })
      showToast(`${regions.length} sessiz bölge çıkarıldı ve senkron korundu`)
    },
    [recordHistory, showToast]
  )

  const buildCurrentDocument = useCallback(
    (): ProjectDocument => ({
      ...history.docRef.current.present,
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      activeMediaId: lib.activeId,
      mediaRefs: lib.items.map((m) => ({
        id: m.id,
        path: m.path,
        name: m.name,
        fileSize: m.fileSize,
        duration: m.duration,
        partialHash: m.partialHash,
        mediaKind: m.mediaKind
      }))
    }),
    [history.docRef, lib.activeId, lib.items]
  )

  const buildCurrentProject = useCallback(
    (): NoirCutProject => ({
      version: 1,
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      savedAt: new Date().toISOString(),
      activeMediaId: lib.activeId,
      mediaRefs: lib.items.map((m) => ({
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
      autoDucking,
      clips,
      customLuts,
      draftCredit,
      effectClips,
      exportSettings,
      fallbackGrade,
      lanes,
      lib.activeId,
      lib.items,
      markers,
      masterGainDb,
      stills,
      subtitleStyle,
      subtitles
    ]
  )

  // Kurtarma oturumu başlatma (projeye ilk klip/işaretçi eklendiğinde veya açıldığında)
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
  }, [buildCurrentDocument, clips.length, markers.length, projectName, subtitles.length])

  // Katman 2 (Full Snapshot): isDirty iken, sürükleme ve oynatma dışındayken her 45sn veya 50 patch'te tam snapshot yaz
  const writeFullRecoverySnapshot = useCallback(async () => {
    if (!window.noircut?.recoveryWriteSnapshot) return
    if (!history.isDirty || history.isInTransaction || player.playing) return
    await flushJournalQueue()
    await window.noircut.recoveryWriteSnapshot({
      projectId: projectIdRef.current,
      document: buildCurrentDocument()
    })
    patchesSinceSnapshotRef.current = 0
  }, [buildCurrentDocument, flushJournalQueue, history.isDirty, history.isInTransaction, player.playing])

  useEffect(() => {
    if (patchesSinceSnapshotRef.current >= 50 && !history.isInTransaction && !player.playing) {
      void writeFullRecoverySnapshot()
    }
  }, [history.currentRevisionId, history.isInTransaction, player.playing, writeFullRecoverySnapshot])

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
  }, [buildCurrentDocument, buildCurrentProject, history, recordRecentProject, showToast])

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

  const handleInsertFromSource = useCallback(
    (m: MediaItem, inTime: number, outTime: number) => {
      const dur = Math.max(0.2, outTime - inTime)
      const lane = m.mediaKind === 'audio' ? 'A1' : 'V1'
      const newClip: TimelineClip = {
        id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        mediaId: m.id,
        name: m.name,
        lane,
        start: Math.max(0, player.time),
        in: Math.max(0, inTime),
        duration: dur,
        gainDb: 0,
        fadeIn: 0,
        fadeOut: 0,
        audioDetached: false
      }
      setClips((prev) => [...prev, newClip])
      showToast(`3-Point Ekleme: ${m.name} (${inTime.toFixed(1)}s – ${outTime.toFixed(1)}s)`)
    },
    [player.time, showToast]
  )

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

      lib.replaceAll(res.mediaItems ?? [], proj.activeMediaId ?? null)
      history.resetDocument(nextDoc, !opts?.markDirty)
      setActiveMarkerId(null)
      setSelectedClipId(null)
      player.seek(0)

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
    [history, lib, player, recordRecentProject, setSelectedClipId, showToast]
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

  const offlineMediaItems = useMemo(
    () => lib.items.filter((m) => Boolean(m.isOffline)),
    [lib.items]
  )

  const hasOfflineTimelineClip = useMemo(() => {
    if (offlineMediaItems.length === 0) return false
    const offlineIds = new Set(offlineMediaItems.map((m) => m.id))
    return clips.some((c) => offlineIds.has(c.mediaId))
  }, [clips, offlineMediaItems])

  const activeOfflineClipName = useMemo(() => {
    const active = player.activePrimaryClip
    if (!active) return null
    const m = mediaMap.get(active.mediaId)
    return m?.isOffline ? m.name : null
  }, [mediaMap, player.activePrimaryClip])

  const handleApplyRelink = useCallback(
    async (entries: RelinkApplyEntry[]) => {
      if (!window.noircut?.relinkApply || entries.length === 0) return
      const res = await window.noircut.relinkApply(entries)
      if (res.updatedItems.length > 0) {
        lib.updateItems(res.updatedItems)
        const updatedById = new Map(res.updatedItems.map((m) => [m.id, m]))
        history.commit('Medya Yeniden Bağlandı', (draft) => {
          draft.mediaRefs = draft.mediaRefs.map((ref) => {
            const upd = updatedById.get(ref.id)
            if (!upd) return ref
            return {
              ...ref,
              path: upd.path,
              name: upd.name,
              fileSize: upd.fileSize,
              duration: upd.duration,
              partialHash: upd.partialHash,
              mediaKind: upd.mediaKind
            }
          })
        })
        showToast(`${res.updatedItems.length} medya başarıyla yeniden bağlandı`)
      }
      if (res.errors.length > 0) {
        showToast(`Bazı dosyalar bağlanamadı: ${res.errors[0]}`)
      }
    },
    [history, lib, showToast]
  )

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
    lib.replaceAll([], null)
    player.seek(0)
    setShowLauncher(false)
    showToast('Yeni stüdyo kurgusu başlatıldı')
  }, [history, lib, player, setSelectedClipId, showToast])

  const handleRecoverSession = useCallback(async () => {
    if (!pendingRecovery || !window.noircut?.recoveryLoadRecovery || !window.noircut?.projectHydrateDocument) return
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
  }, [applyLoadedProjectResult, pendingRecovery, showToast])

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

  const [trackingMask, setTrackingMask] = useState(false)

  const handleTrackClipMask = useCallback(
    async (clipId: string) => {
      if (trackingMask) return
      const clip = stateSnapshotRef.current.clips.find((c) => c.id === clipId)
      if (!clip) return
      const media = lib.items.find((m) => m.id === clip.mediaId)
      const url = media ? getPlayableUrl(media) : null
      if (!url || media?.mediaKind === 'audio' || media?.mediaKind === 'image') {
        showToast('Oto takip yalnızca video kliplerinde kullanılabilir')
        return
      }
      const mask = clip.mask ?? defaultClipMask()
      setTrackingMask(true)
      try {
        const keyframes = await trackVideoMaskRegion(url, clip, mask)
        if (keyframes.length === 0) {
          showToast('Takip verisi üretilemedi')
          return
        }
        recordHistory('Power Window Oto Takip')
        updateClip(clip.id, {
          mask: { ...mask, enabled: true, keyframes }
        })
        showToast(`${keyframes.length} maske takip noktası (keyframe) oluşturuldu`)
      } catch (err) {
        showToast(`Takip hatası: ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        setTrackingMask(false)
      }
    },
    [lib.items, recordHistory, showToast, trackingMask, updateClip]
  )

  const handleStartWithTemplate = useCallback(
    (templateId: ProjectTemplateId) => {
      handleStartFreshStudio()
      setLanes({
        ...defaultLanes(),
        V2: { muted: false, solo: false },
        FX1: { muted: false, solo: false },
        A2: { muted: false, solo: false }
      })
      if (templateId === 'reels-9-16') {
        setExportSettings((s) => ({
          ...s,
          resolution: 'vertical',
          fps: 30,
          aspectMask: '9:16',
          loudnessPreset: 'youtube'
        }))
        setSubtitleStyle((st) => ({ ...st, animation: 'hormozi' }))
        setAutoDucking(true)
        showToast('Reels / Shorts (9:16 · V1/V2/FX1/A1/A2 · Hormozi) şablonu hazırlandı')
      } else if (templateId === 'cinema-239') {
        setExportSettings((s) => ({
          ...s,
          resolution: '1080p',
          fps: 24,
          aspectMask: '2.39:1',
          loudnessPreset: 'cinema'
        }))
        setFallbackGrade((g) => ({
          ...g,
          lutId: BUILTIN_LUTS[0]?.id ?? null,
          lutIntensity: 65,
          contrast: 8
        }))
        setAutoDucking(false)
        showToast('Sinema Scope (2.39:1 · 24 FPS · -24 LUFS + Sinema LUT) şablonu hazırlandı')
      } else {
        setExportSettings((s) => ({
          ...s,
          resolution: '1080p',
          fps: 60,
          aspectMask: 'none',
          loudnessPreset: 'youtube'
        }))
        setAutoDucking(true)
        showToast('YouTube Kurgu (1080p60 · V1/V2/A1/A2 · Auto-Ducking) şablonu hazırlandı')
      }
    },
    [handleStartFreshStudio, showToast]
  )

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
      setRelinkOpen(true)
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
      const useRange = Boolean(exportSettings.useInOutRange && (inPoint !== null || outPoint !== null))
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
    exportSettings,
    exporting,
    inPoint,
    lanes,
    masterGainDb,
    outPoint,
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
    const useRange = Boolean(exportSettings.useInOutRange && (inPoint !== null || outPoint !== null))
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
    exportQueue,
    exporting,
    lanes,
    masterGainDb,
    queueRunning,
    subtitleStyle,
    subtitles
  ])

  // Profesyonel NLE Klavye Kısayolları:
  // Space = oynat/durdur, J = geri sar (1x/2x), K = durdur, L = ileri oynat (1x/2x/4x),
  // I / O = Giriş/Çıkış işaretle, M = Sahne İşaretçisi (Case Marker), C = kes, Delete/Backspace = sil, Ctrl+Z / Ctrl+Shift+Z = Geri Al / Yinele
  useEffect(() => {
    const isTyping = (t: EventTarget | null) => {
      const el = (t as HTMLElement | null) ?? (document.activeElement as HTMLElement | null)
      if (!el) return false
      if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return true
      if (el.tagName === 'INPUT') {
        const type = (el as HTMLInputElement).type
        return type !== 'range' && type !== 'checkbox' && type !== 'radio' && type !== 'button'
      }
      return false
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const keyLower = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && keyLower === 's') {
        e.preventDefault()
        handleSaveProject()
        return
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'o') {
        e.preventDefault()
        handleLoadProject()
        return
      }
      if (isTyping(e.target) || e.repeat) return
      if ((e.ctrlKey || e.metaKey) && keyLower === 'z') {
        e.preventDefault()
        if (e.shiftKey) {
          handleRedo()
        } else {
          handleUndo()
        }
        return
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'y') {
        e.preventDefault()
        handleRedo()
        return
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'c' && !e.shiftKey && !e.altKey) {
        const selText = window.getSelection?.()?.toString() ?? ''
        if (selText.length > 0 || showLauncher || exportOpen || aboutOpen || pendingRecovery) return
        e.preventDefault()
        copySelectedClips()
        return
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'v' && !e.shiftKey && !e.altKey) {
        const selText = window.getSelection?.()?.toString() ?? ''
        if (selText.length > 0 || showLauncher || exportOpen || aboutOpen || pendingRecovery) return
        e.preventDefault()
        pasteClipsAction()
        return
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'a') {
        e.preventDefault()
        handleSelectAllClips()
        return
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'g') {
        e.preventDefault()
        handleGroupSelected()
        return
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'l') {
        e.preventDefault()
        handleLinkSelected()
        return
      }
      if (e.key === 'Escape') {
        if (stateSnapshotRef.current.selectedClipIds.length > 0) {
          e.preventDefault()
          handleClearSelection()
          return
        }
      }
      if (e.shiftKey && keyLower === 'j' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        handleApplyJLCutMacro('j', 12)
        return
      }
      if (e.shiftKey && keyLower === 'l' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        handleApplyJLCutMacro('l', 12)
        return
      }
      if (keyLower === 'v' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        setEditTool('select')
        return
      }
      if (keyLower === 'y' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        setEditTool('slip')
        return
      }
      if (keyLower === 'u' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        setEditTool('slide')
        return
      }
      if (e.code === 'Space') {
        e.preventDefault()
        player.toggle()
      } else if (keyLower === 'j' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        const rate = player.shuttleReverse()
        if (rate < 0) showToast(`◀◀ Geri Sarma ${Math.abs(rate)}x (J)`)
      } else if (keyLower === 'k' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        player.shuttlePause()
        showToast('❚❚ Durduruldu (K)')
      } else if (keyLower === 'l' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        const rate = player.shuttleForward()
        if (rate > 0) showToast(`▶▶ İleri Oynatma ${rate}x (L)`)
      } else if (keyLower === 'i' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        handleMarkIn()
      } else if (keyLower === 'o' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        handleMarkOut()
      } else if (keyLower === 'm' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        handleAddMarkerAtPlayhead()
      } else if (keyLower === 'c' && !e.ctrlKey && !e.metaKey) {
        cut()
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        if (selectedEffectClipId) {
          removeEffectClip(selectedEffectClipId)
        } else if (e.shiftKey || rippleMode) {
          handleAtomicRippleDelete()
        } else {
          deleteSelected()
        }
      }
    }
    const isTextEditingTarget = (t: EventTarget | null) => {
      const el = t as HTMLElement | null
      if (!el) return false
      return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable
    }
    const onTabSwitchKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey) return
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
      if (isTextEditingTarget(e.target) || e.repeat) return
      e.preventDefault()
      e.stopPropagation()
      const delta = e.key === 'ArrowRight' ? 1 : -1
      setTab((cur) => {
        const idx = MAIN_TABS.findIndex((t) => t.id === cur)
        if (idx === -1) {
          return delta > 0 ? MAIN_TABS[0].id : MAIN_TABS[MAIN_TABS.length - 1].id
        }
        return MAIN_TABS[(idx + delta + MAIN_TABS.length) % MAIN_TABS.length].id
      })
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTyping(e.target)) e.preventDefault()
    }
    window.addEventListener('keydown', onTabSwitchKeyDown, { capture: true })
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onTabSwitchKeyDown, { capture: true })
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [
    cut,
    deleteSelected,
    handleAddMarkerAtPlayhead,
    handleLoadProject,
    handleMarkIn,
    handleMarkOut,
    handleRedo,
    handleSaveProject,
    handleSelectAllClips,
    handleGroupSelected,
    handleClearSelection,
    handleUndo,
    player.shuttleForward,
    player.shuttlePause,
    player.shuttleReverse,
    player.toggle,
    rippleDeleteSelected,
    rippleMode,
    showToast
  ])

  const engineLabel = !engine
    ? 'Motor kontrol ediliyor…'
    : engine.source === 'missing'
      ? 'FFmpeg bulunamadı'
      : `FFmpeg ${engine.version} · ${engine.source === 'embedded' ? 'gömülü' : 'sistem'} · ${engine.platform}`

  const monitorMedia = player.currentMedia

  const activeV2Clip = useMemo(() => {
    const vLanesTopDown = [...getOrderedVideoLanesAsc(lanes, clips)].reverse()
    for (const laneId of vLanesTopDown) {
      if (!isLaneAudible(lanes, laneId)) continue
      const c = clipAt(clips, laneId, player.time)
      if (c && isCreditClip(c)) return c
    }
    return undefined
  }, [clips, lanes, player.time])

  const hasV2Clips = useMemo(() => clips.some((c) => isCreditClip(c)), [clips])

  const monitorCreditOverlays = useMemo(() => {
    const vLanesAsc = getOrderedVideoLanesAsc(lanes, clips)
    const overlays: Array<{
      clipId?: string
      credit: CreditConfig
      localTime: number
      clipStart: number
      duration: number
      isPreview?: boolean
    }> = []
    for (const laneId of vLanesAsc) {
      if (!isLaneAudible(lanes, laneId)) continue
      const c = clipAt(clips, laneId, player.time)
      if (c && isCreditClip(c) && c.credit) {
        overlays.push({
          clipId: c.id,
          credit: c.credit,
          localTime: player.time - c.start,
          clipStart: c.start,
          duration: c.duration,
          isPreview: false
        })
      }
    }
    if (overlays.length > 0) return overlays
    if (tab === 'CREDITS' && !hasV2Clips && !selectedV2Clip) {
      const dur = Math.max(0.5, activeCredit.duration)
      if (player.time <= dur) {
        return [
          {
            credit: activeCredit,
            localTime: player.time,
            clipStart: 0,
            duration: dur,
            isPreview: true
          }
        ]
      }
    }
    return []
  }, [activeCredit, clips, hasV2Clips, lanes, player.time, selectedV2Clip, tab])

  const monitorCreditOverlay = monitorCreditOverlays[monitorCreditOverlays.length - 1] ?? null

  const handleUpdateCreditPosition = useCallback(
    (clipId: string | null, x: number, y: number) => {
      if (clipId) {
        setClips((cs) =>
          cs.map((c) =>
            c.id === clipId && c.credit
              ? {
                  ...c,
                  credit: cloneCreditConfig({
                    ...c.credit,
                    x,
                    y
                  })
                }
              : c
          )
        )
      } else {
        setDraftCredit((prev) =>
          cloneCreditConfig({
            ...prev,
            x,
            y
          })
        )
      }
    },
    []
  )

  const handleUpdateCreditFontSize = useCallback(
    (clipId: string | null, fontSize: number) => {
      const clamped = Math.max(12, Math.min(180, Math.round(fontSize)))
      if (clipId) {
        setClips((cs) =>
          cs.map((c) =>
            c.id === clipId && c.credit
              ? {
                  ...c,
                  credit: cloneCreditConfig({
                    ...c.credit,
                    fontSize: clamped
                  })
                }
              : c
          )
        )
      } else {
        setDraftCredit((prev) =>
          cloneCreditConfig({
            ...prev,
            fontSize: clamped
          })
        )
      }
    },
    []
  )

  const handleDoubleClickCreditEdit = useCallback(() => {
    setTab('CREDITS')
    requestAnimationFrame(() => {
      const input = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        '[data-testid="credit-title-input"], [data-testid="right-panel-credits"] textarea'
      )
      input?.focus()
      input?.select?.()
    })
  }, [])

  return (
    <div className="relative flex h-full flex-col gap-3 p-3">
      <CommandIsland
        tab={tab}
        onTab={setTab}
        theme={theme}
        onThemeChange={setTheme}
        projectName={projectName}
        projectSaved={!history.isDirty}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onSaveProject={handleSaveProject}
        onLoadProject={handleLoadProject}
        onArchiveProject={handleArchiveProject}
        onOpenAbout={() => setAboutOpen(true)}
        onOpenLauncher={() => setShowLauncher(true)}
        exportSettings={exportSettings}
        mediaItems={lib.items}
        onExport={() => {
          if (hasOfflineTimelineClip) {
            showToast('Dışa aktarmadan önce kayıp medyaları yeniden bağlayın')
            setRelinkOpen(true)
            return
          }
          setExportResultPath(null)
          setExportError(null)
          setExportOpen(true)
        }}
      />

      {offlineMediaItems.length > 0 && (
        <div className="pointer-events-auto absolute right-4 top-16 z-40">
          <button
            type="button"
            data-testid="offline-media-pill"
            onClick={() => setRelinkOpen(true)}
            className="inline-flex items-center gap-2 rounded-full border border-rose-500/50 bg-[#241014]/95 px-3.5 py-1 text-[11px] font-semibold text-rose-200 shadow-lg backdrop-blur transition hover:bg-rose-950"
          >
            <span className="h-2 w-2 rounded-full bg-rose-500" />
            Kayıp Medya ({offlineMediaItems.length})
          </button>
        </div>
      )}

      <NoirLauncher
        open={showLauncher}
        engine={engine}
        appVersion={appVersion}
        recentProjects={recentProjects}
        hasActiveWork={clips.length > 0 || lib.items.length > 0}
        onEnterStudio={() => setShowLauncher(false)}
        onStartFreshStudio={handleStartFreshStudio}
        onStartWithTemplate={handleStartWithTemplate}
        onOpenProjectDialog={handleLoadProject}
        onOpenRecentProject={handleOpenRecentProject}
        autosaveStatus={autosaveStatus}
        onRestoreAutosave={handleRestoreAutosave}
        onDismissAutosave={handleDismissAutosave}
      />

      {statusToast && (
        <div className="pointer-events-none absolute left-1/2 top-16 z-40 -translate-x-1/2 rounded-full border border-[var(--accent)]/50 bg-[var(--bg-panel)] px-4 py-1.5 font-mono text-[11px] text-[var(--accent)] shadow-lg">
          {statusToast}
        </div>
      )}

      <AboutModal open={aboutOpen} onClose={() => setAboutOpen(false)} />
      <MediaRelinkModal
        open={relinkOpen}
        offlineItems={offlineMediaItems}
        onClose={() => setRelinkOpen(false)}
        onApplyRelink={handleApplyRelink}
      />
      <ExportModal
        open={exportOpen}
        settings={exportSettings}
        onSettings={setExportSettings}
        exporting={exporting}
        progress={exportProgress}
        resultPath={exportResultPath}
        error={exportError}
        onStart={handleStartExport}
        onCancel={() => window.noircut?.cancelExport()}
        onClose={() => setExportOpen(false)}
        onReveal={(p) => window.noircut?.revealInFolder(p)}
      />

      {player.orderedAudioLanes.map((laneId) => (
        <audio
          key={laneId}
          ref={(el) => player.registerAudioEl(laneId, el)}
          crossOrigin="anonymous"
          className="hidden"
          preload="auto"
        />
      ))}

      {(tab === 'AUDIO' || tab === 'SUBTITLES' || tab === 'EXPORT') && (
        <div className="pointer-events-none fixed -left-[9999px] top-0 h-px w-px overflow-hidden opacity-0" aria-hidden="true">
          <video
            {...player.videoProps}
            ref={(el) => player.registerVideoBufferEl('A', el)}
            crossOrigin="anonymous"
            playsInline
            preload="auto"
          />
          <video
            {...player.videoProps}
            ref={(el) => player.registerVideoBufferEl('B', el)}
            crossOrigin="anonymous"
            playsInline
            preload="auto"
          />
        </div>
      )}

      {tab === 'GRADE' ? (
        <div key="grade-ws" className="workspace-enter flex min-h-0 flex-1 flex-col">
          <GradeWorkspace
          media={monitorMedia}
          mediaItems={lib.items}
          mediaMap={mediaMap}
          v1Clips={v1Clips}
          activeClip={player.activePrimaryClip ?? targetGradeClip}
          overlayLayers={player.overlayVisualClips}
          registerOverlayVideoEl={player.registerOverlayVideoEl}
          registerVideoBufferEl={player.registerVideoBufferEl}
          selectedClipId={selectedClipId}
          onSelectClip={(clipId, seekTime) => {
            setSelectedClipId(clipId)
            if (seekTime !== undefined) player.seek(seekTime)
          }}
          onImportMedia={lib.importMedia}
          videoProps={player.videoProps}
          videoRef={player.videoRef}
          error={player.error}
          playing={player.playing}
          time={player.time}
          timeRef={player.timeRef}
          subscribeTime={player.subscribeTime}
          duration={player.duration || total}
          onToggle={player.toggle}
          onSeek={player.seek}
          onScrubStart={player.beginScrub}
          onScrubEnd={player.endScrub}
          onDropMedia={lib.setActiveId}
          grade={activeGrade}
          onGrade={updateActiveGrade}
          activeLut={activeLut}
          customLuts={Object.values(customLuts)}
          onImportLut={handleImportLut}
          onAutoWhiteBalance={handleAutoWhiteBalance}
          wbPickerActive={wbPickerActive}
          onToggleWbPicker={() => setWbPickerActive((v) => !v)}
          onPickWbRgb={handlePickWbRgb}
          onCancelWbPicker={() => setWbPickerActive(false)}
          stills={stills}
          hasCopiedGrade={copiedGrade !== null}
          onGrabStill={handleGrabStill}
          onCopyGrade={handleCopyGrade}
          onPasteGrade={handlePasteGrade}
          onApplyStill={handleApplyStill}
          onDeleteStill={handleDeleteStill}
          onApplyGradeToTimeline={applyGradeToAllV1}
          onRegisterImportedLut={registerImportedLut}
          onBeginTransaction={history.beginTransaction}
          onCommitTransaction={history.commitTransaction}
          onAbortTransaction={history.abortTransaction}
        />
        </div>
      ) : tab === 'EXPORT' ? (
        <div key="export-ws" className="workspace-enter flex min-h-0 flex-1 flex-col">
          <ExportWorkspace
          settings={exportSettings}
          onSettings={setExportSettings}
          exporting={exporting}
          progress={exportProgress}
          resultPath={exportResultPath}
          error={exportError}
          clipCount={clips.length}
          totalDuration={total}
          subtitleCount={subtitles.length}
          onStart={handleStartExport}
          onCancel={() => window.noircut?.cancelExport()}
          onReveal={(p) => window.noircut?.revealInFolder(p)}
          engine={engine}
          inPoint={inPoint}
          outPoint={outPoint}
          exportQueue={exportQueue}
          queueRunning={queueRunning}
          queuePaused={queuePaused}
          renderLogs={renderLogs}
          onAddToQueue={handleAddToQueue}
          onStartQueue={handleStartQueue}
          onPauseResumeQueue={handlePauseResumeQueue}
          onRetryQueueJob={handleRetryQueueJob}
          onCancelQueueJob={handleCancelQueueJob}
          onRemoveQueueJob={(id) =>
            setExportQueue((prev) => prev.filter((j) => j.id !== id))
          }
          onClearFinishedQueue={() =>
            setExportQueue((prev) =>
              prev.filter((j) => j.status === 'pending' || j.status === 'running' || j.status === 'paused')
            )
          }
        />
        </div>
      ) : (
        <>
          <div className="flex min-h-0 flex-1 gap-3">
            {tab === 'AUDIO' ? (
              <AudioWorkspace
                activeClip={targetEditClip}
                clips={clips}
                lanes={lanes}
                peaksMap={lib.peaksMap}
                playing={player.playing}
                time={player.time}
                subscribeTime={player.subscribeTime}
                masterGainDb={masterGainDb}
                onMasterGainChange={setMasterGainDb}
                onToggleLane={(laneId, key) => {
                  if (key === 'muted') toggleMute(laneId)
                  else toggleSolo(laneId)
                }}
                onUpdateClip={updateClip}
                autoDucking={autoDucking}
                onToggleAutoDucking={handleToggleAutoDucking}
                onAddSoundscapeClip={handleAddSoundscapeClip}
                onSelectClip={setSelectedClipId}
              />
            ) : tab === 'SUBTITLES' ? (
              <SubtitlesWorkspace
                clips={clips}
                lanes={lanes}
                mediaMap={mediaMap}
                peaksMap={lib.peaksMap}
                subtitles={subtitles}
                subtitleStyle={subtitleStyle}
                time={player.time}
                fps={monitorMedia?.fps || 25}
                onUpdateSubtitles={(next) => {
                  recordHistory('Altyazı Güncelleme', 'subtitles')
                  setSubtitles(next)
                }}
                onUpdateSubtitleStyle={setSubtitleStyle}
                onSeek={player.seek}
                onAddMarkersFromSilence={handleAddMarkersFromSilence}
                onSplitClipsAtSilence={handleSplitClipsAtSilence}
                onRemoveDetectedSilence={handleRemoveDetectedSilence}
                onShowToast={showToast}
              />
            ) : (
              <>
                {tab === 'EFFECTS' ? (
                  <EffectsLibraryPanel
                    width={leftWidth}
                    hasTargetClip
                    onAddEffect={(effectType) => {
                      if (selectedClipId && targetGradeClip && targetGradeClip.id === selectedClipId) {
                        addEffectToClip(targetGradeClip.id, effectType)
                      } else {
                        addEffectClipAt(effectType, 'FX1', player.timeRef.current)
                      }
                    }}
                    onAddEffectBlock={(effectType) => {
                      addEffectClipAt(effectType, 'FX1', player.timeRef.current)
                    }}
                    onAddTransition={(trType) => {
                      if (targetGradeClip) applyTransitionToClip(targetGradeClip.id, trType)
                    }}
                  />
                ) : (
                  <LeftPanel
                    tab={tab}
                    width={leftWidth}
                    media={lib.items}
                    activeMediaId={lib.activeId}
                    busy={lib.busy}
                    errors={lib.errors}
                    onImport={lib.importMedia}
                    onSelectMedia={lib.setActiveId}
                    onAddMediaToTimeline={appendMediaToTimeline}
                    onRemoveMedia={handleRemoveMedia}
                    onDismissErrors={lib.clearErrors}
                    activeCreditTemplate={activeCredit.templateId}
                    onSelectCreditTemplate={handleSelectCreditTemplate}
                  />
                )}
            <div
              data-testid="left-panel-resizer"
              onPointerDown={startLeftResize}
              onDoubleClick={() => setLeftWidth(276)}
              title="Sürükle: Sol panel genişliğini ayarla · Çift tıkla: Sıfırla"
              className="group -mx-1.5 flex w-2.5 shrink-0 cursor-col-resize items-center justify-center"
            >
              <div className="h-14 w-[2px] rounded-full bg-white/10 transition-all duration-150 group-hover:h-24 group-hover:bg-[var(--accent)]" />
            </div>
            <Monitor
              media={monitorMedia}
              activeClip={player.activePrimaryClip ?? targetGradeClip}
              effectClips={effectClips}
              lanes={lanes}
              overlayLayers={player.overlayVisualClips}
              registerOverlayVideoEl={player.registerOverlayVideoEl}
              registerVideoBufferEl={player.registerVideoBufferEl}
              videoProps={player.videoProps}
              videoRef={player.videoRef}
              error={player.error}
              playing={player.playing}
              shuttleRate={player.shuttleRate}
              time={player.time}
              timeRef={player.timeRef}
              subscribeTime={player.subscribeTime}
              duration={player.duration || total}
              onToggle={player.toggle}
              onShuttleReverse={() => {
                const rate = player.shuttleReverse()
                if (rate < 0) showToast(`◀◀ Geri Sarma ${Math.abs(rate)}x (J)`)
              }}
              onShuttlePause={() => {
                player.shuttlePause()
                showToast('❚❚ Durduruldu (K)')
              }}
              onShuttleForward={() => {
                const rate = player.shuttleForward()
                if (rate > 0) showToast(`▶▶ İleri Oynatma ${rate}x (L)`)
              }}
              onSeek={player.seek}
              onScrubStart={player.beginScrub}
              onScrubEnd={player.endScrub}
              onDropMedia={lib.setActiveId}
              grade={activeGrade}
              activeLut={activeLut}
              creditOverlay={monitorCreditOverlay}
              creditOverlays={monitorCreditOverlays}
              selectedCreditClipId={selectedClipId}
              onSelectCreditClip={setSelectedClipId}
              onUpdateCreditPosition={handleUpdateCreditPosition}
              onUpdateCreditFontSize={handleUpdateCreditFontSize}
              onDoubleClickCreditEdit={handleDoubleClickCreditEdit}
              onBeginTransaction={history.beginTransaction}
              onCommitTransaction={history.commitTransaction}
              onAbortTransaction={history.abortTransaction}
              twoUpPreview={twoUpPreview}
              twoUpMediaMap={Object.fromEntries(mediaMap.entries())}
              wbPickerActive={wbPickerActive}
              onPickWbRgb={handlePickWbRgb}
              onCancelWbPicker={() => setWbPickerActive(false)}
              onGrabStill={handleGrabStill}
              onCopyGrade={handleCopyGrade}
              onPasteGrade={handlePasteGrade}
              hasCopiedGrade={copiedGrade !== null}
              proxyPlaybackMode={proxyPlaybackMode}
              onProxyPlaybackModeChange={handleProxyPlaybackModeChange}
              offlineClipName={activeOfflineClipName}
              onOpenRelink={() => setRelinkOpen(true)}
              proxyScale={proxyScale}
              onProxyScaleChange={handleProxyScaleChange}
              onBatchProxyGenerate={handleBatchProxyGenerate}
              subtitles={subtitles}
              subtitleStyle={subtitleStyle}
              sourceMedia={lib.active}
              onInsertFromSource={handleInsertFromSource}
              onShowToast={showToast}
            />
            <div
              data-testid="right-panel-resizer"
              onPointerDown={startRightResize}
              onDoubleClick={() => setRightWidth(316)}
              title="Sürükle: Sağ panel genişliğini ayarla · Çift tıkla: Sıfırla"
              className="group -mx-1.5 flex w-2.5 shrink-0 cursor-col-resize items-center justify-center"
            >
              <div className="h-14 w-[2px] rounded-full bg-white/10 transition-all duration-150 group-hover:h-24 group-hover:bg-[var(--accent)]" />
            </div>
            {tab === 'EFFECTS' ? (
              <EffectStackPanel
                width={rightWidth}
                clip={targetGradeClip}
                focusedEffectId={focusedEffectId}
                selectedEffectClip={
                  selectedEffectClipId
                    ? effectClips.find((ec) => ec.id === selectedEffectClipId) ?? null
                    : null
                }
                selectedTransitionClip={
                  selectedTransitionClipId
                    ? clips.find((c) => c.id === selectedTransitionClipId) ?? null
                    : null
                }
                time={player.time}
                onToggleEffect={toggleClipEffectBypass}
                onRemoveEffect={removeClipEffect}
                onReorderEffects={reorderClipEffects}
                onUpdateParam={updateClipEffectParam}
                onToggleKeyframe={toggleClipEffectKeyframe}
                onSetKeyframeEasing={setClipEffectKeyframeEasing}
                onToggleEffectClipBypass={toggleEffectClipBypass}
                onRemoveEffectClip={removeEffectClip}
                onUpdateEffectClipParam={updateEffectClipParam}
                onToggleEffectClipKeyframe={toggleEffectClipKeyframe}
                onSetEffectClipKeyframeEasing={setEffectClipKeyframeEasing}
                onClearEffectClipSelection={() => setSelectedEffectClipId(null)}
                onUpdateTransition={updateClipTransition}
                onRemoveTransition={removeClipTransition}
                onClearTransitionSelection={() => setSelectedTransitionClipId(null)}
              />
            ) : (
              <RightPanel
                tab={tab}
                width={rightWidth}
                activeClip={targetEditClip}
                time={player.time}
                onSeek={player.seek}
                onUpdateClip={updateClip}
                onTrackMask={(id) => void handleTrackClipMask(id)}
                trackingMask={trackingMask}
                grade={activeGrade}
                activeClipName={targetGradeClip?.name ?? null}
                onGrade={updateActiveGrade}
                onAutoWhiteBalance={handleAutoWhiteBalance}
                wbPickerActive={wbPickerActive}
                onToggleWbPicker={() => setWbPickerActive((v) => !v)}
                credit={activeCredit}
              onCredit={handleUpdateCredit}
              onAddCreditToTimeline={handleAddCreditToTimeline}
              autoDucking={autoDucking}
              onToggleAutoDucking={handleToggleAutoDucking}
              onAddSoundscapeClip={handleAddSoundscapeClip}
              onFreezeFrame={handleFreezeFrame}
              clips={clips}
              customLuts={Object.values(customLuts)}
            />
            )}
              </>
            )}
          </div>

          {/* Timeline Yükseklik Ayar Tutamacı */}
          <div
            data-testid="timeline-resizer"
            onPointerDown={startTimelineResize}
            onDoubleClick={() => setTimelineHeight(DEFAULT_TIMELINE_HEIGHT)}
            title="Sürükle: Timeline yüksekliğini ayarla · Çift tıkla: Varsayılana sıfırla"
            className="group -my-1.5 flex h-2.5 shrink-0 cursor-row-resize items-center justify-center"
          >
            <div className="h-[2px] w-16 rounded-full bg-white/10 transition-colors group-hover:w-28 group-hover:bg-[var(--accent)]" />
          </div>

          <Timeline
            height={timelineHeight}
            clips={clips}
            mediaMap={mediaMap}
            peaksMap={lib.peaksMap}
            lanes={lanes}
            selectedClipId={selectedClipId}
            selectedClipIds={selectedClipIds}
            total={total}
            time={player.time}
            timeRef={player.timeRef}
            subscribeTime={player.subscribeTime}
            fps={monitorMedia?.fps || 25}
            playing={player.playing}
            shuttleRate={player.shuttleRate}
            canPlay={clips.length > 0}
            inPoint={inPoint}
            outPoint={outPoint}
            canUndo={history.canUndo}
            canRedo={history.canRedo}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onMarkIn={handleMarkIn}
            onMarkOut={handleMarkOut}
            onClearInOut={handleClearInOut}
            markers={markers}
            activeMarkerId={activeMarkerId}
            onAddMarkerAtPlayhead={handleAddMarkerAtPlayhead}
            onDetectScenes={() => void handleDetectMarkers('scene-cut')}
            onDetectTransients={() => void handleDetectMarkers('audio-transient')}
            onBeatSyncSplit={handleBeatSyncSplit}
            onClearTransients={handleClearTransients}
            audioTransientCount={audioTransientTimes.length}
            detectedBpm={detectedBpm}
            analyzingMarkers={analyzingMarkers}
            onSelectMarker={setActiveMarkerId}
            onUpdateMarker={handleUpdateMarker}
            onDeleteMarker={handleDeleteMarker}
            onStepMarker={handleStepMarker}
            onSeek={player.seek}
            onScrubStart={player.beginScrub}
            onScrubEnd={player.endScrub}
            onPlay={player.toggle}
            onCut={cut}
            onDeleteSelected={deleteSelected}
            onRippleDelete={rippleDeleteSelected}
            onCloseGaps={closeGaps}
            onRippleCloseGap={handleRippleCloseGap}
            rippleMode={rippleMode}
            onToggleRippleMode={() => setRippleMode((v) => !v)}
            onDetachSelected={detachSelected}
            onSelectClip={handleSelectClip}
            onSelectClips={handleSelectClips}
            onUpdateClip={updateClip}
            onBatchUpdateClips={batchUpdateClips}
            onToggleMute={toggleMute}
            onToggleSolo={toggleSolo}
            onToggleLockLane={toggleLockLane}
            onToggleHideLane={toggleHideLane}
            onDuplicateLane={duplicateLane}
            onReorderLane={reorderLane}
            onAddVideoLane={addVideoLane}
            onAddAudioLane={addAudioLane}
            onAddFxLane={addFxLane}
            onRemoveLane={removeLane}
            onDropMediaToLane={dropMediaToLane}
            onDropEffectToClip={addEffectToClip}
            effectClips={effectClips}
            selectedEffectClipId={selectedEffectClipId}
            onSelectEffectClip={(id) => {
              setSelectedEffectClipId(id)
              if (id) {
                setSelectedTransitionClipId(null)
                setTab('EFFECTS')
              }
            }}
            onUpdateEffectClip={updateEffectClip}
            onDropEffectClipToLane={addEffectClipAt}
            onFocusClipEffect={(clipId, effectId) => {
              setSelectedClipId(clipId)
              setSelectedEffectClipId(null)
              setSelectedTransitionClipId(null)
              setFocusedEffectId(effectId)
              setTab('EFFECTS')
            }}
            onToggleClipEffectBypass={(clipId, effectId) => {
              toggleClipEffectBypass(effectId, clipId)
            }}
            onDropTransitionToCut={applyTransitionToClip}
            selectedTransitionClipId={selectedTransitionClipId}
            onSelectTransition={(id) => {
              setSelectedTransitionClipId(id)
              if (id) setTab('EFFECTS')
            }}
            onCutClipAt={cutClipAt}
            onGroupSelected={handleGroupSelected}
            onLinkSelected={handleLinkSelected}
            onNestSelected={handleNestSelected}
            onBeginTransaction={history.beginTransaction}
            onCommitTransaction={history.commitTransaction}
            onAbortTransaction={history.abortTransaction}
            editTool={editTool}
            onEditToolChange={setEditTool}
            onToggleSyncLock={toggleSyncLock}
            onReplaceClips={handleReplaceClips}
            onTwoUpPreviewChange={setTwoUpPreview}
            onCopyClips={copySelectedClips}
            onPasteClips={pasteClipsAction}
            canPaste={timelineClipboard.length > 0}
          />
        </>
      )}

      {pendingRecovery && (
        <RecoveryModal
          session={pendingRecovery}
          busy={recoveryBusy}
          onRecover={() => void handleRecoverSession()}
          onOpenOriginal={() => void handleOpenOriginalFromRecovery()}
          onSaveAs={() => void handleSaveAsFromRecovery()}
        />
      )}

      <div className="pointer-events-none absolute bottom-[3px] right-5 flex items-center gap-1.5 font-mono text-[9px] text-white/30">
        <span className={`h-1.5 w-1.5 rounded-full ${engine?.source === 'missing' ? 'bg-crimson' : 'bg-[var(--accent)]'}`} />
        {engineLabel}
      </div>
    </div>
  )
}
