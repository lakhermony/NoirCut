import type React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  GRAPH_CHANNELS,
  applyClipGraphPoints,
  buildGraphSvgPath,
  evaluateGraphCurveAt,
  extractClipGraphPoints,
  getClipChannelDefaultValue,
  getGraphChannelMeta,
  type GraphChannelId,
  type GraphEasing,
  type GraphPoint
} from '../../../../shared/graphEditor'
import { isAudioLane, type TimelineClip } from '../../../../shared/timeline'

interface KeyframeGraphEditorProps {
  clip: TimelineClip | null
  time: number
  initialChannel?: GraphChannelId
  onSeek: (t: number) => void
  onUpdateClip: (id: string, patch: Partial<TimelineClip>) => void
  onBeginTransaction?: (label: string) => void
  onCommitTransaction?: () => void
  onAbortTransaction?: () => void
  onClose: () => void
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

export default function KeyframeGraphEditor({
  clip,
  time,
  initialChannel = 'speed',
  onSeek,
  onUpdateClip,
  onBeginTransaction,
  onCommitTransaction,
  onAbortTransaction,
  onClose
}: KeyframeGraphEditorProps): React.ReactElement {
  const isAudioOnly = clip ? isAudioLane(clip.lane) : false
  const availableChannels = useMemo(
    () => (isAudioOnly ? GRAPH_CHANNELS.filter((c) => c.id === 'volume') : GRAPH_CHANNELS),
    [isAudioOnly]
  )

  const [channel, setChannel] = useState<GraphChannelId>(initialChannel)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dragHud, setDragHud] = useState<{ x: number; y: number; text: string } | null>(null)
  const [graphW, setGraphW] = useState(640)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)

  useEffect(() => {
    setChannel(initialChannel)
    setSelectedId(null)
  }, [initialChannel, clip?.id])

  useEffect(() => {
    if (isAudioOnly && channel !== 'volume') {
      setChannel('volume')
    }
  }, [isAudioOnly, channel])

  useEffect(() => {
    const el = wrapRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width
      if (w && w > 120) setGraphW(Math.round(w))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const graphH = 112
  const padX = 16
  const padY = 12
  const usableW = Math.max(20, graphW - padX * 2)
  const usableH = Math.max(20, graphH - padY * 2)

  const meta = getGraphChannelMeta(channel)
  const dur = Math.max(0.05, clip?.duration ?? 1)
  const defaultVal = clip ? getClipChannelDefaultValue(clip, channel) : meta.defaultValue
  const points = useMemo(
    () => (clip ? extractClipGraphPoints(clip, channel) : []),
    [clip, channel]
  )
  const selectedPt = points.find((p) => p.id === selectedId) ?? null

  const span = Math.max(1e-6, meta.max - meta.min)
  const toX = (t: number) => padX + clamp(t / dur, 0, 1) * usableW
  const toY = (v: number) => padY + (1 - clamp((v - meta.min) / span, 0, 1)) * usableH
  const fromX = (x: number) => Number((clamp((x - padX) / usableW, 0, 1) * dur).toFixed(3))
  const fromY = (y: number) => {
    const norm = clamp(1 - (y - padY) / usableH, 0, 1)
    const raw = meta.min + norm * span
    return channel === 'volume' ? Number(raw.toFixed(1)) : Math.round(raw / meta.step) * meta.step
  }

  const commitPoints = (next: GraphPoint[]) => {
    if (!clip) return
    const patch = applyClipGraphPoints(clip, channel, next)
    onUpdateClip(clip.id, patch)
  }

  useEffect(() => {
    if (!selectedId || !clip) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      e.preventDefault()
      e.stopPropagation()
      commitPoints(points.filter((p) => p.id !== selectedId))
      setSelectedId(null)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  })

  const pathD = buildGraphSvgPath(
    points,
    defaultVal,
    dur,
    graphW,
    graphH,
    meta.min,
    meta.max,
    padX,
    padY
  )
  const fillPathD = `${pathD} L ${(padX + usableW).toFixed(1)} ${(graphH - padY).toFixed(1)} L ${padX.toFixed(1)} ${(graphH - padY).toFixed(1)} Z`

  const localPlayhead = clip ? time - clip.start : -1
  const playheadInClip = clip && localPlayhead >= 0 && localPlayhead <= dur
  const playheadX = playheadInClip ? toX(localPlayhead) : null
  const refY = toY(meta.referenceValue)

  const handleAddAtPlayhead = () => {
    if (!clip) return
    const t = clamp(localPlayhead >= 0 && localPlayhead <= dur ? localPlayhead : dur * 0.5, 0, dur)
    const val = evaluateGraphCurveAt(points, t, defaultVal)
    const id = `gkf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const nextPt: GraphPoint = {
      id,
      time: Number(t.toFixed(3)),
      value: channel === 'volume' ? Number(val.toFixed(1)) : Math.round(val),
      easing: 'easeInOut'
    }
    onBeginTransaction?.(`Graph Keyframe Ekle (${meta.shortLabel})`)
    commitPoints([...points, nextPt])
    onCommitTransaction?.()
    setSelectedId(id)
  }

  const handleAddAtClient = (clientX: number, clientY: number) => {
    if (!clip || !svgRef.current) return
    const rect = svgRef.current.getBoundingClientRect()
    const t = fromX(clientX - rect.left)
    const val = fromY(clientY - rect.top)
    const id = `gkf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    onBeginTransaction?.(`Graph Keyframe Ekle (${meta.shortLabel})`)
    commitPoints([...points, { id, time: t, value: val, easing: 'easeInOut' }])
    onCommitTransaction?.()
    setSelectedId(id)
  }

  const handleNodePointerDown = (e: React.PointerEvent<SVGPolygonElement>, ptId: string) => {
    if (e.button !== 0 || !clip || !svgRef.current) return
    e.stopPropagation()
    e.preventDefault()
    setSelectedId(ptId)
    const rect = svgRef.current.getBoundingClientRect()
    const initPts = points.map((p) => ({ ...p }))
    const target = initPts.find((p) => p.id === ptId)
    if (!target) return

    onBeginTransaction?.(`Graph Eğrisi Düzenle (${meta.shortLabel})`)
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', onAbort)
      setDragHud(null)
    }
    const onMove = (ev: PointerEvent) => {
      const rx = ev.clientX - rect.left
      const ry = ev.clientY - rect.top
      const nextT = ev.shiftKey ? target.time : fromX(rx)
      const nextV = ev.altKey ? target.value : fromY(ry)
      const updated = initPts.map((p) =>
        p.id === ptId ? { ...p, time: nextT, value: nextV } : p
      )
      commitPoints(updated)
      setDragHud({
        x: clamp(rx, 24, graphW - 88),
        y: clamp(ry - 22, 4, graphH - 22),
        text: `${nextT.toFixed(2)}s · ${nextV}${meta.unit}`
      })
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

  const setPointEasing = (easing: GraphEasing) => {
    if (!selectedPt || !clip) return
    onBeginTransaction?.(`Eğri Tipi (${easing})`)
    commitPoints(points.map((p) => (p.id === selectedPt.id ? { ...p, easing } : p)))
    onCommitTransaction?.()
  }

  const applySpeedPreset = (curve: number[] | null) => {
    if (!clip) return
    onBeginTransaction?.('Hız Eğrisi Şablonu')
    if (!curve) {
      commitPoints([])
    } else {
      const pts: GraphPoint[] = curve.map((spd, i) => ({
        id: `sr-${Date.now()}-${i}`,
        time: Number(((i / Math.max(1, curve.length - 1)) * dur).toFixed(3)),
        value: spd,
        easing: 'easeInOut'
      }))
      commitPoints(pts)
    }
    onCommitTransaction?.()
    setSelectedId(null)
  }

  return (
    <div
      data-testid="keyframe-graph-editor"
      className="flex flex-col border-b border-white/10 bg-[#0e1015] px-3 py-2 text-[11px] select-none"
    >
      {/* Üst Başlık ve Kanal Sekmeleri */}
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--accent)]">
            <span>∿</span>
            <span>Graph Editor</span>
          </span>
          <span className="text-[10px] text-white/35">·</span>
          <span className="max-w-[140px] truncate text-[10.5px] font-medium text-white/80">
            {clip ? clip.name : 'Klip seçilmedi'}
          </span>

          <div className="ml-2 flex flex-wrap items-center gap-1">
            {availableChannels.map((ch) => {
              const cnt = clip ? extractClipGraphPoints(clip, ch.id).length : 0
              const active = channel === ch.id
              return (
                <button
                  key={ch.id}
                  type="button"
                  data-testid={`graph-ch-${ch.id}`}
                  disabled={!clip}
                  onClick={() => {
                    setChannel(ch.id)
                    setSelectedId(null)
                  }}
                  className={`flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium transition disabled:opacity-35 ${
                    active
                      ? 'border-white/25 bg-white/10 text-white'
                      : 'border-white/8 bg-white/[0.02] text-white/55 hover:border-white/20 hover:text-white/85'
                  }`}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: ch.color }}
                  />
                  <span>{ch.shortLabel}</span>
                  {cnt > 0 && (
                    <span className="rounded bg-white/10 px-1 font-mono text-[8.5px] text-white/85">
                      {cnt}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>

        {/* Sağ Aksiyonlar: Easing + Preset + Ekle / Temizle / Kapat */}
        <div className="flex flex-wrap items-center gap-1.5">
          {clip && channel === 'speed' && (
            <div className="flex items-center gap-1 border-r border-white/10 pr-2">
              {(
                [
                  ['Sabit', null],
                  ['Slow-Mo', [130, 35, 35, 150]],
                  ['Pulse', [100, 240, 100]],
                  ['Hızlan', [60, 240]]
                ] as Array<[string, number[] | null]>
              ).map(([lbl, crv]) => (
                <button
                  key={lbl}
                  type="button"
                  onClick={() => applySpeedPreset(crv)}
                  className="rounded border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[9.5px] text-white/70 transition hover:border-[#FB7185]/60 hover:text-white"
                >
                  {lbl}
                </button>
              ))}
            </div>
          )}

          {selectedPt && (
            <div className="flex items-center gap-1 border-r border-white/10 pr-2">
              <span className="font-mono text-[9.5px] text-white/55">
                {selectedPt.time.toFixed(2)}s · {selectedPt.value}
                {meta.unit}
              </span>
              {(
                [
                  ['easeInOut', 'Bezier'],
                  ['linear', 'Linear'],
                  ...(meta.supportsHold ? [['hold', 'Hold']] : [])
                ] as Array<[GraphEasing, string]>
              ).map(([eId, eLbl]) => (
                <button
                  key={eId}
                  type="button"
                  data-testid={`graph-easing-${eId}`}
                  onClick={() => setPointEasing(eId)}
                  className={`rounded border px-1.5 py-0.5 text-[9.5px] font-medium transition ${
                    selectedPt.easing === eId
                      ? 'border-[var(--accent)]/60 bg-[var(--accent)]/15 text-[var(--accent)]'
                      : 'border-white/10 bg-white/[0.03] text-white/60 hover:text-white'
                  }`}
                >
                  {eLbl}
                </button>
              ))}
              <button
                type="button"
                data-testid="graph-delete-pt-btn"
                onClick={() => {
                  onBeginTransaction?.('Graph Keyframe Sil')
                  commitPoints(points.filter((p) => p.id !== selectedPt.id))
                  onCommitTransaction?.()
                  setSelectedId(null)
                }}
                className="rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[9.5px] text-rose-300 hover:bg-rose-500/20"
              >
                Sil
              </button>
            </div>
          )}

          <button
            type="button"
            data-testid="graph-add-kf-btn"
            disabled={!clip}
            onClick={handleAddAtPlayhead}
            className="rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/12 px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/22 disabled:opacity-35"
          >
            + ◆ Ekle
          </button>
          {points.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onBeginTransaction?.(`Graph Temizle (${meta.shortLabel})`)
                commitPoints([])
                onCommitTransaction?.()
                setSelectedId(null)
              }}
              className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[10px] text-white/60 hover:text-white"
            >
              Temizle
            </button>
          )}
          <button
            type="button"
            data-testid="graph-close-btn"
            onClick={onClose}
            title="Graph Editor'ı Kapat"
            className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-white/60 hover:bg-white/10 hover:text-white"
          >
            ✕
          </button>
        </div>
      </div>

      {/* Etkileşimli Eğri Tuvali */}
      {!clip ? (
        <div className="flex h-[112px] items-center justify-center rounded-lg border border-dashed border-white/10 bg-black/25 text-[11px] text-white/45">
          Eğri düzenlemek için timeline üzerinden bir klip seçin.
        </div>
      ) : (
        <div
          ref={wrapRef}
          className="relative h-[112px] w-full overflow-hidden rounded-lg border border-white/10 bg-[#090b0f]"
        >
          <svg
            ref={svgRef}
            width={graphW}
            height={graphH}
            className="block h-full w-full cursor-crosshair"
            onDoubleClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              handleAddAtClient(e.clientX, e.clientY)
            }}
            onClick={(e) => {
              if (!svgRef.current) return
              const rect = svgRef.current.getBoundingClientRect()
              const localT = fromX(e.clientX - rect.left)
              onSeek(clip.start + localT)
            }}
          >
            <defs>
              <linearGradient id={`graph-grad-${channel}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={meta.color} stopOpacity="0.28" />
                <stop offset="100%" stopColor={meta.color} stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* Yatay ızgara çizgileri */}
            {[0, 0.25, 0.5, 0.75, 1].map((f) => {
              const y = padY + f * usableH
              return (
                <line
                  key={`gy-${f}`}
                  x1={padX}
                  y1={y}
                  x2={graphW - padX}
                  y2={y}
                  stroke="rgba(255,255,255,0.06)"
                  strokeWidth={1}
                />
              )
            })}

            {/* Referans çizgisi (100% veya 0) */}
            <line
              x1={padX}
              y1={refY}
              x2={graphW - padX}
              y2={refY}
              stroke="rgba(255,255,255,0.18)"
              strokeWidth={1}
              strokeDasharray="3 4"
            />

            {/* Y Ekseni etiketleri */}
            <text x={4} y={padY + 4} fill="rgba(255,255,255,0.38)" fontSize={8.5} fontFamily="monospace">
              {meta.max}
              {meta.unit}
            </text>
            <text x={4} y={refY - 2} fill="rgba(255,255,255,0.45)" fontSize={8.5} fontFamily="monospace">
              {meta.referenceValue}
              {meta.unit}
            </text>
            <text
              x={4}
              y={graphH - padY + 2}
              fill="rgba(255,255,255,0.38)"
              fontSize={8.5}
              fontFamily="monospace"
            >
              {meta.min}
              {meta.unit}
            </text>

            {/* Eğri altı yumuşak dolgu */}
            <path d={fillPathD} fill={`url(#graph-grad-${channel})`} />

            {/* Ana Bezier / Ease Eğrisi */}
            <path
              data-testid="graph-curve-path"
              d={pathD}
              fill="none"
              stroke={meta.color}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Canlı Playhead Çizgisi */}
            {playheadX !== null && (
              <line
                x1={playheadX}
                y1={0}
                x2={playheadX}
                y2={graphH}
                stroke="#C8F135"
                strokeWidth={1.2}
                strokeOpacity={0.85}
              />
            )}

            {/* Sürüklenebilir Elmas (◆) Keyframe Düğümleri */}
            {points.map((pt) => {
              const cx = toX(pt.time)
              const cy = toY(pt.value)
              const isSel = selectedId === pt.id
              const r = isSel ? 6.5 : 5.2
              return (
                <polygon
                  key={pt.id}
                  data-testid={`graph-node-${pt.id}`}
                  points={`${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`}
                  fill={isSel ? '#C8F135' : meta.color}
                  stroke="#090B0F"
                  strokeWidth={1.6}
                  className="cursor-grab active:cursor-grabbing"
                  onPointerDown={(e) => handleNodePointerDown(e, pt.id)}
                  onClick={(e) => {
                    e.stopPropagation()
                    setSelectedId(pt.id)
                  }}
                >
                  <title>
                    {`◆ ${pt.time.toFixed(2)}s · ${pt.value}${meta.unit} (${pt.easing}) · Shift: dikey kilitle · Alt: yatay kilitle`}
                  </title>
                </polygon>
              )
            })}
          </svg>

          {/* Alt Bilgi Şeridi */}
          <div className="pointer-events-none absolute bottom-1 right-2 font-mono text-[8.5px] text-white/35">
            Çift tık: ◆ ekle · Sürükle: taşı (Shift/Alt eksen kilidi) · Del: sil · 0.00s –{' '}
            {dur.toFixed(2)}s
          </div>

          {dragHud && (
            <div
              className="pointer-events-none absolute rounded bg-black/85 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-[var(--accent)] shadow"
              style={{ left: dragHud.x, top: dragHud.y }}
            >
              {dragHud.text}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
