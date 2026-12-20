import { useEffect, useState } from 'react'
import {
  TRANSITION_CATALOG,
  evaluateEffectParamAt,
  findEffectKeyframeAt,
  getEffectCatalogEntry,
  sortEffectsByOrder,
  type EffectClip,
  type EffectEasing,
  type EffectInstance
} from '../../../../shared/effects'
import type { KeyframeEasing, TimelineClip } from '../../../../shared/timeline'

function FxToggleSwitch({
  enabled,
  testId,
  title,
  onClick
}: {
  enabled: boolean
  testId?: string
  title?: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      title={title}
      className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors duration-150 ${
        enabled ? 'bg-[var(--accent)]' : 'bg-white/15'
      }`}
    >
      <span
        className={`inline-block h-3 w-3 transform rounded-full bg-[#0E1014] shadow transition-transform duration-150 ${
          enabled ? 'translate-x-3.5' : 'translate-x-0.5'
        }`}
      />
    </button>
  )
}

export default function EffectStackPanel({
  width = 304,
  clip,
  focusedEffectId = null,
  selectedEffectClip,
  selectedTransitionClip,
  time,
  onToggleEffect,
  onRemoveEffect,
  onReorderEffects,
  onUpdateParam,
  onToggleKeyframe,
  onSetKeyframeEasing,
  onToggleEffectClipBypass,
  onRemoveEffectClip,
  onUpdateEffectClipParam,
  onToggleEffectClipKeyframe,
  onSetEffectClipKeyframeEasing,
  onClearEffectClipSelection,
  onUpdateTransition,
  onRemoveTransition,
  onClearTransitionSelection
}: {
  width?: number
  clip: TimelineClip | null
  focusedEffectId?: string | null
  selectedEffectClip?: EffectClip | null
  selectedTransitionClip?: TimelineClip | null
  time: number
  onToggleEffect: (effectId: string) => void
  onRemoveEffect: (effectId: string) => void
  onReorderEffects: (fromIndex: number, toIndex: number) => void
  onUpdateParam: (effectId: string, param: string, value: number) => void
  onToggleKeyframe: (effectId: string, param: string, currentValue: number) => void
  onSetKeyframeEasing: (effectId: string, param: string, easing: EffectEasing) => void
  onToggleEffectClipBypass?: (effectClipId: string) => void
  onRemoveEffectClip?: (effectClipId: string) => void
  onUpdateEffectClipParam?: (effectClipId: string, param: string, value: number) => void
  onToggleEffectClipKeyframe?: (effectClipId: string, param: string, currentValue: number) => void
  onSetEffectClipKeyframeEasing?: (effectClipId: string, param: string, easing: EffectEasing) => void
  onClearEffectClipSelection?: () => void
  onUpdateTransition?: (
    clipId: string,
    patch: { transitionDuration?: number; transitionEasing?: KeyframeEasing }
  ) => void
  onRemoveTransition?: (clipId: string) => void
  onClearTransitionSelection?: () => void
}) {
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [dropIndex, setDropIndex] = useState<number | null>(null)
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({})

  const ordered = sortEffectsByOrder(clip?.effects)
  const localTime = clip ? Math.max(0, Math.min(clip.duration, time - clip.start)) : 0

  useEffect(() => {
    if (!focusedEffectId) return
    setCollapsedIds((prev) => ({ ...prev, [focusedEffectId]: false }))
    const el = document.querySelector(`[data-stack-effect-id="${focusedEffectId}"]`)
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [focusedEffectId])

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const focusEffectsSearch = () => {
    const input = document.querySelector<HTMLInputElement>('[data-testid="effects-search-input"]')
    if (input) {
      input.focus()
      input.select()
    }
  }

  const handleClearStack = () => {
    for (const ef of ordered) {
      onRemoveEffect(ef.id)
    }
  }

  // Seçili bir Timeline EffectClip bloğu varsa Sağ Panel FX Blok Denetçisine dönüşür
  if (selectedEffectClip) {
    const meta = getEffectCatalogEntry(selectedEffectClip.effectType)
    const fxLocalTime = Math.max(
      0,
      Math.min(selectedEffectClip.duration, time - selectedEffectClip.startTime)
    )
    const asInst: EffectInstance = {
      id: selectedEffectClip.id,
      effectType: selectedEffectClip.effectType,
      name: selectedEffectClip.name,
      enabled: selectedEffectClip.enabled,
      order: 0,
      params: selectedEffectClip.params,
      keyframes: selectedEffectClip.keyframes
    }
    return (
      <aside
        data-testid="effect-clip-inspector-panel"
        style={{ width }}
        className="flex h-full shrink-0 flex-col overflow-hidden rounded-[16px] border border-white/[0.07] bg-[#121316]/95"
      >
        <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
          <div className="min-w-0">
            <div className="text-[11px] font-bold tracking-[0.12em] text-[var(--accent)]">
              FX BLOK DENETÇİSİ
            </div>
            <div className="mt-0.5 truncate font-mono text-[10px] text-[#8E95A2]">
              {selectedEffectClip.trackId} · {selectedEffectClip.startTime.toFixed(2)}s (
              {selectedEffectClip.duration.toFixed(2)}s)
            </div>
          </div>
          {onClearEffectClipSelection && (
            <button
              type="button"
              onClick={onClearEffectClipSelection}
              className="rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-0.5 text-[9.5px] font-medium text-[#C5CBD6] transition hover:bg-white/[0.1] hover:text-white"
            >
              Klip Stack
            </button>
          )}
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <div
            className={`rounded-[12px] border bg-[#171A21] p-3 transition ${
              selectedEffectClip.enabled
                ? 'border-white/[0.08]'
                : 'border-white/[0.05] opacity-65'
            }`}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="rounded bg-[var(--accent)]/15 px-1.5 py-0.5 font-mono text-[8px] font-bold text-[var(--accent)]">
                  {meta.badge}
                </span>
                <span className="truncate text-[11.5px] font-semibold text-[#F1F2EE]">
                  {selectedEffectClip.name}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <FxToggleSwitch
                  enabled={selectedEffectClip.enabled}
                  testId={`fxclip-bypass-${selectedEffectClip.id}`}
                  title={selectedEffectClip.enabled ? 'Efekti Kapat' : 'Efekti Aç'}
                  onClick={() => onToggleEffectClipBypass?.(selectedEffectClip.id)}
                />
                <button
                  type="button"
                  data-testid={`fxclip-remove-${selectedEffectClip.id}`}
                  onClick={() => onRemoveEffectClip?.(selectedEffectClip.id)}
                  title="FX Bloğunu Sil"
                  className="flex h-5 w-5 items-center justify-center rounded-full text-[10px] text-white/40 transition hover:bg-rose-500/20 hover:text-rose-400"
                >
                  ✕
                </button>
              </div>
            </div>

            <div className="space-y-2.5">
              {meta.params.map((p) => {
                const liveVal = evaluateEffectParamAt(
                  asInst,
                  p.key,
                  fxLocalTime,
                  selectedEffectClip.easing ?? 'ease-in-out'
                )
                const activeKf = findEffectKeyframeAt(asInst, p.key, fxLocalTime)
                const hasKfs = asInst.keyframes?.some((k) => k.param === p.key) ?? false
                const currentEasing: EffectEasing =
                  activeKf?.easing ?? selectedEffectClip.easing ?? 'ease-in-out'
                const pct =
                  p.max > p.min
                    ? Math.max(0, Math.min(100, ((liveVal - p.min) / (p.max - p.min)) * 100))
                    : 0

                if (p.presets && p.presets.length > 0) {
                  return (
                    <div key={p.key} className="space-y-1.5">
                      <span className="text-[10px] text-[#9BA1AE]">{p.label}</span>
                      <div className="flex flex-wrap gap-1">
                        {p.presets.map((pr) => (
                          <button
                            key={pr.label}
                            type="button"
                            disabled={!selectedEffectClip.enabled}
                            onClick={() =>
                              onUpdateEffectClipParam?.(selectedEffectClip.id, p.key, pr.value)
                            }
                            className={`rounded-full border px-2.5 py-0.5 text-[9.5px] font-semibold transition disabled:opacity-40 ${
                              Math.round(liveVal) === pr.value
                                ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
                                : 'border-white/[0.09] bg-black/30 text-white/65 hover:text-white'
                            }`}
                          >
                            {pr.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                }

                return (
                  <div key={p.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="text-[#9BA1AE]">{p.label}</span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] font-semibold text-[#F1F2EE]">
                          {Math.round(liveVal)}
                          {p.unit ?? ''}
                        </span>
                        {activeKf && (
                          <button
                            type="button"
                            onClick={() =>
                              onSetEffectClipKeyframeEasing?.(
                                selectedEffectClip.id,
                                p.key,
                                currentEasing === 'linear' ? 'ease-in-out' : 'linear'
                              )
                            }
                            className="rounded border border-white/15 bg-black/40 px-1.5 py-0.2 font-mono text-[8px] text-white/75 hover:border-[var(--accent)]"
                          >
                            {currentEasing === 'linear' ? 'LIN' : 'EASE'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            onToggleEffectClipKeyframe?.(
                              selectedEffectClip.id,
                              p.key,
                              liveVal
                            )
                          }
                          className={`text-[11px] leading-none transition ${
                            activeKf
                              ? 'text-[var(--accent)] drop-shadow-[0_0_6px_var(--accent-glow)]'
                              : hasKfs
                                ? 'text-amber-300/80 hover:text-[var(--accent)]'
                                : 'text-white/30 hover:text-white/80'
                          }`}
                        >
                          ◆
                        </button>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={p.min}
                      max={p.max}
                      step={p.step}
                      value={liveVal}
                      disabled={!selectedEffectClip.enabled}
                      onChange={(e) =>
                        onUpdateEffectClipParam?.(
                          selectedEffectClip.id,
                          p.key,
                          Number(e.target.value)
                        )
                      }
                      className="h-1.5 w-full cursor-pointer appearance-none rounded-full outline-none disabled:opacity-40"
                      style={{
                        background: `linear-gradient(90deg, var(--accent) 0%, var(--accent) ${pct}%, rgba(255,255,255,0.12) ${pct}%, rgba(255,255,255,0.12) 100%)`
                      }}
                    />
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </aside>
    )
  }

  // Seçili bir geçiş (transition) varsa sağ panel Geçiş Süre / Eğri Denetçisine dönüşür
  if (
    selectedTransitionClip &&
    selectedTransitionClip.transitionType &&
    selectedTransitionClip.transitionType !== 'none'
  ) {
    const trMeta = TRANSITION_CATALOG.find((t) => t.type === selectedTransitionClip.transitionType)
    const dur = selectedTransitionClip.transitionDuration ?? 0.5
    const easing: KeyframeEasing = selectedTransitionClip.transitionEasing ?? 'ease-in-out'
    const durPct = Math.max(0, Math.min(100, ((dur - 0.1) / 2.4) * 100))
    return (
      <aside
        data-testid="transition-inspector-panel"
        style={{ width }}
        className="flex h-full shrink-0 flex-col overflow-hidden rounded-[16px] border border-white/[0.07] bg-[#121316]/95"
      >
        <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
          <div className="min-w-0">
            <div className="text-[11px] font-bold tracking-[0.12em] text-[var(--accent)]">
              GEÇİŞ DENETÇİSİ
            </div>
            <div className="mt-0.5 truncate text-[10px] text-[#8E95A2]">
              {selectedTransitionClip.name}
            </div>
          </div>
          {onClearTransitionSelection && (
            <button
              type="button"
              onClick={onClearTransitionSelection}
              className="rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-0.5 text-[9.5px] font-medium text-[#C5CBD6] transition hover:bg-white/[0.1] hover:text-white"
            >
              Klip Stack
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <div className="rounded-[12px] border border-white/[0.08] bg-[#171A21] p-3">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="rounded bg-[var(--accent)]/15 px-1.5 py-0.5 font-mono text-[8.5px] font-bold text-[var(--accent)]">
                  {trMeta?.badge ?? 'TR'}
                </span>
                <span className="text-[11.5px] font-semibold text-[#F1F2EE]">
                  {trMeta?.name ?? selectedTransitionClip.transitionType}
                </span>
              </div>
              {onRemoveTransition && (
                <button
                  type="button"
                  onClick={() => onRemoveTransition(selectedTransitionClip.id)}
                  title="Geçişi Kaldır"
                  className="flex h-5 w-5 items-center justify-center rounded-full text-[10px] text-white/40 transition hover:bg-rose-500/20 hover:text-rose-400"
                >
                  ✕
                </button>
              )}
            </div>
            <div className="space-y-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-[#9BA1AE]">Geçiş Süresi</span>
                  <span className="font-mono font-semibold text-[#F1F2EE]">{dur.toFixed(2)}s</span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={2.5}
                  step={0.05}
                  value={dur}
                  onChange={(e) =>
                    onUpdateTransition?.(selectedTransitionClip.id, {
                      transitionDuration: Number(e.target.value)
                    })
                  }
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-full outline-none"
                  style={{
                    background: `linear-gradient(90deg, var(--accent) 0%, var(--accent) ${durPct}%, rgba(255,255,255,0.12) ${durPct}%, rgba(255,255,255,0.12) 100%)`
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <span className="text-[10px] text-[#9BA1AE]">Geçiş Eğrisi</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['ease-in-out', 'linear'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() =>
                        onUpdateTransition?.(selectedTransitionClip.id, {
                          transitionEasing: mode
                        })
                      }
                      className={`rounded-full border py-1 font-mono text-[9.5px] font-semibold transition ${
                        easing === mode
                          ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
                          : 'border-white/[0.09] bg-black/30 text-white/65 hover:text-white'
                      }`}
                    >
                      {mode === 'ease-in-out' ? 'Ease-In-Out' : 'Linear'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </aside>
    )
  }

  const activeCount = ordered.filter((e) => e.enabled).length

  return (
    <aside
      data-testid="effect-stack-panel"
      style={{ width }}
      className="flex h-full shrink-0 flex-col overflow-hidden rounded-[16px] border border-white/[0.07] bg-[#121316]/95"
    >
      {/* Üst Başlık */}
      <div className="border-b border-white/[0.07] px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold tracking-[0.14em] text-[#C5CBD6]">
            EFFECT STACK
          </span>
          {clip && (
            <span className="rounded-full bg-[var(--accent)]/15 px-2 py-0.5 font-mono text-[9.5px] font-bold text-[var(--accent)]">
              {activeCount}/{ordered.length} FX
            </span>
          )}
        </div>
        <div className="mt-1.5 flex items-center gap-1.5 text-[10.5px]">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              clip ? 'bg-[var(--accent)]' : 'bg-white/25'
            }`}
          />
          <span className="truncate font-medium text-[#E4E7EE]">
            {clip ? `Klip: ${clip.name}` : 'Klip seçili değil'}
          </span>
        </div>
      </div>

      {/* Akordeon Efekt Yığını */}
      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
        {!clip ? (
          <div className="flex h-full min-h-[180px] flex-col items-center justify-center rounded-xl border border-dashed border-white/10 bg-[#161920]/60 p-6 text-center">
            <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.05] font-mono text-xs text-[var(--accent)]">
              fx
            </div>
            <p className="text-[11px] leading-relaxed text-[#8E95A2]">
              Efekt yığınını düzenlemek için timeline üzerinden bir video klibi seçin.
            </p>
          </div>
        ) : ordered.length === 0 ? (
          <div className="flex h-full min-h-[180px] flex-col items-center justify-center rounded-xl border border-dashed border-white/10 bg-[#161920]/60 p-6 text-center">
            <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.05] font-mono text-xs text-[#8E95A2]">
              +
            </div>
            <p className="text-[11px] leading-relaxed text-[#8E95A2]">
              Bu klipte henüz efekt yok. Soldaki Effects Lab panelinden sürükleyip bırakın veya çift tıklayın.
            </p>
          </div>
        ) : (
          ordered.map((ef: EffectInstance, idx: number) => {
            const meta = getEffectCatalogEntry(ef.effectType)
            const isFocused = focusedEffectId === ef.id
            const isCollapsed = Boolean(collapsedIds[ef.id])
            return (
              <div
                key={ef.id}
                data-testid={`stack-effect-${ef.effectType}`}
                data-stack-effect-id={ef.id}
                draggable
                onDragStart={() => setDragIndex(idx)}
                onDragOver={(e) => {
                  e.preventDefault()
                  if (dropIndex !== idx) setDropIndex(idx)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  if (dragIndex !== null && dragIndex !== idx) {
                    onReorderEffects(dragIndex, idx)
                  }
                  setDragIndex(null)
                  setDropIndex(null)
                }}
                onDragEnd={() => {
                  setDragIndex(null)
                  setDropIndex(null)
                }}
                className={`overflow-hidden rounded-[12px] border bg-[#171A21] transition ${
                  dropIndex === idx && dragIndex !== idx
                    ? 'border-[var(--accent)] shadow-[0_0_12px_var(--accent-glow)]'
                    : isFocused
                      ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/50 shadow-[0_0_14px_var(--accent-glow)]'
                      : ef.enabled
                        ? 'border-white/[0.08]'
                        : 'border-white/[0.05] opacity-60'
                }`}
              >
                {/* Akordeon Kart Başlığı */}
                <div
                  onClick={() => toggleCollapse(ef.id)}
                  className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2.5 select-none hover:bg-white/[0.02]"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      title="Sürükle ve sırala"
                      className="cursor-grab text-[11px] text-white/30 hover:text-white/75"
                    >
                      ⋮⋮
                    </span>
                    <span className="truncate text-[11.5px] font-semibold text-[#F1F2EE]">
                      {ef.name}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <FxToggleSwitch
                      enabled={ef.enabled}
                      testId={`fx-bypass-${ef.id}`}
                      title={ef.enabled ? 'Efekti Geçici Kapat (Bypass)' : 'Efekti Aç'}
                      onClick={() => onToggleEffect(ef.id)}
                    />
                    <button
                      type="button"
                      data-testid={`fx-remove-${ef.id}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        onRemoveEffect(ef.id)
                      }}
                      title="Efekti Kaldır"
                      className="flex h-5 w-5 items-center justify-center rounded-full text-[10px] text-white/35 transition hover:bg-rose-500/20 hover:text-rose-400"
                    >
                      ✕
                    </button>
                    <span className="text-[10px] text-white/40">
                      {isCollapsed ? '▸' : '▾'}
                    </span>
                  </div>
                </div>

                {/* Akordeon Parametre Gövdesi */}
                {!isCollapsed && (
                  <div className="space-y-2.5 border-t border-white/[0.06] px-3 pb-3 pt-2.5">
                    {meta.params.map((p) => {
                      const liveVal = evaluateEffectParamAt(ef, p.key, localTime)
                      const activeKf = findEffectKeyframeAt(ef, p.key, localTime)
                      const hasKfs = ef.keyframes?.some((k) => k.param === p.key) ?? false
                      const currentEasing: EffectEasing = activeKf?.easing ?? 'ease-in-out'
                      const pct =
                        p.max > p.min
                          ? Math.max(0, Math.min(100, ((liveVal - p.min) / (p.max - p.min)) * 100))
                          : 0

                      if (p.presets && p.presets.length > 0) {
                        return (
                          <div key={p.key} className="space-y-1.5">
                            <span className="text-[10px] text-[#9BA1AE]">{p.label}</span>
                            <div className="flex flex-wrap gap-1">
                              {p.presets.map((pr) => (
                                <button
                                  key={pr.label}
                                  type="button"
                                  disabled={!ef.enabled}
                                  onClick={() => onUpdateParam(ef.id, p.key, pr.value)}
                                  className={`rounded-full border px-2.5 py-0.5 text-[9.5px] font-semibold transition disabled:opacity-40 ${
                                    Math.round(liveVal) === pr.value
                                      ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
                                      : 'border-white/[0.09] bg-black/30 text-white/65 hover:text-white'
                                  }`}
                                >
                                  {pr.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        )
                      }

                      return (
                        <div key={p.key} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[10px]">
                            <span className="text-[#9BA1AE]">{p.label}</span>
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-[10px] font-semibold text-[#F1F2EE]">
                                {Math.round(liveVal)}
                                {p.unit ?? ''}
                              </span>
                              {activeKf && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onSetKeyframeEasing(
                                      ef.id,
                                      p.key,
                                      currentEasing === 'linear' ? 'ease-in-out' : 'linear'
                                    )
                                  }
                                  title="Keyframe Geçiş Eğrisi (Linear / Ease-In-Out)"
                                  className="rounded border border-white/15 bg-black/40 px-1.5 py-0.2 font-mono text-[8px] text-white/75 hover:border-[var(--accent)]"
                                >
                                  {currentEasing === 'linear' ? 'LIN' : 'EASE'}
                                </button>
                              )}
                              <button
                                type="button"
                                data-testid={`fx-kf-${ef.id}-${p.key}`}
                                onClick={() => onToggleKeyframe(ef.id, p.key, liveVal)}
                                title={
                                  activeKf
                                    ? 'Bu karedeki keyframe’i kaldır'
                                    : hasKfs
                                      ? 'Mevcut konuma keyframe ekle'
                                      : 'Keyframe animasyonu başlat'
                                }
                                className={`text-[11px] leading-none transition ${
                                  activeKf
                                    ? 'text-[var(--accent)] drop-shadow-[0_0_6px_var(--accent-glow)]'
                                    : hasKfs
                                      ? 'text-amber-300/80 hover:text-[var(--accent)]'
                                      : 'text-white/30 hover:text-white/80'
                                }`}
                              >
                                ◆
                              </button>
                            </div>
                          </div>
                          <input
                            type="range"
                            min={p.min}
                            max={p.max}
                            step={p.step}
                            value={liveVal}
                            disabled={!ef.enabled}
                            onChange={(e) => onUpdateParam(ef.id, p.key, Number(e.target.value))}
                            className="h-1.5 w-full cursor-pointer appearance-none rounded-full outline-none disabled:opacity-40"
                            style={{
                              background: `linear-gradient(90deg, var(--accent) 0%, var(--accent) ${pct}%, rgba(255,255,255,0.12) ${pct}%, rgba(255,255,255,0.12) 100%)`
                            }}
                          />
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {/* Alt Aksiyon Çubuğu: + Efekt Ekle | Yığını Temizle */}
      <div className="grid grid-cols-2 gap-2 border-t border-white/[0.07] bg-[#101216]/80 p-3">
        <button
          type="button"
          data-testid="effect-stack-add-btn"
          onClick={focusEffectsSearch}
          className="rounded-lg border border-white/[0.1] bg-[#181B21] py-1.5 text-[10.5px] font-semibold text-[#E4E7EE] transition hover:border-[var(--accent)]/60 hover:text-[var(--accent)]"
        >
          + Efekt Ekle
        </button>
        <button
          type="button"
          data-testid="effect-stack-clear-btn"
          disabled={!clip || ordered.length === 0}
          onClick={handleClearStack}
          className="rounded-lg border border-white/[0.1] bg-[#181B21] py-1.5 text-[10.5px] font-semibold text-[#9BA1AE] transition hover:border-rose-500/50 hover:text-rose-300 disabled:opacity-35"
        >
          Yığını Temizle
        </button>
      </div>
    </aside>
  )
}
