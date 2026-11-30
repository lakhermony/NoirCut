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
  onUpdateTransition?: (clipId: string, patch: { transitionDuration?: number; transitionEasing?: KeyframeEasing }) => void
  onRemoveTransition?: (clipId: string) => void
  onClearTransitionSelection?: () => void
}) {
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [dropIndex, setDropIndex] = useState<number | null>(null)

  const ordered = sortEffectsByOrder(clip?.effects)
  const localTime = clip ? Math.max(0, Math.min(clip.duration, time - clip.start)) : 0

  useEffect(() => {
    if (!focusedEffectId) return
    const el = document.querySelector(`[data-stack-effect-id="${focusedEffectId}"]`)
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [focusedEffectId])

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
        className="glass flex h-full shrink-0 flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-[color:var(--border-subtle)] px-4 py-3">
          <div className="min-w-0">
            <div className="panel-title text-[var(--accent)]">FX Blok Denetçisi</div>
            <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
              {selectedEffectClip.trackId} · {selectedEffectClip.startTime.toFixed(2)}s (
              {selectedEffectClip.duration.toFixed(2)}s)
            </div>
          </div>
          {onClearEffectClipSelection && (
            <button
              type="button"
              onClick={onClearEffectClipSelection}
              className="chip !py-0.5 !text-[9.5px]"
            >
              Klip Stack
            </button>
          )}
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <div
            className={`rounded-2xl border bg-[var(--bg-surface)] p-3 transition ${
              selectedEffectClip.enabled
                ? 'border-[color:var(--border-subtle)]'
                : 'border-white/10 opacity-65'
            }`}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="rounded bg-[var(--accent)]/15 px-1.5 py-0.5 font-mono text-[8px] font-bold text-[var(--accent)]">
                  {meta.badge}
                </span>
                <span className="truncate text-[11px] font-semibold text-white/95">
                  {selectedEffectClip.name}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  data-testid={`fxclip-bypass-${selectedEffectClip.id}`}
                  onClick={() => onToggleEffectClipBypass?.(selectedEffectClip.id)}
                  className={`rounded-full px-2 py-0.5 font-mono text-[9px] font-bold transition ${
                    selectedEffectClip.enabled
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'border border-white/15 bg-black/40 text-white/45'
                  }`}
                >
                  fx
                </button>
                <button
                  type="button"
                  data-testid={`fxclip-remove-${selectedEffectClip.id}`}
                  onClick={() => onRemoveEffectClip?.(selectedEffectClip.id)}
                  className="flex h-5 w-5 items-center justify-center rounded-full text-[10px] text-white/40 transition hover:bg-crimson/20 hover:text-crimson"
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

                if (p.presets && p.presets.length > 0) {
                  return (
                    <div key={p.key} className="space-y-1">
                      <span className="text-[10px] text-white/75">{p.label}</span>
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
                                : 'border-[color:var(--border-subtle)] bg-black/30 text-white/65 hover:text-white'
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
                      <span className="text-white/75">{p.label}</span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] text-[var(--accent)]">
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
                      className="h-1.5 w-full cursor-pointer accent-[var(--accent)] disabled:opacity-40"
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

  // Seçili bir geçiş kapsülü varsa Sağ Panel Geçiş Denetçisine dönüşür
  if (
    selectedTransitionClip &&
    selectedTransitionClip.transitionType &&
    selectedTransitionClip.transitionType !== 'none'
  ) {
    const trMeta = TRANSITION_CATALOG.find(
      (t) => t.type === selectedTransitionClip.transitionType
    )
    const dur = selectedTransitionClip.transitionDuration ?? 0.5
    const easing: KeyframeEasing = selectedTransitionClip.transitionEasing ?? 'ease-in-out'

    return (
      <aside
        data-testid="transition-inspector-panel"
        style={{ width }}
        className="glass flex h-full shrink-0 flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-[color:var(--border-subtle)] px-4 py-3">
          <div className="min-w-0">
            <div className="panel-title text-[var(--accent)]">Geçiş Denetçisi</div>
            <div className="truncate text-[10px] text-[var(--text-muted)]">
              {selectedTransitionClip.name}
            </div>
          </div>
          {onClearTransitionSelection && (
            <button
              type="button"
              onClick={onClearTransitionSelection}
              className="chip !py-0.5 !text-[9.5px]"
            >
              Klip Stack
            </button>
          )}
        </div>

        <div className="space-y-4 p-4">
          <div className="rounded-2xl border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="rounded bg-[var(--accent)]/15 px-1.5 py-0.5 font-mono text-[8.5px] font-bold text-[var(--accent)]">
                  {trMeta?.badge ?? 'TR'}
                </span>
                <span className="text-[11.5px] font-semibold text-white">
                  {trMeta?.name ?? selectedTransitionClip.transitionType}
                </span>
              </div>
              {onRemoveTransition && (
                <button
                  type="button"
                  onClick={() => onRemoveTransition(selectedTransitionClip.id)}
                  className="rounded-full border border-crimson/40 bg-crimson/10 px-2.5 py-0.5 text-[9.5px] font-semibold text-crimson hover:bg-crimson/20"
                >
                  Kaldır
                </button>
              )}
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-white/75">Geçiş Süresi</span>
                  <span className="font-mono text-[var(--accent)]">{dur.toFixed(2)} sn</span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={Math.min(3.0, Math.max(0.2, selectedTransitionClip.duration * 0.9))}
                  step={0.05}
                  value={dur}
                  onChange={(e) =>
                    onUpdateTransition?.(selectedTransitionClip.id, {
                      transitionDuration: Number(e.target.value)
                    })
                  }
                  className="h-1.5 w-full cursor-pointer accent-[var(--accent)]"
                />
              </div>

              <div className="space-y-1">
                <span className="text-[10px] text-white/75">Geçiş Eğrisi (Curve)</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['ease-in-out', 'linear'] as KeyframeEasing[]).map((mode) => (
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
                          : 'border-[color:var(--border-subtle)] bg-black/30 text-white/65 hover:text-white'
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

  return (
    <aside
      data-testid="effect-stack-panel"
      style={{ width }}
      className="glass flex h-full shrink-0 flex-col overflow-hidden"
    >
      <div className="flex items-center justify-between border-b border-[color:var(--border-subtle)] px-4 py-3">
        <div className="min-w-0">
          <div className="panel-title text-[var(--accent)]">Effect Stack</div>
          <div className="truncate text-[10px] text-[var(--text-muted)]">
            {clip ? clip.name : 'Klip seçili değil'}
          </div>
        </div>
        {clip && (
          <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[9.5px] text-white/75">
            {ordered.filter((e) => e.enabled).length}/{ordered.length} Aktif
          </span>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
        {!clip ? (
          <div className="rounded-2xl border border-dashed border-white/15 p-5 text-center text-[11px] text-white/45">
            Efekt yığınını düzenlemek için timeline üzerinden bir video klibi seçin.
          </div>
        ) : ordered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 p-5 text-center text-[11px] text-white/45">
            Bu klipte henüz efekt yok. Soldaki Efekt Kütüphanesinden sürükleyip bırakın veya çift tıklayın.
          </div>
        ) : (
          ordered.map((ef: EffectInstance, idx: number) => {
            const meta = getEffectCatalogEntry(ef.effectType)
            const isFocused = focusedEffectId === ef.id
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
                className={`rounded-2xl border bg-[var(--bg-surface)] p-3 transition ${
                  dropIndex === idx && dragIndex !== idx
                    ? 'border-[var(--accent)] shadow-[0_0_12px_var(--accent-glow)]'
                    : isFocused
                      ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/60 shadow-[0_0_14px_var(--accent-glow)]'
                      : ef.enabled
                        ? 'border-[color:var(--border-subtle)]'
                        : 'border-white/10 opacity-60'
                }`}
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      title="Sürükle ve sırala"
                      className="cursor-grab text-[11px] text-white/35 hover:text-white/75"
                    >
                      ⋮⋮
                    </span>
                    <span className="rounded bg-[var(--accent)]/15 px-1.5 py-0.5 font-mono text-[8px] font-bold text-[var(--accent)]">
                      {meta.badge}
                    </span>
                    <span className="truncate text-[11px] font-semibold text-white/90">
                      {ef.name}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      data-testid={`fx-bypass-${ef.id}`}
                      onClick={() => onToggleEffect(ef.id)}
                      title={ef.enabled ? 'Efekti Geçici Kapat (Bypass)' : 'Efekti Aç'}
                      className={`rounded-full px-2 py-0.5 font-mono text-[9px] font-bold transition ${
                        ef.enabled
                          ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                          : 'border border-white/15 bg-black/40 text-white/45'
                      }`}
                    >
                      fx
                    </button>
                    <button
                      type="button"
                      data-testid={`fx-remove-${ef.id}`}
                      onClick={() => onRemoveEffect(ef.id)}
                      title="Efekti Kaldır"
                      className="flex h-5 w-5 items-center justify-center rounded-full text-[10px] text-white/40 transition hover:bg-crimson/20 hover:text-crimson"
                    >
                      ✕
                    </button>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {meta.params.map((p) => {
                    const liveVal = evaluateEffectParamAt(ef, p.key, localTime)
                    const activeKf = findEffectKeyframeAt(ef, p.key, localTime)
                    const hasKfs = (ef.keyframes?.some((k) => k.param === p.key) ?? false)
                    const currentEasing: EffectEasing = activeKf?.easing ?? 'ease-in-out'

                    if (p.presets && p.presets.length > 0) {
                      return (
                        <div key={p.key} className="space-y-1">
                          <span className="text-[10px] text-white/75">{p.label}</span>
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
                                    : 'border-[color:var(--border-subtle)] bg-black/30 text-white/65 hover:text-white'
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
                          <span className="text-white/75">{p.label}</span>
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[10px] text-[var(--accent)]">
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
                          className="h-1.5 w-full cursor-pointer accent-[var(--accent)] disabled:opacity-40"
                        />
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })
        )}
      </div>
    </aside>
  )
}
