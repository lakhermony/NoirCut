import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  cloneColorGrade,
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
  NOIR_SOUNDSCAPE_PRESETS,
  clipAt,
  clipEnd,
  clipEndExact,
  cloneKeyframes,
  defaultClipMask,
  defaultClipTransform,
  defaultLanes,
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
  projectEnd,
  rippleCloseGap,
  round3,
  type GradeStill,
  type LaneId,
  type LaneMap,
  type NoirSoundscapeId,
  type TimelineClip
} from '../../shared/timeline'
import { splitKeyframesAt } from '../../shared/audioAutomation'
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
import {
  type HistoryEntry as PatchHistoryEntry,
  type ProjectDocument,
  type RecoveryJournalLine
} from '../../shared/recovery'
import type {
  EngineInfo,
  MediaItem,
  RelinkApplyEntry
} from '../../shared/types'
import AudioWorkspace from './components/AudioWorkspace'
import CommandIsland from './components/CommandIsland'
import AboutModal from './components/AboutModal'
import { MediaRelinkModal } from './components/MediaRelinkModal'
import ExportModal from './components/ExportModal'
import ExportWorkspace from './components/ExportWorkspace'
import EffectsLibraryPanel from './components/effects/EffectsLibraryPanel'
import EffectStackPanel from './components/effects/EffectStackPanel'
import GradeWorkspace from './components/GradeWorkspace'
import LeftPanel from './components/LeftPanel'
import Monitor from './components/Monitor'
import NoirLauncher, { type ProjectTemplateId } from './components/NoirLauncher'
import RightPanel from './components/RightPanel'
import SubtitlesWorkspace from './components/SubtitlesWorkspace'
import Timeline from './components/Timeline'
import { useEffectActions } from './hooks/useEffectActions'
import { useExportFlow } from './hooks/useExportFlow'
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts'
import { useMarkerAndSilenceActions } from './hooks/useMarkerAndSilenceActions'
import { useMediaLibrary } from './hooks/useMediaLibrary'
import { getPlayableUrl, usePlayer } from './hooks/usePlayer'
import { useProjectPersistence } from './hooks/useProjectPersistence'
import { trackVideoMaskRegion } from './lib/motion-tracker'
import { buildProjectTemplatePreset } from './lib/project-templates'
import { sampleAutoWhiteBalanceFromVideo } from './lib/white-balance'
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
  const pendingJournalRef = useRef<RecoveryJournalLine[]>([])
  const patchesSinceSnapshotRef = useRef(0)
  const journalFlushTimerRef = useRef<number | null>(null)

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
  const [relinkOpen, setRelinkOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [rippleMode, setRippleMode] = useState(false)
  const [statusToast, setStatusToast] = useState<string | null>(null)
  const [wbPickerActive, setWbPickerActive] = useState(false)
  const [showLauncher, setShowLauncher] = useState(true)
  const [appVersion, setAppVersion] = useState('1.0.27')

  useEffect(() => {
    window.noircut?.getAppVersion?.().then((v) => {
      if (v) setAppVersion(v)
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

  const handleSmartProxyGenerate = useCallback(
    async (mediaIds: string[], scale: '1/2' | '1/4') => {
      setProxyScale(scale)
      setProxyPlaybackMode('auto')
      void window.noircut?.setProxyConfig?.({ resolutionScale: scale, playbackMode: 'auto' })
      const res = await window.noircut?.generateBatchProxies?.(mediaIds, scale)
      if (res && res.started > 0) {
        setStatusToast(`⚡ ${res.started} ağır medya için arka plan proxy başlatıldı (${scale})`)
      } else {
        setStatusToast('Seçili klipler için proxy zaten hazır veya kuyrukta')
      }
    },
    []
  )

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

  const {
    addEffectToClip,
    toggleClipEffectBypass,
    removeClipEffect,
    reorderClipEffects,
    updateClipEffectParam,
    toggleClipEffectKeyframe,
    setClipEffectKeyframeEasing,
    addEffectClipAt,
    updateEffectClip,
    toggleEffectClipBypass,
    removeEffectClip,
    updateEffectClipParam,
    toggleEffectClipKeyframe,
    setEffectClipKeyframeEasing,
    applyTransitionToClip,
    updateClipTransition,
    removeClipTransition,
    handleFreezeFrame
  } = useEffectActions({
    clips,
    effectClips,
    targetGradeClip,
    targetEditClip,
    playerTime: player.time,
    playerTimeRef: player.timeRef,
    nextIdRef: nextId,
    setClips,
    setLanes,
    setEffectClips,
    setSelectedClipId,
    setSelectedEffectClipId,
    setSelectedTransitionClipId,
    recordHistory,
    showToast
  })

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
  const {
    activeMarkerId,
    setActiveMarkerId,
    analyzingMarkers,
    audioTransientTimes,
    detectedBpm,
    handleAddMarkerAtPlayhead,
    handleDetectMarkers,
    handleClearTransients,
    handleBeatSyncSplit,
    handleUpdateMarker,
    handleDeleteMarker,
    handleStepMarker,
    handleAddMarkersFromSilence,
    handleSplitClipsAtSilence,
    handleRemoveDetectedSilence
  } = useMarkerAndSilenceActions({
    markers,
    effectClips,
    targetEditClip,
    selectedEffectClipId,
    stateSnapshotRef,
    playerTimeRef: player.timeRef,
    seekTo: player.seek,
    nextIdRef: nextId,
    setClips,
    setMarkers,
    setEffectClips,
    recordHistory,
    showToast
  })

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
    const res = sampleAutoWhiteBalanceFromVideo(player.videoRef.current, activeGrade.exposure)
    if (!res) return
    const { temperature, tint } = res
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
  const {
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
  } = useProjectPersistence({
    history,
    activeMediaId: lib.activeId,
    mediaItems: lib.items,
    replaceAllMedia: lib.replaceAll,
    playing: player.playing,
    seekTo: player.seek,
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
  })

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
      const preset = buildProjectTemplatePreset(templateId)
      setLanes(preset.lanes)
      setExportSettings((s) => ({ ...s, ...preset.exportPatch }))
      if (preset.subtitleAnimation) {
        setSubtitleStyle((st) => ({ ...st, animation: preset.subtitleAnimation }))
      }
      if (preset.gradePatch) {
        setFallbackGrade((g) => ({ ...g, ...preset.gradePatch }))
      }
      setAutoDucking(preset.autoDucking)
      showToast(preset.toastMessage)
    },
    [handleStartFreshStudio, showToast]
  )

  const openRelinkModal = useCallback(() => setRelinkOpen(true), [])
  const {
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
  } = useExportFlow({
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
    onOpenRelink: openRelinkModal,
    showToast
  })

  useKeyboardShortcuts({
    showLauncher,
    exportOpen,
    aboutOpen,
    hasPendingRecovery: Boolean(pendingRecovery),
    rippleMode,
    selectedEffectClipId,
    getSelectedClipCount: () => stateSnapshotRef.current.selectedClipIds.length,
    setTab,
    setEditTool,
    handleSaveProject,
    handleLoadProject,
    handleUndo,
    handleRedo,
    copySelectedClips,
    pasteClipsAction,
    handleSelectAllClips,
    handleGroupSelected,
    handleLinkSelected,
    handleClearSelection,
    handleApplyJLCutMacro,
    togglePlay: player.toggle,
    shuttleReverse: player.shuttleReverse,
    shuttlePause: player.shuttlePause,
    shuttleForward: player.shuttleForward,
    handleMarkIn,
    handleMarkOut,
    handleAddMarkerAtPlayhead,
    cut,
    removeEffectClip,
    handleAtomicRippleDelete,
    deleteSelected,
    showToast
  })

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
                    onSmartProxyGenerate={handleSmartProxyGenerate}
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
