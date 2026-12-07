import { useState } from 'react'
import {
  EFFECT_CATALOG,
  EFFECT_CATEGORIES,
  TRANSITION_CATALOG,
  type EffectCategory,
  type EffectType,
  type TimelineTransitionKind
} from '../../../../shared/effects'

export const EFFECT_DRAG_TYPE = 'application/x-noircut-effect'
export const TRANSITION_DRAG_TYPE = 'application/x-noircut-transition'

export default function EffectsLibraryPanel({
  width = 276,
  hasTargetClip,
  onAddEffect,
  onAddEffectBlock,
  onAddTransition
}: {
  width?: number
  hasTargetClip: boolean
  onAddEffect: (effectType: EffectType) => void
  onAddEffectBlock?: (effectType: EffectType) => void
  onAddTransition: (transitionType: TimelineTransitionKind) => void
}) {
  const [collapsed, setCollapsed] = useState(false)
  const [subTab, setSubTab] = useState<'effects' | 'transitions'>('effects')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<'all' | EffectCategory>('all')

  const q = query.trim().toLowerCase()
  const filteredEffects = EFFECT_CATALOG.filter((ef) => {
    if (category !== 'all' && ef.category !== category) return false
    if (!q) return true
    return (
      ef.name.toLowerCase().includes(q) ||
      ef.description.toLowerCase().includes(q) ||
      ef.badge.toLowerCase().includes(q)
    )
  })

  const filteredTransitions = TRANSITION_CATALOG.filter((tr) => {
    if (!q) return true
    return (
      tr.name.toLowerCase().includes(q) ||
      tr.description.toLowerCase().includes(q) ||
      tr.badge.toLowerCase().includes(q)
    )
  })

  if (collapsed) {
    return (
      <aside className="glass flex h-full w-10 shrink-0 flex-col items-center py-3 transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]">
        <button
          onClick={() => setCollapsed(false)}
          title="Efekt Kütüphanesini Aç"
          className="flex h-7 w-7 items-center justify-center rounded-full border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-muted)] transition hover:border-white/35 hover:text-white active:scale-95"
        >
          »
        </button>
        <span className="mt-4 font-mono text-[9px] font-semibold tracking-[0.25em] text-[var(--text-muted)] [writing-mode:vertical-rl]">
          EFEKTLER & GEÇİŞLER
        </span>
      </aside>
    )
  }

  return (
    <aside
      data-testid="effects-library-panel"
      style={{ width }}
      className="glass flex h-full shrink-0 flex-col overflow-hidden transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
    >
      <div className="flex items-center justify-between px-4 pb-2 pt-3">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setCollapsed(true)}
            title="Paneli Gizle"
            className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--bg-surface)] text-[10px] text-[var(--text-muted)] transition hover:bg-[var(--bg-elevated,#262b34)] hover:text-white active:scale-95"
          >
            «
          </button>
          <span className="panel-title">Effects Lab</span>
        </div>
        <span className="rounded-full bg-[var(--accent)]/15 px-2 py-0.5 font-mono text-[9px] font-bold text-[var(--accent)]">
          {subTab === 'effects' ? `${filteredEffects.length} FX` : `${filteredTransitions.length} TR`}
        </span>
      </div>

      {/* Üst Ana Sekmeler: [Efektler] | [Geçişler] */}
      <div className="mx-3 mb-2 grid grid-cols-2 gap-1 rounded-full border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] p-1">
        <button
          type="button"
          data-testid="effects-subtab-effects"
          onClick={() => setSubTab('effects')}
          className={`rounded-full py-1 text-[10px] font-semibold transition ${
            subTab === 'effects'
              ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm'
              : 'text-[var(--text-muted)] hover:text-white'
          }`}
        >
          Efektler
        </button>
        <button
          type="button"
          data-testid="effects-subtab-transitions"
          onClick={() => setSubTab('transitions')}
          className={`rounded-full py-1 text-[10px] font-semibold transition ${
            subTab === 'transitions'
              ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm'
              : 'text-[var(--text-muted)] hover:text-white'
          }`}
        >
          Geçişler
        </button>
      </div>

      {/* Arama Çubuğu */}
      <div className="px-3 pb-2">
        <input
          type="text"
          data-testid="effects-search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={
            subTab === 'effects'
              ? 'Efekt ara (glitch, blur, glow, vhs…)'
              : 'Geçiş ara (dissolve, whip, zoom…)'
          }
          className="w-full rounded-full border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] text-white placeholder-white/35 outline-none transition focus:border-[var(--accent)]"
        />
      </div>

      {subTab === 'effects' ? (
        <>
          {/* 5 Kategori Filtresi */}
          <div className="mx-3 mb-2 flex flex-wrap gap-1 rounded-2xl bg-[var(--bg-surface)] p-1">
            {EFFECT_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                data-testid={`effects-cat-${cat.id}`}
                onClick={() => setCategory(cat.id)}
                className={`rounded-full px-2 py-0.5 text-[9px] font-semibold tracking-wide transition ${
                  category === cat.id
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'text-[var(--text-muted)] hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {/* Efekt Kartları */}
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
            {filteredEffects.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/15 py-6 text-center text-[10.5px] text-white/40">
                Eşleşen efekt bulunamadı
              </div>
            ) : (
              filteredEffects.map((ef) => (
                <div
                  key={ef.type}
                  data-testid={`effect-card-${ef.type}`}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(EFFECT_DRAG_TYPE, ef.type)
                    e.dataTransfer.effectAllowed = 'copy'
                  }}
                  onDoubleClick={() => onAddEffect(ef.type)}
                  title="Klibe sürükle-bırak yap veya çift tıkla"
                  className="group relative cursor-grab rounded-[13px] border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 transition duration-150 hover:border-[var(--accent)]/60 hover:bg-[var(--bg-elevated,#1d222b)] active:cursor-grabbing"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="shrink-0 rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/15 px-1.5 py-0.5 font-mono text-[8.5px] font-bold tracking-wider text-[var(--accent)]">
                        {ef.badge}
                      </span>
                      <span className="truncate text-[11px] font-semibold text-white/90">
                        {ef.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      data-testid={`effect-add-${ef.type}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        ;(onAddEffectBlock ?? onAddEffect)(ef.type)
                      }}
                      title="Timeline (FX1) üzerinde playhead konumuna efekt bloğu ekle"
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--accent)]/50 bg-[var(--accent)]/15 text-xs font-bold leading-none text-[var(--accent)] transition hover:bg-[var(--accent)] hover:text-[var(--accent-fg)] disabled:opacity-30"
                    >
                      +
                    </button>
                  </div>
                  <p className="mt-1 text-[9.5px] leading-snug text-white/45">{ef.description}</p>
                </div>
              ))
            )}
          </div>
        </>
      ) : (
        /* Geçişler Sekmesi */
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
          {filteredTransitions.map((tr) => (
            <div
              key={tr.type}
              data-testid={`transition-card-${tr.type}`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(TRANSITION_DRAG_TYPE, tr.type)
                e.dataTransfer.effectAllowed = 'copy'
              }}
              onDoubleClick={() => onAddTransition(tr.type)}
              title="İki klibin kesme noktasına sürükle-bırak yap veya çift tıkla"
              className="group relative cursor-grab rounded-[13px] border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 transition duration-150 hover:border-[var(--accent)]/60 hover:bg-[var(--bg-elevated,#1d222b)] active:cursor-grabbing"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/15 px-1.5 py-0.5 font-mono text-[8.5px] font-bold tracking-wider text-[var(--accent)]">
                    {tr.badge}
                  </span>
                  <span className="truncate text-[11px] font-semibold text-white/90">
                    {tr.name}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={!hasTargetClip}
                  onClick={(e) => {
                    e.stopPropagation()
                    onAddTransition(tr.type)
                  }}
                  title="Seçili klibe geçiş uygula"
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--accent)]/50 bg-[var(--accent)]/15 text-xs font-bold leading-none text-[var(--accent)] transition hover:bg-[var(--accent)] hover:text-[var(--accent-fg)] disabled:opacity-30"
                >
                  +
                </button>
              </div>
              <p className="mt-1 text-[9.5px] leading-snug text-white/45">{tr.description}</p>
            </div>
          ))}
        </div>
      )}
    </aside>
  )
}
