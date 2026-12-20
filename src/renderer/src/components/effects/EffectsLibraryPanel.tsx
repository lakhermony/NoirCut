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

const STORAGE_FX_FAVS = 'noircut.effects.favorites.v1'

/**
 * Her efekt ve geçişin görsel karakterini temsil eden hafif, GPU dostu
 * karanlık oda (darkroom) önizleme görseli üretir.
 */
function EffectVisualPreview({
  type,
  category,
  badge
}: {
  type: string
  category?: EffectCategory | 'transition'
  badge: string
}) {
  const isGlitch =
    type.includes('glitch') ||
    type.includes('rgb') ||
    type.includes('vhs') ||
    type.includes('signal') ||
    type.includes('wave')
  const isLight =
    category === 'light' ||
    type.includes('glow') ||
    type.includes('flare') ||
    type.includes('ray') ||
    type.includes('leak') ||
    type.includes('flash') ||
    type.includes('flicker')
  const isBlur = category === 'blur' || type.includes('blur') || type.includes('zoom')
  const isFilm =
    category === 'film' ||
    type.includes('film') ||
    type.includes('noise') ||
    type.includes('dust') ||
    type.includes('vintage') ||
    type.includes('old_movie')
  const isBw = type === 'black_white' || type === 'edge_detect' || type === 'emboss'

  let bgStyle: React.CSSProperties = {
    background:
      'radial-gradient(circle at 68% 36%, rgba(183,227,106,0.34), transparent 52%), linear-gradient(135deg, #161b26 0%, #242b38 55%, #111319 100%)'
  }

  if (isGlitch) {
    bgStyle = {
      background:
        'linear-gradient(90deg, rgba(244,63,94,0.42) 0%, rgba(15,18,24,0.92) 32%, rgba(56,189,248,0.42) 68%, rgba(168,85,247,0.36) 100%)'
    }
  } else if (isLight) {
    bgStyle = {
      background:
        'radial-gradient(ellipse at 50% 50%, rgba(254,240,138,0.72) 0%, rgba(56,189,248,0.34) 36%, rgba(14,17,24,0.96) 76%)'
    }
  } else if (isBlur) {
    bgStyle = {
      background:
        'radial-gradient(circle at 38% 45%, rgba(148,163,184,0.52), transparent 48%), radial-gradient(circle at 72% 62%, rgba(183,227,106,0.32), transparent 54%), linear-gradient(140deg, #181d27 0%, #0f1218 100%)'
    }
  } else if (isFilm) {
    bgStyle = {
      background:
        'radial-gradient(circle at 62% 38%, rgba(217,119,6,0.45), transparent 58%), linear-gradient(135deg, #271f17 0%, #171412 58%, #0e0d0c 100%)'
    }
  } else if (isBw) {
    bgStyle = {
      background:
        'radial-gradient(circle at 50% 42%, rgba(255,255,255,0.45), transparent 52%), linear-gradient(135deg, #2a2d33 0%, #111317 70%, #090a0c 100%)'
    }
  } else if (category === 'transition') {
    bgStyle = {
      background:
        'linear-gradient(115deg, #1f2937 0%, #1f2937 47%, rgba(183,227,106,0.75) 50%, #0f172a 53%, #111827 100%)'
    }
  }

  return (
    <div
      className="relative aspect-[16/10] w-full overflow-hidden bg-[#0E1014]"
      style={bgStyle}
    >
      {/* Efekt karakterine göre ince katman dokusu */}
      {isGlitch && (
        <div
          className="pointer-events-none absolute inset-0 opacity-45"
          style={{
            backgroundImage:
              'repeating-linear-gradient(0deg, rgba(255,255,255,0.16) 0px, rgba(255,255,255,0.16) 1px, transparent 1px, transparent 4px)'
          }}
        />
      )}
      {isLight && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 bg-gradient-to-r from-transparent via-white/80 to-transparent blur-[1px]" />
      )}
      {isFilm && (
        <div
          className="pointer-events-none absolute inset-0 opacity-35"
          style={{
            backgroundImage:
              'radial-gradient(rgba(255,255,255,0.22) 0.5px, transparent 0.5px)',
            backgroundSize: '6px 6px'
          }}
        />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-black/20" />

      {/* Sol Üst: Kategori / Efekt Rozeti */}
      <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[8px] font-bold tracking-wider text-white/90 backdrop-blur-sm">
        {badge}
      </span>
    </div>
  )
}

export default function EffectsLibraryPanel({
  width = 300,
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
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_FX_FAVS)
      return raw ? (JSON.parse(raw) as string[]) : []
    } catch {
      return []
    }
  })

  const toggleFav = (id: string) => {
    setFavoriteIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
      try {
        localStorage.setItem(STORAGE_FX_FAVS, JSON.stringify(next))
      } catch {
        // yoksay
      }
      return next
    })
  }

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
          EFEKTLER &amp; GEÇİŞLER
        </span>
      </aside>
    )
  }

  const useTwoCols = width >= 260

  return (
    <aside
      data-testid="effects-library-panel"
      style={{ width }}
      className="flex h-full shrink-0 flex-col overflow-hidden rounded-[16px] border border-white/[0.07] bg-[#121316]/95 transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
    >
      {/* Üst Başlık: Effects Lab + Dinamik Sayaç */}
      <div className="flex items-center justify-between px-3.5 pb-2.5 pt-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            title="Paneli Gizle"
            className="flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.06] text-[10px] text-[#9BA1AE] transition hover:bg-white/[0.12] hover:text-white active:scale-95"
          >
            «
          </button>
          <span className="text-[12px] font-semibold tracking-wide text-[#F1F2EE]">
            Effects Lab
          </span>
        </div>
        <span className="rounded-full bg-[var(--accent)]/15 px-2.5 py-0.5 font-mono text-[9.5px] font-bold text-[var(--accent)]">
          {subTab === 'effects' ? `${filteredEffects.length} FX` : `${filteredTransitions.length} TR`}
        </span>
      </div>

      {/* Ana Sekmeler: [Efektler] | [Geçişler] */}
      <div className="mx-3 mb-2.5 grid grid-cols-2 gap-1 rounded-full border border-white/[0.08] bg-[#181B21] p-1">
        <button
          type="button"
          data-testid="effects-subtab-effects"
          onClick={() => setSubTab('effects')}
          className={`rounded-full py-1 text-[10.5px] font-semibold transition ${
            subTab === 'effects'
              ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-[0_0_10px_var(--accent-glow)]'
              : 'text-[#8E95A2] hover:text-white'
          }`}
        >
          Efektler
        </button>
        <button
          type="button"
          data-testid="effects-subtab-transitions"
          onClick={() => setSubTab('transitions')}
          className={`rounded-full py-1 text-[10.5px] font-semibold transition ${
            subTab === 'transitions'
              ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-[0_0_10px_var(--accent-glow)]'
              : 'text-[#8E95A2] hover:text-white'
          }`}
        >
          Geçişler
        </button>
      </div>

      {/* Arama Kutusu */}
      <div className="px-3 pb-2.5">
        <input
          type="text"
          data-testid="effects-search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={
            subTab === 'effects'
              ? 'Efekt ara (glitch, blur, glow, vhs...)'
              : 'Geçiş ara (dissolve, whip, zoom...)'
          }
          className="h-8 w-full rounded-full border border-white/[0.09] bg-[#181B21] px-3 text-[11px] text-[#F1F2EE] placeholder-[#6E7685] outline-none transition focus:border-[var(--accent)]"
        />
      </div>

      {subTab === 'effects' ? (
        <>
          {/* Mevcut Kategori Filtre Hapları */}
          <div className="mx-3 mb-2.5 flex flex-wrap gap-1.5">
            {EFFECT_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                data-testid={`effects-cat-${cat.id}`}
                onClick={() => setCategory(cat.id)}
                className={`rounded-full px-2.5 py-1 text-[9.5px] font-semibold transition ${
                  category === cat.id
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-[0_0_8px_var(--accent-glow)]'
                    : 'bg-white/[0.05] text-[#9BA1AE] hover:bg-white/[0.1] hover:text-white'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {/* Görsel Önizlemeli Efekt Kartları Izgarası */}
          <div
            className={`grid min-h-0 flex-1 content-start gap-2.5 overflow-y-auto px-3 pb-3 ${
              useTwoCols ? 'grid-cols-2' : 'grid-cols-1'
            }`}
          >
            {filteredEffects.length === 0 ? (
              <div className="col-span-full rounded-xl border border-dashed border-white/15 py-8 text-center text-[11px] text-white/40">
                Eşleşen efekt bulunamadı
              </div>
            ) : (
              filteredEffects.map((ef) => {
                const isFav = favoriteIds.includes(`fx:${ef.type}`)
                return (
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
                    className="group flex cursor-grab flex-col overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#171A21] transition-all duration-150 hover:border-[var(--accent)]/60 hover:bg-[#1C2028] active:cursor-grabbing"
                  >
                    <EffectVisualPreview
                      type={ef.type}
                      category={ef.category}
                      badge={ef.badge}
                    />

                    <div className="flex flex-1 flex-col justify-between gap-2 p-2.5">
                      <div>
                        <div className="truncate text-[11px] font-semibold text-[#F1F2EE]">
                          {ef.name}
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-[9px] leading-snug text-[#8E95A2]">
                          {ef.description}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-1.5 pt-0.5">
                        <button
                          type="button"
                          data-testid={`effect-add-${ef.type}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            ;(onAddEffectBlock ?? onAddEffect)(ef.type)
                          }}
                          title="Timeline (FX1) üzerinde playhead konumuna efekt bloğu ekle"
                          className="rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-[9.5px] font-bold text-[var(--accent-fg)] transition hover:brightness-110 active:scale-95"
                        >
                          + Uygula
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            toggleFav(`fx:${ef.type}`)
                          }}
                          title={isFav ? 'Favorilerden çıkar' : 'Favorilere ekle'}
                          className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] transition hover:bg-white/[0.08] ${
                            isFav ? 'text-[var(--accent)]' : 'text-[#7B8291] hover:text-white'
                          }`}
                        >
                          {isFav ? '★' : '☆'}
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </>
      ) : (
        /* Geçişler Sekmesi — Görsel Önizlemeli Kartlar */
        <div
          className={`grid min-h-0 flex-1 content-start gap-2.5 overflow-y-auto px-3 pb-3 ${
            useTwoCols ? 'grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {filteredTransitions.map((tr) => {
            const isFav = favoriteIds.includes(`tr:${tr.type}`)
            return (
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
                className="group flex cursor-grab flex-col overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#171A21] transition-all duration-150 hover:border-[var(--accent)]/60 hover:bg-[#1C2028] active:cursor-grabbing"
              >
                <EffectVisualPreview
                  type={tr.type}
                  category="transition"
                  badge={tr.badge}
                />
                <div className="flex flex-1 flex-col justify-between gap-2 p-2.5">
                  <div>
                    <div className="truncate text-[11px] font-semibold text-[#F1F2EE]">
                      {tr.name}
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[9px] leading-snug text-[#8E95A2]">
                      {tr.description}
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-1.5 pt-0.5">
                    <button
                      type="button"
                      disabled={!hasTargetClip}
                      onClick={(e) => {
                        e.stopPropagation()
                        onAddTransition(tr.type)
                      }}
                      title="Seçili klibe geçiş uygula"
                      className="rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-[9.5px] font-bold text-[var(--accent-fg)] transition hover:brightness-110 active:scale-95 disabled:opacity-35"
                    >
                      + Uygula
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        toggleFav(`tr:${tr.type}`)
                      }}
                      title={isFav ? 'Favorilerden çıkar' : 'Favorilere ekle'}
                      className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] transition hover:bg-white/[0.08] ${
                        isFav ? 'text-[var(--accent)]' : 'text-[#7B8291] hover:text-white'
                      }`}
                    >
                      {isFav ? '★' : '☆'}
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </aside>
  )
}
