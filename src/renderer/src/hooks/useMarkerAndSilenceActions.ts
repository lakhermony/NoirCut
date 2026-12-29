import { useCallback, useMemo, useState, type MutableRefObject } from 'react'
import {
  estimateBpmFromTimestamps,
  splitClipListAtTimes,
  splitEffectClipsAtTimes
} from '../../../shared/beat-sync'
import type { EffectClip } from '../../../shared/effects'
import {
  clipEndExact,
  isVideoLane,
  round3,
  type CaseMarker,
  type CaseMarkerColor,
  type LaneId,
  type LaneMap,
  type TimelineClip
} from '../../../shared/timeline'
import type { SilenceRegion } from '../../../shared/types'

export interface MarkerSilenceSnapshot {
  clips: TimelineClip[]
  lanes: LaneMap
  markers: CaseMarker[]
  selectedClipId: string | null
  selectedClipIds: string[]
}

export interface UseMarkerAndSilenceActionsParams {
  markers: CaseMarker[]
  effectClips: EffectClip[]
  targetEditClip: TimelineClip | null
  selectedEffectClipId: string | null
  stateSnapshotRef: MutableRefObject<MarkerSilenceSnapshot>
  playerTimeRef: MutableRefObject<number>
  seekTo: (t: number) => void
  nextIdRef: MutableRefObject<number>
  setClips: (valueOrFn: TimelineClip[] | ((prev: TimelineClip[]) => TimelineClip[])) => void
  setMarkers: (valueOrFn: CaseMarker[] | ((prev: CaseMarker[]) => CaseMarker[])) => void
  setEffectClips: (valueOrFn: EffectClip[] | ((prev: EffectClip[]) => EffectClip[])) => void
  recordHistory: (label: string, coalesceKey?: string) => void
  showToast: (msg: string) => void
}

/**
 * Sahne İşaretçileri (Case Markers), Sahne Kesimi / Ses Transient algılama,
 * Beat Sync (BPM) ritim kesimi ve Otomatik Sessizlik algılama/bölme/çıkarma aksiyonları.
 */
export function useMarkerAndSilenceActions(params: UseMarkerAndSilenceActionsParams) {
  const {
    markers,
    effectClips,
    targetEditClip,
    selectedEffectClipId,
    stateSnapshotRef,
    playerTimeRef,
    seekTo,
    nextIdRef,
    setClips,
    setMarkers,
    setEffectClips,
    recordHistory,
    showToast
  } = params

  const [activeMarkerId, setActiveMarkerId] = useState<string | null>(null)
  const [analyzingMarkers, setAnalyzingMarkers] = useState(false)

  const handleAddMarkerAtPlayhead = useCallback(() => {
    const t = Number(playerTimeRef.current.toFixed(3))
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
      id: `marker-${nextIdRef.current++}`,
      time: t,
      title: `Sahne #${cur.length + 1}`,
      note: '',
      color
    }
    recordHistory('Sahne İşaretçisi Ekle')
    setMarkers((ms) => [...ms, newMarker].sort((a, b) => a.time - b.time))
    setActiveMarkerId(newMarker.id)
    showToast(`◆ Sahne İşaretçisi eklendi (${t.toFixed(2)}s)`)
  }, [nextIdRef, playerTimeRef, recordHistory, setMarkers, showToast, stateSnapshotRef])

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
        recordHistory(
          kind === 'scene-cut' ? 'Sahne Kesimi İşaretçileri' : 'Ses Transient İşaretçileri'
        )
        const added: CaseMarker[] = mapped.map((timeSec, idx) => ({
          id: `marker-${nextIdRef.current++}-${idx}`,
          time: timeSec,
          title: kind === 'scene-cut' ? `Kesim ${idx + 1}` : `Vuruş ${idx + 1}`,
          note: kind === 'scene-cut' ? 'FFmpeg Scene Cut' : 'PCM Audio Transient',
          color: kind === 'scene-cut' ? 'amber' : 'cyan',
          kind
        }))
        setMarkers((ms) =>
          [...ms.filter((m) => m.kind !== kind), ...added].sort((a, b) => a.time - b.time)
        )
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
    [analyzingMarkers, nextIdRef, recordHistory, setMarkers, showToast, targetEditClip]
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
  }, [recordHistory, setMarkers, showToast])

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
        () => `fxc_${nextIdRef.current++}`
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
      () => `clip-${nextIdRef.current++}`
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
  }, [
    audioTransientTimes,
    detectedBpm,
    effectClips,
    nextIdRef,
    recordHistory,
    selectedEffectClipId,
    setClips,
    setEffectClips,
    showToast,
    stateSnapshotRef
  ])

  const handleUpdateMarker = useCallback(
    (id: string, patch: Partial<CaseMarker>) => {
      recordHistory('Yönetmen Notu Güncelle', `marker-${id}`)
      setMarkers((ms) =>
        ms.map((m) => (m.id === id ? { ...m, ...patch } : m)).sort((a, b) => a.time - b.time)
      )
    },
    [recordHistory, setMarkers]
  )

  const handleDeleteMarker = useCallback(
    (id: string) => {
      recordHistory('Sahne İşaretçisi Sil')
      setMarkers((ms) => ms.filter((m) => m.id !== id))
      setActiveMarkerId((cur) => (cur === id ? null : cur))
      showToast('Sahne işaretçisi silindi')
    },
    [recordHistory, setMarkers, showToast]
  )

  const handleStepMarker = useCallback(
    (dir: -1 | 1) => {
      const sorted = [...stateSnapshotRef.current.markers].sort((a, b) => a.time - b.time)
      if (sorted.length === 0) return
      const curT = playerTimeRef.current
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
        seekTo(target.time)
        setActiveMarkerId(target.id)
        showToast(`◆ ${target.title} (${target.time.toFixed(2)}s)`)
      }
    },
    [playerTimeRef, seekTo, showToast, stateSnapshotRef]
  )

  const handleAddMarkersFromSilence = useCallback(
    (regions: SilenceRegion[]) => {
      if (regions.length === 0) return
      recordHistory(`Sessizlik İşaretçileri (${regions.length})`)
      setMarkers((ms) => {
        const added: CaseMarker[] = regions.map((r, idx) => ({
          id: `marker-${nextIdRef.current++}`,
          time: round3(r.start),
          title: `Sessiz #${idx + 1} (${r.duration.toFixed(2)}s)`,
          note: `${r.avgDb} dB · ${r.start.toFixed(2)}s – ${r.end.toFixed(2)}s`,
          color: 'cyan'
        }))
        return [...ms, ...added].sort((a, b) => a.time - b.time)
      })
      showToast(`${regions.length} sessiz bölge için timeline işaretçisi eklendi`)
    },
    [nextIdRef, recordHistory, setMarkers, showToast]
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
              id: `clip-${nextIdRef.current++}`,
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
    [nextIdRef, recordHistory, setClips, showToast, stateSnapshotRef]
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
                id: pieces.length === 0 ? c.id : `clip-${nextIdRef.current++}`,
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
    [nextIdRef, recordHistory, setClips, showToast, stateSnapshotRef]
  )

  return {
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
  }
}
