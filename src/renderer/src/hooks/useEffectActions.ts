import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import {
  createEffectClip,
  createEffectInstance,
  findEffectKeyframeAt,
  sortEffectsByOrder,
  type EffectClip,
  type EffectEasing,
  type EffectType,
  type TimelineTransitionKind
} from '../../../shared/effects'
import {
  isVideoLane,
  type LaneId,
  type LaneMap,
  type TimelineClip
} from '../../../shared/timeline'

export interface UseEffectActionsParams {
  clips: TimelineClip[]
  effectClips: EffectClip[]
  targetGradeClip: TimelineClip | null
  targetEditClip: TimelineClip | null
  playerTime: number
  playerTimeRef: MutableRefObject<number>
  nextIdRef: MutableRefObject<number>
  setClips: (valueOrFn: TimelineClip[] | ((prev: TimelineClip[]) => TimelineClip[])) => void
  setLanes: (valueOrFn: LaneMap | ((prev: LaneMap) => LaneMap)) => void
  setEffectClips: (valueOrFn: EffectClip[] | ((prev: EffectClip[]) => EffectClip[])) => void
  setSelectedClipId: (id: string | null) => void
  setSelectedEffectClipId: Dispatch<SetStateAction<string | null>>
  setSelectedTransitionClipId: Dispatch<SetStateAction<string | null>>
  recordHistory: (label: string, coalesceKey?: string) => void
  showToast: (msg: string) => void
}

/**
 * Klip efekt yığını (FX Stack), bağımsız FX1 efekt blokları, klip geçişleri (Transitions)
 * ve Freeze Frame (kare dondurma) aksiyonlarını yöneten domain hook'u.
 */
export function useEffectActions(params: UseEffectActionsParams) {
  const {
    clips,
    effectClips,
    targetGradeClip,
    targetEditClip,
    playerTime,
    playerTimeRef,
    nextIdRef,
    setClips,
    setLanes,
    setEffectClips,
    setSelectedClipId,
    setSelectedEffectClipId,
    setSelectedTransitionClipId,
    recordHistory,
    showToast
  } = params

  const addEffectToClip = useCallback(
    (clipId: string, effectType: EffectType) => {
      const target = clips.find((c) => c.id === clipId)
      if (!target || !isVideoLane(target.lane)) return
      const existing = sortEffectsByOrder(target.effects)
      const nextOrder = existing.length > 0 ? existing[existing.length - 1].order + 1 : 0
      const fx = createEffectInstance(effectType, `fx_${nextIdRef.current++}`, nextOrder)
      recordHistory(`Efekt Ekle (${fx.name})`)
      setClips((cs) =>
        cs.map((c) =>
          c.id === clipId ? { ...c, effects: [...sortEffectsByOrder(c.effects), fx] } : c
        )
      )
      setSelectedClipId(clipId)
      showToast(`Efekt eklendi: ${fx.name}`)
    },
    [clips, nextIdRef, recordHistory, setClips, setSelectedClipId, showToast]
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
    [targetGradeClip, targetEditClip, recordHistory, setClips]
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
    [targetGradeClip, targetEditClip, recordHistory, setClips]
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
    [targetGradeClip, targetEditClip, recordHistory, setClips]
  )

  const updateClipEffectParam = useCallback(
    (effectId: string, param: string, value: number) => {
      const target = targetGradeClip ?? targetEditClip
      if (!target) return
      const localTime = Math.max(0, Math.min(target.duration, playerTime - target.start))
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
                      id: `ekf_${nextIdRef.current++}`,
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
    [targetGradeClip, targetEditClip, playerTime, nextIdRef, setClips]
  )

  const toggleClipEffectKeyframe = useCallback(
    (effectId: string, param: string, currentValue: number) => {
      const target = targetGradeClip ?? targetEditClip
      if (!target) return
      const localTime = Math.max(0, Math.min(target.duration, playerTime - target.start))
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
                    id: `ekf_${nextIdRef.current++}`,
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
    [targetGradeClip, targetEditClip, playerTime, nextIdRef, recordHistory, setClips]
  )

  const addEffectClipAt = useCallback(
    (effectType: EffectType, trackId?: LaneId, startTime?: number) => {
      const targetTrack = trackId ?? 'FX1'
      const atTime =
        typeof startTime === 'number' && Number.isFinite(startTime)
          ? Math.max(0, startTime)
          : Math.max(0, playerTimeRef.current ?? playerTime)
      const ec = createEffectClip(
        effectType,
        `fxc_${nextIdRef.current++}`,
        targetTrack,
        atTime,
        2.0
      )
      setLanes((ls) =>
        ls[targetTrack] ? ls : { ...ls, [targetTrack]: { muted: false, solo: false } }
      )
      setEffectClips((prev) => [...prev, ec])
      setSelectedEffectClipId(ec.id)
      setSelectedTransitionClipId(null)
      showToast(`${ec.name} (${targetTrack} @ ${ec.startTime.toFixed(1)}s)`)
    },
    [
      nextIdRef,
      playerTime,
      playerTimeRef,
      setEffectClips,
      setLanes,
      setSelectedEffectClipId,
      setSelectedTransitionClipId,
      showToast
    ]
  )

  const updateEffectClip = useCallback(
    (id: string, patch: Partial<EffectClip>) => {
      setEffectClips((prev) => prev.map((ec) => (ec.id === id ? { ...ec, ...patch } : ec)))
    },
    [setEffectClips]
  )

  const toggleEffectClipBypass = useCallback(
    (id: string) => {
      setEffectClips((prev) =>
        prev.map((ec) => (ec.id === id ? { ...ec, enabled: !ec.enabled } : ec))
      )
    },
    [setEffectClips]
  )

  const removeEffectClip = useCallback(
    (id: string) => {
      setEffectClips((prev) => prev.filter((ec) => ec.id !== id))
      setSelectedEffectClipId((cur) => (cur === id ? null : cur))
    },
    [setEffectClips, setSelectedEffectClipId]
  )

  const updateEffectClipParam = useCallback(
    (id: string, param: string, value: number) => {
      const target = effectClips.find((ec) => ec.id === id)
      if (!target) return
      const localTime = Math.max(0, Math.min(target.duration, playerTime - target.startTime))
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
                  id: `eckf_${nextIdRef.current++}`,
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
    [effectClips, nextIdRef, playerTime, setEffectClips]
  )

  const toggleEffectClipKeyframe = useCallback(
    (id: string, param: string, currentValue: number) => {
      const target = effectClips.find((ec) => ec.id === id)
      if (!target) return
      const localTime = Math.max(0, Math.min(target.duration, playerTime - target.startTime))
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
                id: `eckf_${nextIdRef.current++}`,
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
    [effectClips, nextIdRef, playerTime, setEffectClips]
  )

  const setEffectClipKeyframeEasing = useCallback(
    (id: string, param: string, easing: EffectEasing) => {
      const target = effectClips.find((ec) => ec.id === id)
      if (!target) return
      const localTime = Math.max(0, Math.min(target.duration, playerTime - target.startTime))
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
    [effectClips, playerTime, setEffectClips]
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
    [clips, recordHistory, setClips, setSelectedTransitionClipId, showToast]
  )

  const updateClipTransition = useCallback(
    (
      clipId: string,
      patch: { transitionDuration?: number; transitionEasing?: EffectEasing }
    ) => {
      setClips((cs) => cs.map((c) => (c.id === clipId ? { ...c, ...patch } : c)))
    },
    [setClips]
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
    [recordHistory, setClips, setSelectedTransitionClipId]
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
          id: `c_frz_${nextIdRef.current++}`,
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
                id: `c_aft_${nextIdRef.current++}`,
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
    [clips, nextIdRef, recordHistory, setClips, showToast]
  )

  const setClipEffectKeyframeEasing = useCallback(
    (effectId: string, param: string, easing: EffectEasing) => {
      const target = targetGradeClip ?? targetEditClip
      if (!target) return
      const localTime = Math.max(0, Math.min(target.duration, playerTime - target.start))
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
    [targetGradeClip, targetEditClip, playerTime, recordHistory, setClips]
  )

  return {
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
  }
}
