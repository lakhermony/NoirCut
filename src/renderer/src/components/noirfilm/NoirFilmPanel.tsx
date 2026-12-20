import { useEffect, useState } from 'react'
import type { ColorGrade } from '../../../../shared/color'
import type { Lut3D } from '../../../../shared/lut'
import {
  cloneNoirFilmConfig,
  defaultChromaKey,
  defaultNoirFilmConfig,
  defaultNoirOptics,
  type NoirFilmConfig,
  type NoirLookPreset
} from '../../../../shared/noirfilm'
import AnamorphicStreakPanel from './AnamorphicStreakPanel'
import BleachBypassPanel from './BleachBypassPanel'
import BloomPanel from './BloomPanel'
import ChromaKeyPanel from './ChromaKeyPanel'
import DiffusionPanel from './DiffusionPanel'
import FilmEmulationPanel from './FilmEmulationPanel'
import FilmGrainPanel from './FilmGrainPanel'
import HalationPanel from './HalationPanel'
import LensOpticsPanel from './LensOpticsPanel'
import type { ComparisonMode } from './LookComparisonViewer'
import LookPresetManager from './LookPresetManager'
import MistPanel from './MistPanel'
import NoirLookLibrary from './NoirLookLibrary'

export type NoirFilmSection =
  | 'all'
  | 'looks'
  | 'film'
  | 'texture'
  | 'light'
  | 'mylooks'

const STORAGE_MY_LOOKS = 'noircut.noirfilm.mylooks.v1'
const STORAGE_FAVORITES = 'noircut.noirfilm.favorites.v1'

const NAV_TABS: Array<{ id: NoirFilmSection; label: string }> = [
  { id: 'all', label: 'TÜMÜ' },
  { id: 'looks', label: 'NOIR LOOKS' },
  { id: 'film', label: 'FILM EMULATION' },
  { id: 'texture', label: 'FILM TEXTURE' },
  { id: 'light', label: 'CREATIVE' },
  { id: 'mylooks', label: 'MY LOOKS' }
]

function DarkroomQuickSlider({
  label,
  testId,
  value,
  onChange
}: {
  label: string
  testId?: string
  value: number
  onChange: (next: number) => void
}) {
  const pct = Math.max(0, Math.min(100, Math.round(value)))
  return (
    <div className="flex flex-col gap-1.5 rounded-[11px] border border-white/[0.06] bg-[#181B21] px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[9.5px] font-semibold tracking-wider text-[#9BA1AE]">
          {label}
        </span>
        <span className="font-mono text-[10px] font-bold text-[#F1F2EE]">{pct}%</span>
      </div>
      <input
        data-testid={testId}
        type="range"
        min={0}
        max={100}
        step={1}
        value={pct}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full outline-none"
        style={{
          background: `linear-gradient(90deg, var(--accent) 0%, var(--accent) ${pct}%, rgba(255,255,255,0.12) ${pct}%, rgba(255,255,255,0.12) 100%)`
        }}
      />
    </div>
  )
}

export default function NoirFilmPanel({
  grade,
  customLuts,
  videoEl,
  onGrade,
  onPreviewGrade,
  onApplyToTimeline,
  onImportLut,
  onRegisterImportedLut
}: {
  grade: ColorGrade
  customLuts: Lut3D[]
  videoEl?: HTMLVideoElement | null
  compareMode: ComparisonMode
  wipePercent: number
  onGrade: (next: ColorGrade) => void
  onPreviewGrade: (preview: ColorGrade | null) => void
  onApplyToTimeline?: (targetGrade: ColorGrade) => void
  onImportLut: () => void
  onRegisterImportedLut?: (lut: Lut3D) => void
  onCompareMode: (m: ComparisonMode) => void
  onWipePercent: (n: number) => void
  onOpenFullscreenCompare: () => void
}) {
  const [section, setSection] = useState<NoirFilmSection>('all')
  const [search, setSearch] = useState('')

  const [myLooks, setMyLooks] = useState<NoirLookPreset[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_MY_LOOKS)
      return raw ? (JSON.parse(raw) as NoirLookPreset[]) : []
    } catch {
      return []
    }
  })

  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_FAVORITES)
      return raw ? (JSON.parse(raw) as string[]) : []
    } catch {
      return []
    }
  })

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_MY_LOOKS, JSON.stringify(myLooks))
    } catch {
      // Depolama doluysa yoksay
    }
  }, [myLooks])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_FAVORITES, JSON.stringify(favoriteIds))
    } catch {
      // Depolama doluysa yoksay
    }
  }, [favoriteIds])

  const nf: NoirFilmConfig = cloneNoirFilmConfig(grade.noirFilm)

  const updateNf = (updater: (cur: NoirFilmConfig) => NoirFilmConfig) => {
    const nextNf = updater(cloneNoirFilmConfig(grade.noirFilm))
    onGrade({ ...grade, noirFilm: nextNf })
  }

  const toggleFavorite = (id: string) => {
    setFavoriteIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    )
    setMyLooks((prev) =>
      prev.map((p) => (p.id === id ? { ...p, favorite: !p.favorite } : p))
    )
  }

  const grainPct = nf.texture.enabled ? Math.round(nf.texture.amount) : 0
  const halationPct = nf.lightEffects.halation.enabled
    ? Math.round(nf.lightEffects.halation.intensity)
    : 0
  const bloomPct = nf.lightEffects.bloom.enabled
    ? Math.round(nf.lightEffects.bloom.intensity)
    : 0

  return (
    <div
      data-testid="noirfilm-panel"
      className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden rounded-[16px] border border-white/[0.07] bg-[#121316]/95 p-3.5"
    >
      {/* Üst Araç Çubuğu: Solda Kategori Hapları · Sağda Arama + İçe Aktar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          data-testid="noirfilm-nav-pills"
          className="flex flex-wrap items-center gap-1.5"
        >
          {NAV_TABS.map((t) => {
            const active = section === t.id
            return (
              <button
                key={t.id}
                type="button"
                data-testid={`noirfilm-tab-${t.id}`}
                onClick={() => {
                  onPreviewGrade(null)
                  setSection(t.id)
                }}
                className={`rounded-full px-3 py-1 text-[10px] font-semibold tracking-wider transition-all duration-150 ${
                  active
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-[0_0_12px_var(--accent-glow)]'
                    : 'bg-white/[0.05] text-[#9BA1AE] hover:bg-white/[0.1] hover:text-[#F1F2EE]'
                }`}
              >
                {t.label}
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <input
              data-testid="noirfilm-look-search"
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                if (section !== 'all' && section !== 'looks') {
                  setSection('all')
                }
              }}
              placeholder="Arama / Filtrele"
              className="h-7 w-44 rounded-full border border-white/[0.1] bg-[#181B21] px-3 text-[10.5px] text-[#F1F2EE] placeholder-[#7B8291] outline-none transition-colors focus:border-[var(--accent)]"
            />
          </div>

          <button
            type="button"
            data-testid="noirfilm-import-cube-btn"
            onClick={onImportLut}
            className="h-7 rounded-full border border-white/[0.12] bg-[#1E222A] px-3 text-[10px] font-semibold text-[#F1F2EE] transition hover:border-[var(--accent)]/60 hover:text-[var(--accent)]"
          >
            + LUT / Look İçe Aktar
          </button>

          {onApplyToTimeline && (
            <button
              type="button"
              data-testid="noirfilm-apply-all-btn"
              onClick={() => onApplyToTimeline(grade)}
              className="h-7 rounded-full bg-white/[0.06] px-2.5 text-[10px] font-medium text-[#C5CBD6] transition hover:bg-white/[0.12] hover:text-white"
              title="Aktif NoirFilm görünümünü timeline'daki tüm kliplere uygular"
            >
              Timeline&apos;a Uygula
            </button>
          )}

          <button
            type="button"
            data-testid="noirfilm-reset-btn"
            onClick={() =>
              onGrade({
                ...grade,
                lutId: null,
                noirFilm: defaultNoirFilmConfig()
              })
            }
            title="Görünümü Sıfırla"
            className="h-7 rounded-full bg-white/[0.05] px-2.5 text-[10px] font-medium text-[#9298A3] transition hover:bg-white/[0.1] hover:text-[#F1F2EE]"
          >
            Sıfırla
          </button>
        </div>
      </div>

      {/* Ortak 4 Kaydırıcı Satırı: LOOK INTENSITY · FILM GRAIN (35mm) · HALATION · BLOOM */}
      <div className="grid shrink-0 grid-cols-2 gap-2.5 lg:grid-cols-4">
        <DarkroomQuickSlider
          label="LOOK INTENSITY"
          testId="noirfilm-look-intensity"
          value={nf.lookIntensity}
          onChange={(lookIntensity) =>
            updateNf((cur) => ({ ...cur, lookIntensity }))
          }
        />
        <DarkroomQuickSlider
          label="FILM GRAIN (35mm)"
          testId="noirfilm-quick-grain"
          value={grainPct}
          onChange={(amount) =>
            updateNf((cur) => ({
              ...cur,
              texture: { ...cur.texture, enabled: amount > 0, amount }
            }))
          }
        />
        <DarkroomQuickSlider
          label="HALATION"
          testId="noirfilm-quick-halation"
          value={halationPct}
          onChange={(intensity) =>
            updateNf((cur) => ({
              ...cur,
              lightEffects: {
                ...cur.lightEffects,
                halation: { ...cur.lightEffects.halation, enabled: intensity > 0, intensity }
              }
            }))
          }
        />
        <DarkroomQuickSlider
          label="BLOOM"
          testId="noirfilm-quick-bloom"
          value={bloomPct}
          onChange={(intensity) =>
            updateNf((cur) => ({
              ...cur,
              lightEffects: {
                ...cur.lightEffects,
                bloom: { ...cur.lightEffects.bloom, enabled: intensity > 0, intensity }
              }
            }))
          }
        />
      </div>

      {/* Seçili Alt Modül İçeriği */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {(section === 'all' || section === 'looks') && (
          <NoirLookLibrary
            grade={grade}
            customLuts={customLuts}
            customPresets={myLooks}
            favoriteIds={favoriteIds}
            videoEl={videoEl}
            searchQuery={search}
            categoryPreset={section === 'looks' ? 'NOIR' : 'ALL'}
            onToggleFavorite={toggleFavorite}
            onPreviewLook={onPreviewGrade}
            onApplyLook={onGrade}
            onApplyLookToTimeline={onApplyToTimeline}
            onImportLut={onImportLut}
          />
        )}

        {section === 'film' && (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
            <FilmEmulationPanel
              config={nf.filmEmulation}
              onChange={(filmEmulation) =>
                updateNf((cur) => ({ ...cur, filmEmulation }))
              }
            />
            <BleachBypassPanel
              config={nf.optics ?? defaultNoirOptics()}
              onChange={(optics) => updateNf((cur) => ({ ...cur, optics }))}
            />
          </div>
        )}

        {section === 'texture' && (
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <FilmGrainPanel
              config={nf.texture}
              onChange={(texture) => updateNf((cur) => ({ ...cur, texture }))}
            />
          </div>
        )}

        {section === 'light' && (
          <div
            data-testid="noirfilm-light-effects-panel"
            className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto pr-1 md:grid-cols-2"
          >
            <HalationPanel
              config={nf.lightEffects.halation}
              onChange={(halation) =>
                updateNf((cur) => ({
                  ...cur,
                  lightEffects: { ...cur.lightEffects, halation }
                }))
              }
            />
            <BloomPanel
              config={nf.lightEffects.bloom}
              onChange={(bloom) =>
                updateNf((cur) => ({
                  ...cur,
                  lightEffects: { ...cur.lightEffects, bloom }
                }))
              }
            />
            <DiffusionPanel
              config={nf.lightEffects.diffusion}
              onChange={(diffusion) =>
                updateNf((cur) => ({
                  ...cur,
                  lightEffects: { ...cur.lightEffects, diffusion }
                }))
              }
            />
            <MistPanel
              config={nf.lightEffects.mist}
              onChange={(mist) =>
                updateNf((cur) => ({
                  ...cur,
                  lightEffects: { ...cur.lightEffects, mist }
                }))
              }
            />
            <AnamorphicStreakPanel
              config={nf.optics ?? defaultNoirOptics()}
              onChange={(optics) => updateNf((cur) => ({ ...cur, optics }))}
            />
            <LensOpticsPanel
              config={nf.optics ?? defaultNoirOptics()}
              onChange={(optics) => updateNf((cur) => ({ ...cur, optics }))}
            />
            <div className="md:col-span-2">
              <ChromaKeyPanel
                config={nf.chromaKey ?? defaultChromaKey()}
                onChange={(chromaKey) =>
                  updateNf((cur) => ({ ...cur, chromaKey }))
                }
              />
            </div>
          </div>
        )}

        {section === 'mylooks' && (
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <LookPresetManager
              currentGrade={grade}
              customLuts={customLuts}
              presets={myLooks}
              videoEl={videoEl}
              onSaveNew={(preset) => setMyLooks((prev) => [preset, ...prev])}
              onUpdateExisting={(id, nextGrade) =>
                setMyLooks((prev) =>
                  prev.map((p) =>
                    p.id === id
                      ? { ...p, grade: nextGrade, updatedAt: new Date().toISOString() }
                      : p
                  )
                )
              }
              onDuplicate={(id) =>
                setMyLooks((prev) => {
                  const orig = prev.find((p) => p.id === id)
                  if (!orig) return prev
                  const now = new Date().toISOString()
                  return [
                    {
                      ...orig,
                      id: `my-look-${Date.now().toString(36)}`,
                      name: `${orig.name} (Kopya)`,
                      createdAt: now,
                      updatedAt: now
                    },
                    ...prev
                  ]
                })
              }
              onRename={(id, newName) =>
                setMyLooks((prev) =>
                  prev.map((p) =>
                    p.id === id
                      ? { ...p, name: newName, updatedAt: new Date().toISOString() }
                      : p
                  )
                )
              }
              onDelete={(id) => setMyLooks((prev) => prev.filter((p) => p.id !== id))}
              onToggleFavorite={toggleFavorite}
              onApplyPreset={(preset) =>
                onGrade({
                  ...preset.grade,
                  noirFilm: {
                    ...cloneNoirFilmConfig(preset.grade.noirFilm),
                    activeLookId: preset.id
                  }
                })
              }
              onApplyToTimeline={onApplyToTimeline}
              onImportCubeLut={(lut) => onRegisterImportedLut?.(lut)}
            />
          </div>
        )}
      </div>
    </div>
  )
}
