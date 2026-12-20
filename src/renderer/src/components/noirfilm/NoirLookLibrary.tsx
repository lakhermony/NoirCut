import { useMemo, useState } from 'react'
import type { ColorGrade } from '../../../../shared/color'
import type { Lut3D } from '../../../../shared/lut'
import {
  applyNoirLookToGrade,
  cloneNoirFilmConfig,
  NOIR_LOOKS,
  type NoirLookCategory,
  type NoirLookDefinition,
  type NoirLookPreset
} from '../../../../shared/noirfilm'
import LookThumbnailCanvas from './LookThumbnailCanvas'

export default function NoirLookLibrary({
  grade,
  customLuts,
  customPresets,
  favoriteIds,
  videoEl,
  searchQuery,
  categoryPreset = 'ALL',
  onToggleFavorite,
  onPreviewLook,
  onApplyLook,
  onApplyLookToTimeline,
  onImportLut
}: {
  grade: ColorGrade
  customLuts: Lut3D[]
  customPresets: NoirLookPreset[]
  favoriteIds: string[]
  videoEl?: HTMLVideoElement | null
  searchQuery?: string
  categoryPreset?: 'ALL' | 'NOIR' | 'FAVORITES'
  onToggleFavorite: (id: string) => void
  onPreviewLook: (previewGrade: ColorGrade | null) => void
  onApplyLook: (nextGrade: ColorGrade) => void
  onApplyLookToTimeline?: (nextGrade: ColorGrade) => void
  onImportLut: () => void
}) {
  const [internalCategory] = useState<NoirLookCategory | 'ALL' | 'FAVORITES'>('ALL')
  const [internalSearch] = useState('')
  const effectiveSearch = searchQuery !== undefined ? searchQuery : internalSearch

  const customAsLooks = useMemo<NoirLookDefinition[]>(
    () =>
      customPresets.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category || 'Custom Looks',
        description: p.description || 'Kullanıcı tarafından oluşturulan Noir Look',
        characteristics: [
          'Özel Kayıt',
          p.grade.lutId ? '3D LUT' : 'Grading',
          p.grade.noirFilm?.filmEmulation?.enabled
            ? p.grade.noirFilm.filmEmulation.format
            : 'Renk'
        ],
        swatches: p.swatches,
        gradePatch: p.grade,
        noirFilm: p.grade.noirFilm ?? {}
      })),
    [customPresets]
  )

  const lutAsLooks = useMemo<NoirLookDefinition[]>(
    () =>
      customLuts.map((l) => ({
        id: `lut-look-${l.id}`,
        name: l.name,
        category: 'Custom Looks',
        description: l.desc || 'İçe aktarılan standart .cube 3D LUT görünümü.',
        characteristics: ['.cube 3D LUT', `${l.size}³ Grid`],
        swatches: [l.previewColors?.[0] ?? '#292E36', '#6B7280', l.previewColors?.[1] ?? '#B7E36A'],
        gradePatch: { lutId: l.id, lutIntensity: 85 },
        noirFilm: {}
      })),
    [customLuts]
  )

  const allLooks = useMemo(
    () => [...NOIR_LOOKS, ...customAsLooks, ...lutAsLooks],
    [customAsLooks, lutAsLooks]
  )

  const filtered = useMemo(() => {
    const q = effectiveSearch.trim().toLowerCase()
    return allLooks.filter((look) => {
      if (categoryPreset === 'FAVORITES' && !favoriteIds.includes(look.id)) return false
      if (categoryPreset === 'NOIR') {
        const catLow = look.category.toLowerCase()
        const nameLow = look.name.toLowerCase()
        const isNoir =
          catLow.includes('noir') ||
          catLow.includes('thriller') ||
          catLow.includes('monochrome') ||
          catLow.includes('dark') ||
          nameLow.includes('noir') ||
          nameLow.includes('shadow')
        if (!isNoir) return false
      }
      if (
        internalCategory !== 'ALL' &&
        internalCategory !== 'FAVORITES' &&
        look.category !== internalCategory
      ) {
        return false
      }
      if (!q) return true
      return (
        look.name.toLowerCase().includes(q) ||
        look.category.toLowerCase().includes(q) ||
        look.description.toLowerCase().includes(q) ||
        look.characteristics.some((c) => c.toLowerCase().includes(q))
      )
    })
  }, [allLooks, categoryPreset, internalCategory, effectiveSearch, favoriteIds])

  const buildLookGrade = (look: NoirLookDefinition): ColorGrade => {
    const customMatch = customPresets.find((p) => p.id === look.id)
    if (customMatch) {
      return {
        ...customMatch.grade,
        noirFilm: {
          ...cloneNoirFilmConfig(customMatch.grade.noirFilm),
          activeLookId: look.id,
          lookIntensity: grade.noirFilm?.lookIntensity ?? 100
        }
      }
    }
    return applyNoirLookToGrade(grade, look, grade.noirFilm?.lookIntensity ?? 100)
  }

  const activeLookId = grade.noirFilm?.activeLookId ?? null
  const displayIntensity = Math.round(grade.noirFilm?.lookIntensity ?? 80)

  return (
    <div data-testid="noirfilm-looks-library" className="flex min-h-0 flex-1 flex-col">
      {/* Geniş & Ferah Görsel Önizleme Kart Izgarası */}
      <div className="grid min-h-0 flex-1 grid-cols-2 content-start gap-3 overflow-y-auto pr-1 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
        {filtered.map((look) => {
          const isActive = activeLookId === look.id
          const isFav = favoriteIds.includes(look.id)
          const lookGrade = buildLookGrade(look)
          const isLutBased = Boolean(look.gradePatch?.lutId) || look.id.startsWith('lut-look-')

          return (
            <div
              key={look.id}
              role="button"
              tabIndex={0}
              data-testid={`noir-look-card-${look.id}`}
              onClick={() => {
                onPreviewLook(null)
                onApplyLook(lookGrade)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onPreviewLook(null)
                  onApplyLook(lookGrade)
                }
              }}
              onDoubleClick={() => {
                if (onApplyLookToTimeline) {
                  onPreviewLook(null)
                  onApplyLookToTimeline(lookGrade)
                }
              }}
              onMouseEnter={() => onPreviewLook(lookGrade)}
              onMouseLeave={() => onPreviewLook(null)}
              title={`${look.name} — ${look.description} (Tıkla: Uygula${onApplyLookToTimeline ? ' · Çift Tık: Tüm Timeline' : ''})`}
              className={`group flex cursor-pointer flex-col overflow-hidden rounded-[12px] border text-left transition-all duration-150 ${
                isActive
                  ? 'border-[var(--accent)] bg-[#1D2129] ring-1 ring-[var(--accent)]/40 shadow-[0_0_16px_var(--accent-glow)]'
                  : 'border-white/[0.08] bg-[#181B21] hover:border-white/25 hover:bg-[#1E222A]'
              }`}
            >
              {/* Sinematik 16:10 Önizleme Alanı */}
              <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#0E1014]">
                <LookThumbnailCanvas
                  grade={lookGrade}
                  customLuts={customLuts}
                  videoEl={videoEl}
                  splitPreview
                  className="transition-transform duration-300 group-hover:scale-[1.03]"
                />

                {/* Sol Üst: Format Rozeti */}
                <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[8.5px] font-semibold tracking-wide text-white/90 backdrop-blur-sm">
                  {isLutBased ? '3D LUT / .cube' : 'LOOK'}
                </span>

                {/* Sağ Üst: Favori Kalp İkonu */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onToggleFavorite(look.id)
                  }}
                  title={isFav ? 'Favorilerden çıkar' : 'Favorilere ekle'}
                  className={`absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-black/55 text-[11px] backdrop-blur-sm transition hover:scale-110 hover:bg-black/80 ${
                    isFav ? 'text-[var(--accent)]' : 'text-white/65 hover:text-white'
                  }`}
                >
                  {isFav ? '♥' : '♡'}
                </button>

                {/* Sol Alt: Yoğunluk Yüzdesi */}
                <span className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-white/90 backdrop-blur-sm">
                  {displayIntensity}%
                </span>
              </div>

              {/* Alt Tipografi: Başlık + Tek Satır Açıklama */}
              <div className="flex flex-col gap-0.5 px-2.5 py-2">
                <div className="truncate text-[11px] font-semibold text-[#F1F2EE]">
                  {look.name}
                </div>
                <div className="truncate text-[9.5px] text-[#8E95A2]">
                  {look.description}
                </div>
              </div>
            </div>
          )
        })}

        {filtered.length === 0 && (
          <div className="col-span-full flex h-36 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/10 text-[11px] text-[#9298A3]">
            <span>Arama veya kategori kriterine uygun Noir Look bulunamadı.</span>
            <button
              type="button"
              onClick={onImportLut}
              className="rounded-full bg-white/10 px-3 py-1 text-[10px] font-semibold text-white hover:bg-[var(--accent)] hover:text-[var(--accent-fg)]"
            >
              + .cube / Look İçe Aktar
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
