import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import type { VolumeKeyframe, VolumeKeyframeEasing } from '../../../shared/audioAutomation'
import {
  buildGraphSvgPath,
  collectAllClipDiamondMarkers,
  extractClipGraphPoints,
  getGraphChannelMeta,
  type GraphChannelId
} from '../../../shared/graphEditor'
import {
  getClipFadeInSec,
  getClipFadeOutSec,
  getClipVolumeKeyframes,
  type GainKeyframe,
  type TimelineClip,
  type TransformKeyframe
} from '../../../shared/timeline'

interface Props {
  clip: TimelineClip
  width: number
  height: number
  mode: 'gain' | 'opacity'
  onUpdateClip: (id: string, patch: Partial<TimelineClip>) => void
  onBeginTransaction?: (label: string) => void
  onCommitTransaction?: () => void
  onAbortTransaction?: () => void
  onOpenGraphEditor?: (clipId: string, channel?: GraphChannelId) => void
}

const GAIN_MIN = -60
const GAIN_MAX = 12

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function valueToY(val: number, height: number, mode: 'gain' | 'opacity'): number {
  const pad = 5
  const usable = Math.max(4, height - pad * 2)
  const norm =
    mode === 'gain'
      ? (clamp(val, GAIN_MIN, GAIN_MAX) - GAIN_MIN) / (GAIN_MAX - GAIN_MIN)
      : clamp(val, 0, 100) / 100
  return pad + (1 - norm) * usable
}

function yToValue(y: number, height: number, mode: 'gain' | 'opacity'): number {
  const pad = 5
  const usable = Math.max(4, height - pad * 2)
  const norm = clamp(1 - (y - pad) / usable, 0, 1)
  if (mode === 'gain') {
    return Number((GAIN_MIN + norm * (GAIN_MAX - GAIN_MIN)).toFixed(1))
  }
  return Math.round(norm * 100)
}

interface OverlayPoint {
  id: string
  time: number
  value: number
  easing: VolumeKeyframeEasing
}

function buildCurvePath(
  points: OverlayPoint[],
  defaultVal: number,
  dur: number,
  width: number,
  height: number,
  mode: 'gain' | 'opacity'
): string {
  if (points.length === 0) {
    const y = valueToY(defaultVal, height, mode)
    return `M 0 ${y.toFixed(1)} L ${width.toFixed(1)} ${y.toFixed(1)}`
  }
  const toX = (t: number) => clamp((t / dur) * width, 0, width)
  const cmds: string[] = []
  const firstY = valueToY(points[0].value, height, mode)
  cmds.push(`M 0 ${firstY.toFixed(1)}`)
  if (points[0].time > 0.001) {
    cmds.push(`L ${toX(points[0].time).toFixed(1)} ${firstY.toFixed(1)}`)
  }
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]
    const b = points[i + 1]
    const x0 = toX(a.time)
    const y0 = valueToY(a.value, height, mode)
    const x1 = toX(b.time)
    const y1 = valueToY(b.value, height, mode)
    if (a.easing === 'hold') {
      cmds.push(`L ${x1.toFixed(1)} ${y0.toFixed(1)}`)
      cmds.push(`L ${x1.toFixed(1)} ${y1.toFixed(1)}`)
    } else if (a.easing === 'easeInOut' && x1 - x0 > 4) {
      const steps = Math.min(16, Math.max(4, Math.round((x1 - x0) / 8)))
      for (let s = 1; s <= steps; s++) {
        const u = s / steps
        const factor = 0.5 * (1 - Math.cos(Math.PI * u))
        const px = x0 + (x1 - x0) * u
        const py = valueToY(a.value + (b.value - a.value) * factor, height, mode)
        cmds.push(`L ${px.toFixed(1)} ${py.toFixed(1)}`)
      }
    } else {
      cmds.push(`L ${x1.toFixed(1)} ${y1.toFixed(1)}`)
    }
  }
  const last = points[points.length - 1]
  if (last.time < dur - 0.001) {
    cmds.push(`L ${width.toFixed(1)} ${valueToY(last.value, height, mode).toFixed(1)}`)
  }
  return cmds.join(' ')
}

export default function ClipRubberbandOverlay({
  clip,
  width,
  height,
  mode,
  onUpdateClip,
  onBeginTransaction,
  onCommitTransaction,
  onAbortTransaction,
  onOpenGraphEditor
}: Props): React.ReactElement | null {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const [selectedPtId, setSelectedPtId] = useState<string | null>(null)
  const [dragHud, setDragHud] = useState<{ x: number; y: number; text: string } | null>(null)
  const [menuPt, setMenuPt] = useState<{ id: string; x: number; y: number } | null>(null)

  const dur = Math.max(0.05, clip.duration)
  const color = mode === 'gain' ? '#38BDF8' : '#F59E0B'

  const points: OverlayPoint[] =
    mode === 'gain'
      ? [...getClipVolumeKeyframes(clip)]
          .sort((a, b) => a.timeSec - b.timeSec)
          .map((p) => ({ id: p.id, time: p.timeSec, value: p.gainDb, easing: p.easing }))
      : [...(clip.keyframes ?? [])]
          .filter((k) => k.param === 'opacity')
          .sort((a, b) => a.time - b.time)
          .map((p) => ({
            id: p.id,
            time: p.time,
            value: p.value,
            easing: (p.easing ?? clip.keyframeEasing ?? 'ease-in-out') === 'linear' ? 'linear' : 'easeInOut'
          }))

  const defaultVal =
    mode === 'gain' ? clamp(clip.gainDb, GAIN_MIN, GAIN_MAX) : (clip.transform?.opacity ?? 100)

  const commitPoints = (next: OverlayPoint[]) => {
    const sorted = [...next].sort((a, b) => a.time - b.time)
    if (mode === 'gain') {
      const vkfs: VolumeKeyframe[] = sorted.map((p) => ({
        id: p.id,
        timeSec: Number(clamp(p.time, 0, dur).toFixed(3)),
        gainDb: clamp(p.value, GAIN_MIN, GAIN_MAX),
        easing: p.easing
      }))
      const gkfs: GainKeyframe[] = vkfs.map((k) => ({
        id: k.id,
        time: k.timeSec,
        db: k.gainDb
      }))
      onUpdateClip(clip.id, {
        volumeKeyframes: vkfs.length > 0 ? vkfs : undefined,
        gainKeyframes: gkfs.length > 0 ? gkfs : undefined
      })
    } else {
      const opacityKfs: TransformKeyframe[] = sorted.map((p) => ({
        id: p.id,
        param: 'opacity',
        time: Number(clamp(p.time, 0, dur).toFixed(3)),
        value: clamp(p.value, 0, 100),
        easing: p.easing === 'linear' ? 'linear' : 'ease-in-out'
      }))
      const otherKfs = (clip.keyframes ?? []).filter((k) => k.param !== 'opacity')
      const merged = [...otherKfs, ...opacityKfs]
      onUpdateClip(clip.id, {
        keyframes: merged.length > 0 ? merged : undefined
      })
    }
  }

  useEffect(() => {
    if (!selectedPtId) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      e.preventDefault()
      e.stopPropagation()
      commitPoints(points.filter((p) => p.id !== selectedPtId))
      setSelectedPtId(null)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  })

  if (width < 36 || height < 14) return null

  const pathD = buildCurvePath(points, defaultVal, dur, width, height, mode)
  const zeroDbY = valueToY(0, height, 'gain')

  const fadeInSec = mode === 'gain' ? Math.min(dur, getClipFadeInSec(clip)) : 0
  const fadeOutSec = mode === 'gain' ? Math.min(dur, getClipFadeOutSec(clip)) : 0
  const fadeInPx = clamp((fadeInSec / dur) * width, 0, width)
  const fadeOutPx = clamp((fadeOutSec / dur) * width, 0, width)

  const addPointAtClient = (clientX: number, clientY: number) => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return
    const relX = clamp(clientX - rect.left, 0, width)
    const relY = clamp(clientY - rect.top, 0, height)
    const time = Number(((relX / Math.max(1, width)) * dur).toFixed(3))
    const value = yToValue(relY, height, mode)
    const newPt: OverlayPoint = {
      id: `rb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      time,
      value,
      easing: 'linear'
    }
    commitPoints([...points, newPt])
    setSelectedPtId(newPt.id)
  }

  const handleLinePointerDown = (e: React.PointerEvent<SVGPathElement>) => {
    if (e.altKey || e.shiftKey || e.detail >= 2) {
      e.stopPropagation()
      e.preventDefault()
      addPointAtClient(e.clientX, e.clientY)
    }
  }

  const handleDotPointerDown = (e: React.PointerEvent<SVGCircleElement>, ptId: string) => {
    e.stopPropagation()
    e.preventDefault()
    setSelectedPtId(ptId)
    setMenuPt(null)

    if (e.button === 2) {
      const rect = svgRef.current?.getBoundingClientRect()
      if (rect) {
        setMenuPt({
          id: ptId,
          x: clamp(e.clientX - rect.left, 8, Math.max(8, width - 96)),
          y: clamp(e.clientY - rect.top, 4, Math.max(4, height - 24))
        })
      }
      return
    }
    if (e.altKey) {
      commitPoints(points.filter((p) => p.id !== ptId))
      setSelectedPtId(null)
      return
    }

    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return
    onBeginTransaction?.(mode === 'gain' ? 'Ses Keyframe Düzenleme' : 'Opaklık Keyframe Düzenleme')

    const onMove = (ev: PointerEvent) => {
      const relX = clamp(ev.clientX - rect.left, 0, width)
      const relY = clamp(ev.clientY - rect.top, 0, height)
      const nextTime = Number(((relX / Math.max(1, width)) * dur).toFixed(3))
      const nextVal = yToValue(relY, height, mode)
      setDragHud({
        x: relX,
        y: relY,
        text: mode === 'gain' ? `${nextVal > 0 ? '+' : ''}${nextVal.toFixed(1)} dB` : `%${nextVal}`
      })
      commitPoints(
        points.map((p) => (p.id === ptId ? { ...p, time: nextTime, value: nextVal } : p))
      )
    }

    const cleanup = () => {
      setDragHud(null)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', onAbort)
    }

    const onAbort = () => {
      onAbortTransaction?.()
      cleanup()
    }

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        onAbort()
      }
    }

    const onUp = () => {
      onCommitTransaction?.()
      cleanup()
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', onAbort)
  }

  const handleFadePointerDown = (e: React.PointerEvent<SVGPolygonElement>, side: 'in' | 'out') => {
    if (mode !== 'gain' || e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return
    onBeginTransaction?.(side === 'in' ? 'Fade In Süresi' : 'Fade Out Süresi')

    const onMove = (ev: PointerEvent) => {
      const relX = clamp(ev.clientX - rect.left, 0, width)
      if (side === 'in') {
        const nextFade = Number(clamp((relX / Math.max(1, width)) * dur, 0, dur).toFixed(2))
        setDragHud({ x: relX, y: 12, text: `Fade In ${nextFade.toFixed(2)}s` })
        onUpdateClip(clip.id, { fadeIn: nextFade, fadeInSec: nextFade })
      } else {
        const nextFade = Number(clamp(((width - relX) / Math.max(1, width)) * dur, 0, dur).toFixed(2))
        setDragHud({ x: relX, y: 12, text: `Fade Out ${nextFade.toFixed(2)}s` })
        onUpdateClip(clip.id, { fadeOut: nextFade, fadeOutSec: nextFade })
      }
    }

    const cleanup = () => {
      setDragHud(null)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', onAbort)
    }

    const onAbort = () => {
      onAbortTransaction?.()
      cleanup()
    }

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        onAbort()
      }
    }

    const onUp = () => {
      onCommitTransaction?.()
      cleanup()
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', onAbort)
  }

  // Video kliplerinde Speed Ramp eğrisi + Transform/Speed elmas (◆) noktaları
  const speedPts = mode === 'opacity' ? extractClipGraphPoints(clip, 'speed') : []
  const speedPathD =
    mode === 'opacity' && speedPts.length > 0
      ? buildGraphSvgPath(speedPts, clip.speed ?? 100, dur, width, height, 25, 400, 0, 5)
      : ''
  const diamondClusters =
    mode === 'opacity'
      ? collectAllClipDiamondMarkers(clip).filter((c) =>
          c.channels.some((ch) => ch !== 'volume')
        )
      : []

  const handleDiamondPointerDown = (
    e: React.PointerEvent<SVGPolygonElement>,
    clusterTime: number
  ) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return
    const tol = 0.035
    const initKfs = (clip.keyframes ?? []).map((k) => ({ ...k }))
    const initRamp = (clip.speedRamp ?? []).map((p) => ({ ...p }))
    const matchingKfIds = new Set(
      initKfs.filter((k) => Math.abs(k.time - clusterTime) <= tol).map((k) => k.id)
    )
    const matchingRampIds = new Set(
      initRamp.filter((p) => Math.abs(p.time - clusterTime) <= tol).map((p) => p.id)
    )
    if (matchingKfIds.size === 0 && matchingRampIds.size === 0) return

    onBeginTransaction?.('Keyframe Zamanını Taşı')
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', onAbort)
      setDragHud(null)
    }
    const onMove = (ev: PointerEvent) => {
      const relX = clamp(ev.clientX - rect.left, 0, width)
      const nextT = Number(((relX / Math.max(1, width)) * dur).toFixed(3))
      const patch: Partial<TimelineClip> = {}
      if (matchingKfIds.size > 0) {
        patch.keyframes = initKfs
          .map((k) => (matchingKfIds.has(k.id) ? { ...k, time: nextT } : k))
          .sort((a, b) => a.time - b.time)
      }
      if (matchingRampIds.size > 0) {
        patch.speedRamp = initRamp
          .map((p) => (matchingRampIds.has(p.id) ? { ...p, time: nextT } : p))
          .sort((a, b) => a.time - b.time)
      }
      onUpdateClip(clip.id, patch)
      setDragHud({ x: relX, y: Math.max(8, height - 18), text: `◆ ${nextT.toFixed(2)}s` })
    }
    const onAbort = () => {
      onAbortTransaction?.()
      cleanup()
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        onAbort()
      }
    }
    const onUp = () => {
      onCommitTransaction?.()
      cleanup()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', onAbort)
  }

  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-visible">
      <svg
        ref={svgRef}
        width={width}
        height={height}
        className="pointer-events-none absolute inset-0 overflow-visible"
      >
        {/* 0 dB Referans Çizgisi */}
        {mode === 'gain' && (
          <line
            x1={0}
            y1={zeroDbY}
            x2={width}
            y2={zeroDbY}
            stroke="rgba(255,255,255,0.16)"
            strokeWidth={1}
            strokeDasharray="2 4"
          />
        )}

        {/* Fade In / Fade Out yarı saydam gölge alanları */}
        {mode === 'gain' && fadeInPx > 2 && (
          <polygon
            points={`0,0 ${fadeInPx.toFixed(1)},0 0,${height}`}
            fill="rgba(56, 189, 248, 0.18)"
          />
        )}
        {mode === 'gain' && fadeOutPx > 2 && (
          <polygon
            points={`${(width - fadeOutPx).toFixed(1)},0 ${width},0 ${width},${height}`}
            fill="rgba(56, 189, 248, 0.18)"
          />
        )}

        {/* Speed Ramp (Hız Eğrisi) Bindirme Çizgisi */}
        {speedPathD && (
          <path
            data-testid={`clip-speed-curve-${clip.id}`}
            fill="none"
            stroke="#FB7185"
            strokeOpacity={0.92}
            strokeWidth={1.7}
            strokeDasharray="4 2"
            d={speedPathD}
          />
        )}

        {/* Ana Eğri */}
        <path
          fill="none"
          stroke={color}
          strokeOpacity={points.length > 0 ? 0.92 : 0.48}
          strokeWidth={1.6}
          strokeDasharray={points.length > 0 ? undefined : '3 3'}
          d={pathD}
        />

        {/* Etkileşimli Şeffaf Çizgi (Alt+Tık / Çift Tık ile Keyframe Ekleme) */}
        <path
          fill="none"
          stroke="transparent"
          strokeWidth={10}
          d={pathD}
          className="pointer-events-auto cursor-crosshair"
          onPointerDown={handleLinePointerDown}
          onDoubleClick={(e) => {
            e.stopPropagation()
            e.preventDefault()
            addPointAtClient(e.clientX, e.clientY)
          }}
        >
          <title>
            {mode === 'gain'
              ? 'Ses Eğrisi: Alt+Tık veya Çift Tıkla keyframe ekle · Sağ tıkla eğri/sil'
              : 'Opaklık Eğrisi: Alt+Tık veya Çift Tıkla nokta ekle'}
          </title>
        </path>

        {/* Köşe Fade Tutamaçları */}
        {mode === 'gain' && (
          <>
            <polygon
              data-testid="fade-in-handle"
              points={`${Math.max(0, fadeInPx - 5)},0 ${fadeInPx + 6},0 ${fadeInPx},9`}
              fill="#38BDF8"
              fillOpacity={0.85}
              className="pointer-events-auto cursor-ew-resize"
              onPointerDown={(e) => handleFadePointerDown(e, 'in')}
            >
              <title>Fade In tutamacı ({fadeInSec.toFixed(2)}s)</title>
            </polygon>
            <polygon
              data-testid="fade-out-handle"
              points={`${width - fadeOutPx - 6},0 ${Math.min(width, width - fadeOutPx + 5)},0 ${width - fadeOutPx},9`}
              fill="#38BDF8"
              fillOpacity={0.85}
              className="pointer-events-auto cursor-ew-resize"
              onPointerDown={(e) => handleFadePointerDown(e, 'out')}
            >
              <title>Fade Out tutamacı ({fadeOutSec.toFixed(2)}s)</title>
            </polygon>
          </>
        )}

        {/* Sürüklenebilir Elmas Keyframe Noktaları (Transform + Speed Ramp) */}
        {diamondClusters.map((cl, idx) => {
          const cx = clamp((cl.time / dur) * width, 4, Math.max(4, width - 4))
          const cy = Math.max(8, height - 7)
          const primaryCh = cl.channels.find((ch) => ch !== 'volume') ?? 'scale'
          const chMeta = getGraphChannelMeta(primaryCh)
          const r = 4.6
          return (
            <polygon
              key={`dm-${idx}-${cl.time.toFixed(3)}`}
              data-testid={`clip-diamond-kf-${clip.id}-${idx}`}
              points={`${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`}
              fill={chMeta.color}
              stroke="#0D1014"
              strokeWidth={1.2}
              className="pointer-events-auto cursor-ew-resize transition-transform hover:scale-125"
              onPointerDown={(e) => handleDiamondPointerDown(e, cl.time)}
              onDoubleClick={(e) => {
                e.stopPropagation()
                e.preventDefault()
                onOpenGraphEditor?.(clip.id, primaryCh)
              }}
            >
              <title>
                {`◆ ${cl.time.toFixed(2)}s (${cl.channels.map((c) => getGraphChannelMeta(c).shortLabel).join(', ')}) · Sürükle: taşı · Çift tık: Graph Editor`}
              </title>
            </polygon>
          )
        })}

        {/* Keyframe Noktaları */}
        {points.map((pt) => {
          const cx = clamp((pt.time / dur) * width, 0, width)
          const cy = valueToY(pt.value, height, mode)
          const isSel = selectedPtId === pt.id
          return (
            <circle
              key={pt.id}
              cx={cx}
              cy={cy}
              r={isSel ? 5 : 4}
              fill={isSel ? '#C8F135' : color}
              stroke="#0D1014"
              strokeWidth={1.5}
              className="pointer-events-auto cursor-grab active:cursor-grabbing"
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
              }}
              onPointerDown={(e) => handleDotPointerDown(e, pt.id)}
            >
              <title>
                {mode === 'gain'
                  ? `${pt.value > 0 ? '+' : ''}${pt.value.toFixed(1)} dB @ ${pt.time.toFixed(2)}s (${pt.easing})`
                  : `%${pt.value} @ ${pt.time.toFixed(2)}s`}
              </title>
            </circle>
          )
        })}
      </svg>

      {/* Sürükleme sırasında imleç yanında canlı dB / Fade etiketi */}
      {dragHud && (
        <div
          className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded bg-[#101216]/95 px-1.5 py-0.5 font-mono text-[9px] text-[var(--accent)] ring-1 ring-[var(--accent)]/45"
          style={{ left: `${dragHud.x}px`, top: `${Math.max(14, dragHud.y - 6)}px` }}
        >
          {dragHud.text}
        </div>
      )}

      {/* Sağ Tık Keyframe Eğri / Silme Menüsü */}
      {menuPt && (
        <div
          className="pointer-events-auto absolute z-40 flex items-center gap-1 rounded-lg border border-white/15 bg-[#12141A]/95 p-1 font-mono text-[9px] text-white shadow-xl"
          style={{ left: `${menuPt.x}px`, top: `${menuPt.y}px` }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {(['linear', 'easeInOut', 'hold'] as VolumeKeyframeEasing[]).map((ez) => (
            <button
              key={ez}
              type="button"
              onClick={() => {
                commitPoints(points.map((p) => (p.id === menuPt.id ? { ...p, easing: ez } : p)))
                setMenuPt(null)
              }}
              className="rounded px-1.5 py-0.5 hover:bg-white/10"
            >
              {ez === 'linear' ? 'Linear' : ez === 'easeInOut' ? 'Ease' : 'Hold'}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              commitPoints(points.filter((p) => p.id !== menuPt.id))
              setMenuPt(null)
              setSelectedPtId(null)
            }}
            className="rounded px-1.5 py-0.5 text-rose-400 hover:bg-rose-500/15"
          >
            Sil
          </button>
        </div>
      )}
    </div>
  )
}
