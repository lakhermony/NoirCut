import { useCallback, useRef, useState } from 'react'
import {
  CAMERA_PROFILES,
  COLOR_GRADE_PRESETS,
  GRADE_PRESET_CATEGORIES,
  applyGradePreset,
  defaultColorGrade,
  isNeutralGrade,
  neutralWheel,
  type CameraProfileId,
  type ColorGrade,
  type GradePresetCategory,
  type WheelValue
} from '../../../shared/color'
import { BUILTIN_LUTS, type Lut3D } from '../../../shared/lut'
import { defaultAnalogFilm, type AnalogFilmConfig } from '../../../shared/analog-film'
import type { GradeStill, TimelineClip } from '../../../shared/timeline'
import type { MediaItem } from '../../../shared/types'
import { fmtDuration } from '../lib/format'
import ColorCurvesEditor from './ColorCurvesEditor'
import { HoneycombColorWheels } from './ColorWheel'
import type { OverlayVisualLayer, VideoSlot } from '../hooks/usePlayer'
import Monitor from './Monitor'
import LookThumbnailCanvas from './noirfilm/LookThumbnailCanvas'
import NoirFilmPanel from './noirfilm/NoirFilmPanel'
import {
  LookComparisonFullscreenModal,
  type ComparisonMode
} from './noirfilm/LookComparisonViewer'
import VideoScopes, { type ScopeFrameConsumer } from './VideoScopes'

function CompactSlider({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue,
  unit = '',
  gradient,
  testId,
  onChange,
  onBeginTransaction,
  onCommitTransaction,
  onAbortTransaction
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  defaultValue: number
  unit?: string
  gradient?: string
  testId?: string
  onChange: (n: number) => void
  onBeginTransaction?: (label: string) => void
  onCommitTransaction?: () => void
  onAbortTransaction?: () => void
}) {
  const txActiveRef = useRef(false)

  const beginTx = () => {
    if (txActiveRef.current) return
    txActiveRef.current = true
    onBeginTransaction?.(`Renk: ${label}`)
  }

  const commitTx = () => {
    if (!txActiveRef.current) return
    txActiveRef.current = false
    onCommitTransaction?.()
  }

  const abortTx = () => {
    if (!txActiveRef.current) return
    txActiveRef.current = false
    onAbortTransaction?.()
  }

  const formatted =
    step < 1
      ? value > 0
        ? `+${value.toFixed(2)}`
        : value.toFixed(2)
      : value > 0 && min < 0
        ? `+${Math.round(value)}`
        : String(Math.round(value))

  // Pürüzsüz dolgu çubuğu (merkezden veya soldan var(--accent) ile dolan akıcı kanal)
  const pct = Math.max(0, Math.min(100, ((value - min) / Math.max(1e-5, max - min)) * 100))
  const zeroPct = min < 0 ? ((0 - min) / (max - min)) * 100 : 0
  const startPct = Math.min(zeroPct, pct)
  const endPct = Math.max(zeroPct, pct)

  const trackBg = gradient
    ? gradient
    : min < 0
      ? `linear-gradient(90deg, rgba(255,255,255,0.08) 0%, rgba(255,255,255,0.08) ${startPct}%, var(--accent) ${startPct}%, var(--accent) ${endPct}%, rgba(255,255,255,0.08) ${endPct}%, rgba(255,255,255,0.08) 100%)`
      : `linear-gradient(90deg, var(--accent) 0%, var(--accent) ${pct}%, rgba(255,255,255,0.08) ${pct}%, rgba(255,255,255,0.08) 100%)`

  return (
    <div className="space-y-1">
      <div
        className="flex cursor-pointer items-center justify-between text-[9.5px] text-white/65 transition-colors hover:text-white/90"
        title="Çift tıkla: varsayılana sıfırla"
        onDoubleClick={() => onChange(defaultValue)}
      >
        <span className="truncate">{label}</span>
        <div className="flex items-center gap-1">
          <span className="font-mono text-[9px] text-[var(--accent)]">
            {formatted}
            {unit}
          </span>
          <button
            type="button"
            onClick={() => onChange(defaultValue)}
            disabled={Math.abs(value - defaultValue) <= 0.005}
            title="Sıfırla"
            className="flex h-3.5 w-3.5 items-center justify-center rounded-full text-[9px] text-[var(--text-muted)] transition-all duration-200 hover:bg-white/10 hover:text-white disabled:opacity-20"
          >
            ↺
          </button>
        </div>
      </div>
      <input
        data-testid={testId}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onPointerDown={beginTx}
        onPointerUp={commitTx}
        onPointerCancel={commitTx}
        onBlur={commitTx}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && txActiveRef.current) {
            e.preventDefault()
            abortTx()
          }
        }}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full"
        style={{ background: trackBg }}
      />
    </div>
  )
}

export default function GradeWorkspace({
  media,
  mediaItems,
  mediaMap,
  v1Clips,
  activeClip,
  overlayLayers = [],
  registerOverlayVideoEl,
  registerVideoBufferEl,
  selectedClipId,
  onSelectClip,
  onImportMedia,
  videoProps,
  videoRef,
  error,
  playing,
  time,
  timeRef,
  subscribeTime,
  duration,
  onToggle,
  onSeek,
  onScrubStart,
  onScrubEnd,
  onDropMedia,
  grade,
  onGrade,
  activeLut,
  customLuts,
  onImportLut,
  onAutoWhiteBalance,
  wbPickerActive,
  onToggleWbPicker,
  onPickWbRgb,
  onCancelWbPicker,
  stills = [],
  onGrabStill,
  onCopyGrade,
  onPasteGrade,
  hasCopiedGrade = false,
  onApplyStill,
  onDeleteStill,
  onApplyGradeToTimeline,
  onRegisterImportedLut,
  onBeginTransaction,
  onCommitTransaction,
  onAbortTransaction
}: {
  media: MediaItem | null
  mediaItems: MediaItem[]
  mediaMap: Map<string, MediaItem>
  v1Clips: TimelineClip[]
  activeClip: TimelineClip | null
  overlayLayers?: OverlayVisualLayer[]
  registerOverlayVideoEl?: (clipId: string, el: HTMLVideoElement | null) => void
  registerVideoBufferEl?: (slot: VideoSlot, el: HTMLVideoElement | null) => void
  selectedClipId: string | null
  onSelectClip: (clipId: string, seekTime?: number) => void
  onImportMedia: () => void
  videoProps: React.VideoHTMLAttributes<HTMLVideoElement>
  videoRef: React.MutableRefObject<HTMLVideoElement | null>
  error: string | null
  playing: boolean
  time: number
  timeRef?: React.MutableRefObject<number>
  subscribeTime?: (cb: (t: number) => void) => () => void
  duration: number
  onToggle: () => void
  onSeek: (t: number) => void
  onScrubStart: () => void
  onScrubEnd: () => void
  onDropMedia: (id: string) => void
  grade: ColorGrade
  onGrade: (g: ColorGrade) => void
  activeLut: Lut3D | null
  customLuts: Lut3D[]
  onImportLut: () => void
  onAutoWhiteBalance: () => void
  wbPickerActive: boolean
  onToggleWbPicker: () => void
  onPickWbRgb: (r01: number, g01: number, b01: number) => void
  onCancelWbPicker: () => void
  stills?: GradeStill[]
  onGrabStill?: () => void
  onCopyGrade?: () => void
  onPasteGrade?: () => void
  hasCopiedGrade?: boolean
  onApplyStill?: (still: GradeStill) => void
  onDeleteStill?: (id: string) => void
  onApplyGradeToTimeline?: (g: ColorGrade) => void
  onRegisterImportedLut?: (lut: Lut3D) => void
  onBeginTransaction?: (label: string) => void
  onCommitTransaction?: () => void
  onAbortTransaction?: () => void
}) {
  const setWheel = (k: 'lift' | 'gamma' | 'gain' | 'offset') => (v: WheelValue) =>
    onGrade({ ...grade, [k]: v })

  const [studioMode, setStudioMode] = useState<'standard' | 'noirfilm' | 'lut-library'>('standard')
  const [lutLibraryType, setLutLibraryType] = useState<'all' | 'presets' | 'luts'>('all')
  const [presetCategory, setPresetCategory] = useState<GradePresetCategory | 'ALL' | 'CUSTOM'>('ALL')
  const [lutSearch, setLutSearch] = useState('')
  const [activePresetId, setActivePresetId] = useState<string | null>(null)
  const [previewGrade, setPreviewGrade] = useState<ColorGrade | null>(null)
  const [compareMode, setCompareMode] = useState<ComparisonMode>('none')
  const [compareWipe, setCompareWipe] = useState(50)
  const [fullscreenCompareOpen, setFullscreenCompareOpen] = useState(false)
  const [stillsCollapsed, setStillsCollapsed] = useState(false)
  const [lutFavoriteIds, setLutFavoriteIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('noircut.lut.favorites.v1')
      return raw ? (JSON.parse(raw) as string[]) : []
    } catch {
      return []
    }
  })

  const toggleLutFavorite = (id: string) => {
    setLutFavoriteIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
      try {
        localStorage.setItem('noircut.lut.favorites.v1', JSON.stringify(next))
      } catch {
        // yoksay
      }
      return next
    })
  }

  const displayGrade = previewGrade ?? grade
  const allLuts = [...BUILTIN_LUTS, ...customLuts]
  const effectiveLut = displayGrade.lutId
    ? (allLuts.find((l) => l.id === displayGrade.lutId) ?? activeLut)
    : activeLut
  const wbDirty = Math.abs(grade.temperature) > 0.01 || Math.abs(grade.tint) > 0.01
  const lutPct = Math.max(0, Math.min(100, grade.lutIntensity))

  // Monitor WebGL2 işlenmiş karesini React re-render olmadan doğrudan VideoScopes'a aktar
  const scopeFrameConsumerRef = useRef<ScopeFrameConsumer | null>(null)
  const registerScopeFrameConsumer = useCallback((cb: ScopeFrameConsumer | null) => {
    scopeFrameConsumerRef.current = cb
  }, [])
  const handleMonitorWebGLFrame = useCallback<ScopeFrameConsumer>((canvas, meta) => {
    scopeFrameConsumerRef.current?.(canvas, meta)
  }, [])

  const sliderTxProps = {
    onBeginTransaction,
    onCommitTransaction,
    onAbortTransaction
  }

  return (
    <div
      data-testid="grade-studio-workspace"
      className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden"
    >
      {/* 1. ÜST / ORTA ALAN: Genişletilmiş Program Monitörü + Sağda Altıgen Petek (Lift / Gamma / Gain / Offset) */}
      <div className="flex min-h-0 flex-1 gap-3 overflow-hidden">
        <Monitor
          media={media}
          activeClip={activeClip}
          overlayLayers={overlayLayers}
          registerOverlayVideoEl={registerOverlayVideoEl}
          registerVideoBufferEl={registerVideoBufferEl}
          videoProps={videoProps}
          videoRef={videoRef}
          error={error}
          playing={playing}
          time={time}
          timeRef={timeRef}
          subscribeTime={subscribeTime}
          duration={duration}
          onToggle={onToggle}
          onSeek={onSeek}
          onScrubStart={onScrubStart}
          onScrubEnd={onScrubEnd}
          onDropMedia={onDropMedia}
          grade={displayGrade}
          activeLut={effectiveLut}
          compareMode={compareMode}
          externalWipe={compareWipe}
          onWipeChange={setCompareWipe}
          forceWebGL={true}
          onWebGLFrameRendered={handleMonitorWebGLFrame}
          wbPickerActive={wbPickerActive}
          onPickWbRgb={onPickWbRgb}
          onCancelWbPicker={onCancelWbPicker}
          onGrabStill={onGrabStill}
          onCopyGrade={onCopyGrade}
          onPasteGrade={onPasteGrade}
          hasCopiedGrade={hasCopiedGrade}
        />

        {/* SAĞ ÜST PANEL: Birbirine Kenetlenen Altıgen Petek (Honeycomb) Lift / Gamma / Gain + Offset */}
        <aside
          data-testid="honeycomb-wheels-panel"
          className="glass flex h-full w-[348px] shrink-0 flex-col justify-between overflow-y-auto p-3.5"
        >
          <div className="mb-1.5 flex items-center justify-between">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)] " />
              <span className="panel-title truncate !text-[#E4E4E7]/90">
                Lift · Gamma · Gain · Offset
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="primary-grade-bypass-btn"
                onClick={() => onGrade({ ...grade, primaryBypass: !grade.primaryBypass })}
                title="Primary Grade + 3D LUT A/B Bypass"
                className={`rounded-full px-2 py-0.5 font-mono text-[8.5px] font-semibold transition ${
                  grade.primaryBypass
                    ? 'bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/45'
                    : 'bg-white/5 text-white/65 hover:bg-white/10 hover:text-white'
                }`}
              >
                {grade.primaryBypass ? 'BYPASS AÇIK' : 'A/B BYPASS'}
              </button>
              <button
                type="button"
                data-testid="grade-reset-btn"
              onClick={() => onGrade(defaultColorGrade())}
              title="Tüm renk ve LUT ayarlarını sıfırla"
              className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[9px] font-medium text-white/80 transition-all duration-200 hover:bg-white/[0.12] hover:text-white active:scale-95"
            >
              Tümünü Sıfırla
            </button>
            </div>
          </div>

          {activeClip && (
            <div className="mb-1 flex items-center justify-between rounded-full bg-black/30 px-3 py-1 font-mono text-[9px]">
              <span className="text-white/45">AKTİF KLİP:</span>
              <span className="max-w-[190px] truncate text-[var(--accent)]">{activeClip.name}</span>
            </div>
          )}

          <div className="flex flex-1 items-center justify-center">
            <div className="w-full">
              <HoneycombColorWheels
                lift={grade.lift}
                gamma={grade.gamma}
                gain={grade.gain}
                offset={grade.offset ?? neutralWheel()}
                onLift={setWheel('lift')}
                onGamma={setWheel('gamma')}
                onGain={setWheel('gain')}
                onOffset={setWheel('offset')}
                onBeginTransaction={onBeginTransaction}
                onCommitTransaction={onCommitTransaction}
                onAbortTransaction={onAbortTransaction}
              />
            </div>
          </div>
        </aside>
      </div>

      {/* GRADE STÜDYO MOD SEÇİCİ: Color Deck & Scopes · NoirFilm Studio · LUT Kütüphanesi */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-1">
        <div
          data-testid="grade-mode-switcher"
          className="inline-flex items-center gap-1 rounded-full border border-[color:var(--border-subtle)] bg-[var(--bg-panel)] p-0.5"
        >
          <button
            type="button"
            data-testid="grade-mode-standard-btn"
            onClick={() => {
              setPreviewGrade(null)
              setStudioMode('standard')
            }}
            className={`rounded-full px-3.5 py-1 text-[10px] font-semibold tracking-wider transition-all duration-150 ${
              studioMode === 'standard'
                ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-[0_0_10px_var(--accent-glow)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            COLOR DECK & SCOPES
          </button>
          <button
            type="button"
            data-testid="grade-mode-noirfilm-btn"
            onClick={() => setStudioMode('noirfilm')}
            className={`flex items-center gap-1.5 rounded-full px-3.5 py-1 text-[10px] font-semibold tracking-wider transition-all duration-150 ${
              studioMode === 'noirfilm'
                ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-[0_0_12px_var(--accent-glow)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                studioMode === 'noirfilm' ? 'bg-[var(--accent-fg)]' : 'bg-[var(--accent)]'
              }`}
            />
            NOIRFILM STUDIO
          </button>
          <button
            type="button"
            data-testid="grade-mode-luts-btn"
            onClick={() => {
              setPreviewGrade(null)
              setStudioMode('lut-library')
            }}
            className={`flex items-center gap-1.5 rounded-full px-3.5 py-1 text-[10px] font-semibold tracking-wider transition-all duration-150 ${
              studioMode === 'lut-library'
                ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-[0_0_12px_var(--accent-glow)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                studioMode === 'lut-library' ? 'bg-[var(--accent-fg)]' : 'bg-[var(--accent)]'
              }`}
            />
            LUT KÜTÜPHANESİ
          </button>
        </div>

        {/* Split-Screen Referans Karşılaştırma Modları */}
        <div
          data-testid="grade-compare-switcher"
          className="hidden items-center gap-1 rounded-full border border-[color:var(--border-subtle)] bg-[var(--bg-panel)] p-0.5 lg:inline-flex"
        >
          {(
            [
              ['none', 'Karşılaştırma: Kapalı'],
              ['v-wipe', 'Dikey Wipe'],
              ['h-wipe', 'Yatay Wipe'],
              ['side-by-side', 'Yan Yana']
            ] as Array<[ComparisonMode, string]>
          ).map(([mId, mLbl]) => (
            <button
              key={mId}
              type="button"
              onClick={() => setCompareMode(mId)}
              className={`rounded-full px-2.5 py-0.5 text-[9.5px] font-semibold transition ${
                compareMode === mId
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'text-[var(--text-muted)] hover:text-white'
              }`}
            >
              {mLbl}
            </button>
          ))}
        </div>

        <span className="truncate text-[9.5px] text-[var(--text-muted)]">
          {studioMode === 'noirfilm'
            ? 'NoirFilm · Sinematik Look, Dijital Film Emülasyonu, Doku & Işık Laboratuvarı'
            : studioMode === 'lut-library'
              ? `Geniş Galeri · ${COLOR_GRADE_PRESETS.length} Renk Şablonu · ${allLuts.length} 3D LUT & .cube İçeri Aktarma`
              : 'Birincil Renk Düzeltme & WB · Canlı Skoplar · RGB & HSL Eğriler'}
        </span>
      </div>

      {studioMode === 'noirfilm' ? (
        <div className="flex h-[352px] shrink-0 overflow-hidden">
          <NoirFilmPanel
            grade={grade}
            customLuts={customLuts}
            videoEl={videoRef.current}
            compareMode={compareMode}
            wipePercent={compareWipe}
            onGrade={onGrade}
            onPreviewGrade={setPreviewGrade}
            onApplyToTimeline={onApplyGradeToTimeline}
            onImportLut={onImportLut}
            onRegisterImportedLut={onRegisterImportedLut}
            onCompareMode={setCompareMode}
            onWipePercent={setCompareWipe}
            onOpenFullscreenCompare={() => setFullscreenCompareOpen(true)}
          />
        </div>
      ) : studioMode === 'lut-library' ? (
        /* GENİŞ EKRAN LUT KÜTÜPHANESİ & ŞABLON GALERİSİ */
        <section
          data-testid="lut-library-panel"
          className="flex h-[352px] shrink-0 flex-col gap-2.5 overflow-hidden rounded-[16px] border border-white/[0.07] bg-[#121316]/95 p-3.5"
        >
          {/* Üst Kontrol ve Filtre Barı */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Sol: Kategori Filtre Hapları */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="grade-cat-ALL"
                onClick={() => setPresetCategory('ALL')}
                className={`rounded-full px-3 py-1 text-[10px] font-semibold transition ${
                  presetCategory === 'ALL'
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-[0_0_10px_var(--accent-glow)]'
                    : 'bg-white/[0.05] text-[#9BA1AE] hover:bg-white/[0.1] hover:text-white'
                }`}
              >
                Tümü
              </button>
              {GRADE_PRESET_CATEGORIES.map((cat) => {
                const shortLabel =
                  cat === 'Psikolojik Gerilim & Korku'
                    ? 'Gerilim & Korku'
                    : cat === 'Neo-Noir & Gece Atmosferi'
                      ? 'Neo-Noir & Gece'
                      : cat === '35mm Film Stokları'
                        ? '35mm Film'
                        : 'Stüdyo'
                return (
                  <button
                    key={cat}
                    type="button"
                    data-testid={`grade-cat-${cat}`}
                    onClick={() => setPresetCategory(cat)}
                    title={cat}
                    className={`rounded-full px-3 py-1 text-[10px] font-semibold transition ${
                      presetCategory === cat
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-[0_0_10px_var(--accent-glow)]'
                        : 'bg-white/[0.05] text-[#9BA1AE] hover:bg-white/[0.1] hover:text-white'
                    }`}
                  >
                    {shortLabel}
                  </button>
                )
              })}
              <button
                type="button"
                data-testid="grade-cat-CUSTOM"
                onClick={() => setPresetCategory('CUSTOM')}
                className={`rounded-full px-3 py-1 text-[10px] font-semibold transition ${
                  presetCategory === 'CUSTOM'
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-[0_0_10px_var(--accent-glow)]'
                    : 'bg-white/[0.05] text-[#9BA1AE] hover:bg-white/[0.1] hover:text-white'
                }`}
              >
                Özel .cube ({customLuts.length})
              </button>
            </div>

            {/* Sağ: Arama + Tür Seçimi + + .cube Yükle */}
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                data-testid="lut-search-input"
                value={lutSearch}
                onChange={(e) => setLutSearch(e.target.value)}
                placeholder="LUT veya şablon ara..."
                className="h-7 w-44 rounded-full border border-white/[0.1] bg-[#181B21] px-3 text-[10.5px] text-white placeholder:text-[#7B8291] outline-none transition focus:border-[var(--accent)]"
              />

              <div className="flex items-center gap-0.5 rounded-full border border-white/[0.07] bg-[#181B21] p-0.5">
                {(
                  [
                    ['all', 'Hepsi'],
                    ['presets', 'Şablonlar'],
                    ['luts', '3D LUT']
                  ] as const
                ).map(([tId, tLbl]) => (
                  <button
                    key={tId}
                    type="button"
                    data-testid={`grade-tab-${tId}`}
                    onClick={() => setLutLibraryType(tId)}
                    className={`rounded-full px-2.5 py-0.5 text-[9.5px] font-semibold transition ${
                      lutLibraryType === tId
                        ? 'bg-white/[0.14] text-white'
                        : 'text-[#8E95A2] hover:text-white'
                    }`}
                  >
                    {tLbl}
                  </button>
                ))}
              </div>

              <button
                type="button"
                data-testid="import-lut-btn"
                onClick={onImportLut}
                title="Bilgisayardan .cube 3D LUT içe aktar"
                className="h-7 rounded-full bg-[var(--accent)] px-3.5 text-[10px] font-bold text-[var(--accent-fg)] shadow-[0_2px_10px_var(--accent-glow)] transition hover:brightness-110 active:scale-95"
              >
                + .cube Yükle
              </button>
            </div>
          </div>

          {/* 4 Yan Yana Minimalist Kaydırıcı Satırı */}
          <div className="grid shrink-0 grid-cols-2 gap-2.5 lg:grid-cols-4">
            <div className="flex flex-col gap-1.5 rounded-[11px] border border-white/[0.06] bg-[#181B21] px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[9.5px] font-semibold text-[#9BA1AE]">
                  LUT Yoğunluğu
                </span>
                <span className="font-mono text-[10px] font-bold text-[#F1F2EE]">
                  {Math.round(grade.lutIntensity)}%
                </span>
              </div>
              <input
                data-testid="lut-intensity-slider"
                type="range"
                min={0}
                max={100}
                step={1}
                disabled={!grade.lutId}
                value={grade.lutIntensity}
                onChange={(e) => onGrade({ ...grade, lutIntensity: parseFloat(e.target.value) })}
                className="h-1.5 w-full cursor-pointer appearance-none rounded-full outline-none disabled:opacity-35"
                style={{
                  background: `linear-gradient(90deg, var(--accent) 0%, var(--accent) ${lutPct}%, rgba(255,255,255,0.12) ${lutPct}%, rgba(255,255,255,0.12) 100%)`
                }}
              />
            </div>

            <div className="flex flex-col gap-1.5 rounded-[11px] border border-white/[0.06] bg-[#181B21] px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[9.5px] font-semibold text-[#9BA1AE]">
                  Film Grain (35mm)
                </span>
                <span className="font-mono text-[10px] font-bold text-[#F1F2EE]">
                  {Math.round(grade.filmGrain ?? 0)}%
                </span>
              </div>
              <input
                data-testid="grade-film-grain-slider"
                type="range"
                min={0}
                max={100}
                step={1}
                value={grade.filmGrain ?? 0}
                onChange={(e) => onGrade({ ...grade, filmGrain: parseFloat(e.target.value) })}
                className="h-1.5 w-full cursor-pointer appearance-none rounded-full outline-none"
                style={{
                  background: `linear-gradient(90deg, var(--accent) 0%, var(--accent) ${grade.filmGrain ?? 0}%, rgba(255,255,255,0.12) ${grade.filmGrain ?? 0}%, rgba(255,255,255,0.12) 100%)`
                }}
              />
            </div>

            <div className="flex flex-col gap-1.5 rounded-[11px] border border-white/[0.06] bg-[#181B21] px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[9.5px] font-semibold text-[#9BA1AE]">
                  Halation
                </span>
                <span className="font-mono text-[10px] font-bold text-[#F1F2EE]">
                  {Math.round(grade.halation ?? 0)}%
                </span>
              </div>
              <input
                data-testid="grade-halation-slider"
                type="range"
                min={0}
                max={100}
                step={1}
                value={grade.halation ?? 0}
                onChange={(e) => onGrade({ ...grade, halation: parseFloat(e.target.value) })}
                className="h-1.5 w-full cursor-pointer appearance-none rounded-full outline-none"
                style={{
                  background: `linear-gradient(90deg, var(--accent) 0%, var(--accent) ${grade.halation ?? 0}%, rgba(255,255,255,0.12) ${grade.halation ?? 0}%, rgba(255,255,255,0.12) 100%)`
                }}
              />
            </div>

            <div className="flex flex-col gap-1.5 rounded-[11px] border border-white/[0.06] bg-[#181B21] px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[9.5px] font-semibold text-[#9BA1AE]">
                  Mist / Diffusion
                </span>
                <span className="font-mono text-[10px] font-bold text-[#F1F2EE]">
                  {Math.round(grade.mist ?? 0)}%
                </span>
              </div>
              <input
                data-testid="grade-mist-slider"
                type="range"
                min={0}
                max={100}
                step={1}
                value={grade.mist ?? 0}
                onChange={(e) => onGrade({ ...grade, mist: parseFloat(e.target.value) })}
                className="h-1.5 w-full cursor-pointer appearance-none rounded-full outline-none"
                style={{
                  background: `linear-gradient(90deg, var(--accent) 0%, var(--accent) ${grade.mist ?? 0}%, rgba(255,255,255,0.12) ${grade.mist ?? 0}%, rgba(255,255,255,0.12) 100%)`
                }}
              />
            </div>
          </div>

          {/* Geniş Görsel Önizlemeli LUT & Şablon Kartları Izgarası */}
          <div
            data-testid="grade-presets-grid"
            className="grid min-h-0 flex-1 grid-cols-2 content-start gap-3 overflow-y-auto pr-1 sm:grid-cols-3 md:grid-cols-5 xl:grid-cols-7"
          >
            {/* Bypass / Sıfır Kartı */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => {
                setActivePresetId(null)
                onGrade({ ...grade, lutId: null })
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  setActivePresetId(null)
                  onGrade({ ...grade, lutId: null })
                }
              }}
              className={`group flex cursor-pointer flex-col overflow-hidden rounded-[12px] border text-left transition-all duration-150 ${
                grade.lutId === null && activePresetId === null
                  ? 'border-[var(--accent)] bg-[#1D2129] ring-1 ring-[var(--accent)]/40 shadow-[0_0_14px_var(--accent-glow)]'
                  : 'border-white/[0.08] bg-[#181B21] hover:border-white/25 hover:bg-[#1E222A]'
              }`}
            >
              <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#0E1014]">
                <LookThumbnailCanvas
                  grade={defaultColorGrade()}
                  customLuts={customLuts}
                  videoEl={videoRef.current}
                  isBypass
                  splitPreview={false}
                  className="transition-transform duration-300 group-hover:scale-[1.03]"
                />
                <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[8px] font-bold tracking-wide text-white/90 backdrop-blur-sm">
                  BYPASS / SIFIR
                </span>
              </div>
              <div className="flex flex-col gap-0.5 px-2.5 py-2">
                <div className="truncate text-[11px] font-semibold text-[#F1F2EE]">
                  BYPASS / SIFIR
                </div>
                <div className="truncate text-[9px] text-[#8E95A2]">
                  Orijinal ham görüntü · 3D LUT kapalı
                </div>
              </div>
            </div>

            {/* Hazır Renk Şablonları */}
            {lutLibraryType !== 'luts' &&
              presetCategory !== 'CUSTOM' &&
              COLOR_GRADE_PRESETS.filter((p) => {
                const catOk = presetCategory === 'ALL' || p.category === presetCategory
                const q = lutSearch.trim().toLowerCase()
                const searchOk =
                  !q ||
                  p.name.toLowerCase().includes(q) ||
                  p.desc.toLowerCase().includes(q) ||
                  p.category.toLowerCase().includes(q)
                return catOk && searchOk
              }).map((preset) => {
                const isActive = activePresetId === preset.id
                const favKey = `preset:${preset.id}`
                const isFav = lutFavoriteIds.includes(favKey)
                const presetGrade = applyGradePreset(preset, grade.cameraProfile)
                return (
                  <div
                    key={`preset-${preset.id}`}
                    role="button"
                    tabIndex={0}
                    data-testid={`grade-preset-${preset.id}`}
                    onClick={() => {
                      setActivePresetId(preset.id)
                      onGrade(presetGrade)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setActivePresetId(preset.id)
                        onGrade(presetGrade)
                      }
                    }}
                    title={`${preset.category} · ${preset.desc}`}
                    className={`group flex cursor-pointer flex-col overflow-hidden rounded-[12px] border text-left transition-all duration-150 ${
                      isActive
                        ? 'border-[var(--accent)] bg-[#1D2129] ring-1 ring-[var(--accent)]/40 shadow-[0_0_14px_var(--accent-glow)]'
                        : 'border-white/[0.08] bg-[#181B21] hover:border-white/25 hover:bg-[#1E222A]'
                    }`}
                  >
                    <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#0E1014]">
                      <LookThumbnailCanvas
                        grade={presetGrade}
                        customLuts={customLuts}
                        videoEl={videoRef.current}
                        splitPreview
                        className="transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                      <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[8px] font-bold tracking-wide text-[var(--accent)] backdrop-blur-sm">
                        ŞABLON
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          toggleLutFavorite(favKey)
                        }}
                        title={isFav ? 'Favorilerden çıkar' : 'Favorilere ekle'}
                        className={`absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-black/55 text-[10px] backdrop-blur-sm transition hover:scale-110 ${
                          isFav ? 'text-[var(--accent)]' : 'text-white/65 hover:text-white'
                        }`}
                      >
                        {isFav ? '♥' : '♡'}
                      </button>
                      <span className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[8.5px] font-semibold text-white/90 backdrop-blur-sm">
                        {Math.round(presetGrade.lutIntensity ?? 85)}%
                      </span>
                    </div>
                    <div className="flex flex-col gap-0.5 px-2.5 py-2">
                      <div className="truncate text-[11px] font-semibold text-[#F1F2EE]">
                        {preset.name}
                      </div>
                      <div className="truncate text-[9px] text-[#8E95A2]">
                        Şablon | {preset.tag}
                      </div>
                    </div>
                  </div>
                )
              })}

            {/* Dahili ve Özel .cube 3D LUT'lar */}
            {lutLibraryType !== 'presets' &&
              allLuts
                .filter((l) => {
                  const catOk =
                    presetCategory === 'CUSTOM'
                      ? !l.isBuiltIn
                      : presetCategory === 'ALL' || l.category === presetCategory
                  const q = lutSearch.trim().toLowerCase()
                  const searchOk =
                    !q ||
                    l.name.toLowerCase().includes(q) ||
                    (l.desc ?? '').toLowerCase().includes(q) ||
                    (l.category ?? '').toLowerCase().includes(q)
                  return catOk && searchOk
                })
                .map((l) => {
                  const isSelected = grade.lutId === l.id
                  const favKey = `lut:${l.id}`
                  const isFav = lutFavoriteIds.includes(favKey)
                  const lutPreviewGrade: ColorGrade = {
                    ...defaultColorGrade(),
                    lutId: l.id,
                    lutIntensity: Math.round(grade.lutIntensity || 85)
                  }
                  return (
                    <div
                      key={`lut-${l.id}`}
                      role="button"
                      tabIndex={0}
                      data-testid={`lut-card-${l.id}`}
                      onClick={() => {
                        setActivePresetId(null)
                        onGrade({ ...grade, lutId: l.id })
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          setActivePresetId(null)
                          onGrade({ ...grade, lutId: l.id })
                        }
                      }}
                      title={l.desc ? `${l.name} — ${l.desc}` : l.name}
                      className={`group flex cursor-pointer flex-col overflow-hidden rounded-[12px] border text-left transition-all duration-150 ${
                        isSelected
                          ? 'border-[var(--accent)] bg-[#1D2129] ring-1 ring-[var(--accent)]/40 shadow-[0_0_14px_var(--accent-glow)]'
                          : 'border-white/[0.08] bg-[#181B21] hover:border-white/25 hover:bg-[#1E222A]'
                      }`}
                    >
                      <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#0E1014]">
                        <LookThumbnailCanvas
                          grade={lutPreviewGrade}
                          customLuts={customLuts}
                          videoEl={videoRef.current}
                          splitPreview
                          className="transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                        <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[8px] font-bold tracking-wide text-white/90 backdrop-blur-sm">
                          {!l.isBuiltIn ? '.CUBE' : '3D LUT'}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            toggleLutFavorite(favKey)
                          }}
                          title={isFav ? 'Favorilerden çıkar' : 'Favorilere ekle'}
                          className={`absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-black/55 text-[10px] backdrop-blur-sm transition hover:scale-110 ${
                            isFav ? 'text-[var(--accent)]' : 'text-white/65 hover:text-white'
                          }`}
                        >
                          {isFav ? '♥' : '♡'}
                        </button>
                        <span className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[8.5px] font-semibold text-white/90 backdrop-blur-sm">
                          {Math.round(grade.lutIntensity || 85)}%
                        </span>
                      </div>
                      <div className="flex flex-col gap-0.5 px-2.5 py-2">
                        <div className="truncate text-[11px] font-semibold text-[#F1F2EE]">
                          {l.name}
                        </div>
                        <div className="truncate text-[9px] text-[#8E95A2]">
                          .cube | 3D LUT
                        </div>
                      </div>
                    </div>
                  )
                })}
          </div>
        </section>
      ) : (
        /* 2. COLOR DECK & SCOPES — 3 Geniş & Ferah Bloklu Düzen (4 + 4 + 4 Sütun) */
        <div
          data-testid="color-deck"
          className="glass grid h-[278px] shrink-0 grid-cols-12 gap-3 overflow-hidden p-3"
        >
        {/* 1. BLOK (SOL): Temel Ayarlar & WB */}
        <section className="soft-card col-span-4 flex flex-col justify-between overflow-y-auto p-3.5">
          {/* Kamera Profili (Input LUT / CST: Log → Rec.709) */}
          <div className="mb-2 flex items-center justify-between gap-2 rounded-full bg-white/[0.04] py-1 pl-3 pr-1.5">
            <span className="text-[9px] font-semibold tracking-wider text-white/55">KAMERA PROFİLİ</span>
            <select
              data-testid="camera-profile-select"
              value={grade.cameraProfile ?? 'rec709'}
              onChange={(e) =>
                onGrade({ ...grade, cameraProfile: e.target.value as CameraProfileId })
              }
              title="Düz (flat/log) çekimi tek tıkla Rec.709'a dönüştürür"
              className="max-w-[140px] cursor-pointer rounded-full bg-white/[0.08] px-2 py-0.5 text-[9.5px] text-white outline-none transition-all duration-200 hover:bg-white/[0.14]"
            >
              {CAMERA_PROFILES.map((p) => (
                <option key={p.id} value={p.id} className="bg-[#18181b] text-white">
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="mb-1.5 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] " />
              <span className="panel-title !text-[#E4E4E7]/90">Temel Ayarlar & WB</span>
            </div>
            <button
              type="button"
              data-testid="wb-reset-btn"
              disabled={!wbDirty}
              onClick={() => onGrade({ ...grade, temperature: 0, tint: 0 })}
              className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[8.5px] font-medium text-white/75 transition-all duration-200 hover:bg-white/[0.12] hover:text-white disabled:opacity-25"
            >
              WB Sıfırla
            </button>
          </div>

          {/* Auto WB + Eyedropper yumuşak hap (pill) butonları */}
          <div className="mb-2 flex items-center gap-2">
            <button
              type="button"
              data-testid="auto-wb-btn"
              onClick={onAutoWhiteBalance}
              title="Aktif kareyi analiz ederek Sıcaklık ve Ton değerlerini otomatik kalibre et"
              className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1 text-[9.5px] font-semibold text-[#E4E4E7] transition-all duration-200 hover:bg-white/[0.12] hover:text-white  active:scale-95"
            >
              <svg
                viewBox="0 0 16 16"
                className="h-3 w-3 fill-current text-[var(--accent)]"
                aria-hidden="true"
              >
                <path d="M7.5 1.5l1.1 2.9 2.9 1.1-2.9 1.1-1.1 2.9-1.1-2.9-2.9-1.1 2.9-1.1 1.1-2.9zm5 7l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6.6-1.6zm-9 1l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5.5-1.3z" />
              </svg>
              <span>Auto WB</span>
            </button>

            <button
              type="button"
              data-testid="wb-picker-btn"
              onClick={onToggleWbPicker}
              title="Damlalık Seçici: Monitörde beyaz veya nötr gri bir noktaya tıklayın"
              className={`flex items-center justify-center gap-1.5 rounded-full px-3 py-1 text-[9.5px] font-semibold transition-all duration-200 active:scale-95 ${
                wbPickerActive
                  ? 'bg-[var(--accent)]/25 text-white ring-1 ring-[var(--accent)]/60 '
                  : 'bg-white/[0.06] text-[#E4E4E7]/85 hover:bg-white/[0.12] hover:text-white'
              }`}
            >
              <span>{wbPickerActive ? 'Seçiliyor…' : 'Damlalık'}</span>
            </button>
          </div>

          {/* 2 sütunlu pürüzsüz kaydırıcı ızgarası */}
          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
            <CompactSlider
              {...sliderTxProps}
              label="Sıcaklık (Temp)"
              testId="wb-temperature-slider"
              value={grade.temperature}
              min={-100}
              max={100}
              step={1}
              defaultValue={0}
              gradient="linear-gradient(90deg, rgba(56,189,248,0.65) 0%, rgba(255,255,255,0.12) 50%, rgba(245,158,11,0.75) 100%)"
              onChange={(temperature) => onGrade({ ...grade, temperature })}
            />
            <CompactSlider
              {...sliderTxProps}
              label="Ton (Tint)"
              testId="wb-tint-slider"
              value={grade.tint}
              min={-100}
              max={100}
              step={1}
              defaultValue={0}
              gradient="linear-gradient(90deg, rgba(34,197,94,0.65) 0%, rgba(255,255,255,0.12) 50%, rgba(236,72,153,0.75) 100%)"
              onChange={(tint) => onGrade({ ...grade, tint })}
            />
            <CompactSlider
              {...sliderTxProps}
              label="Pozlama (EV)"
              value={grade.exposure}
              min={-2}
              max={2}
              step={0.05}
              defaultValue={0}
              unit=" EV"
              onChange={(exposure) => onGrade({ ...grade, exposure })}
            />
            <CompactSlider
              {...sliderTxProps}
              label="Kontrast"
              value={grade.contrast}
              min={-100}
              max={100}
              step={1}
              defaultValue={0}
              onChange={(contrast) => onGrade({ ...grade, contrast })}
            />
            <CompactSlider
              {...sliderTxProps}
              label="Parlak (High)"
              testId="grade-highlights-slider"
              value={grade.highlights ?? 0}
              min={-100}
              max={100}
              step={1}
              defaultValue={0}
              onChange={(highlights) => onGrade({ ...grade, highlights })}
            />
            <CompactSlider
              {...sliderTxProps}
              label="Gölgeler (Shad)"
              testId="grade-shadows-slider"
              value={grade.shadows ?? 0}
              min={-100}
              max={100}
              step={1}
              defaultValue={0}
              onChange={(shadows) => onGrade({ ...grade, shadows })}
            />
            <CompactSlider
              {...sliderTxProps}
              label="Vibrance (Canlılık)"
              testId="grade-vibrance-slider"
              value={grade.vibrance ?? 0}
              min={-100}
              max={100}
              step={1}
              defaultValue={0}
              onChange={(vibrance) => onGrade({ ...grade, vibrance })}
            />
            <CompactSlider
              {...sliderTxProps}
              label="Doygunluk (Sat)"
              value={grade.saturation}
              min={0}
              max={200}
              step={1}
              defaultValue={100}
              unit="%"
              onChange={(saturation) => onGrade({ ...grade, saturation })}
            />
          </div>

          <div className="mt-1">
            <CompactSlider
              {...sliderTxProps}
              label="Optik Vignette (Köşe Karartma)"
              testId="grade-vignette-slider"
              value={grade.vignette ?? 0}
              min={0}
              max={100}
              step={1}
              defaultValue={0}
              unit="%"
              onChange={(vignette) => onGrade({ ...grade, vignette })}
            />
          </div>

          {/* Analog Film Pass: Physical Halation & Luminance-Aware Film Grain (WebGL2 FBO) */}
          {(() => {
            const analog: AnalogFilmConfig = grade.analog ?? defaultAnalogFilm()
            const patchAnalog = (patch: Partial<AnalogFilmConfig>) =>
              onGrade({ ...grade, analog: { ...analog, ...patch, enabled: patch.enabled ?? true } })
            return (
              <div
                data-testid="analog-film-pass-panel"
                className="mt-2 rounded-xl border border-white/[0.07] bg-black/25 p-2"
              >
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[9.5px] font-semibold text-white/85">
                    Analog Film Pass (Halation &amp; Luma Grain)
                  </span>
                  <label className="flex cursor-pointer items-center gap-1 text-[9px] text-white/70">
                    <input
                      type="checkbox"
                      checked={analog.enabled}
                      onChange={(e) => patchAnalog({ enabled: e.target.checked })}
                      className="accent-[var(--accent)]"
                    />
                    Aktif
                  </label>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <CompactSlider
                    {...sliderTxProps}
                    label="Hal. Eşik"
                    value={analog.halationThreshold}
                    min={10}
                    max={98}
                    step={1}
                    defaultValue={70}
                    unit="%"
                    onChange={(halationThreshold) => patchAnalog({ halationThreshold })}
                  />
                  <CompactSlider
                    {...sliderTxProps}
                    label="Hal. Yoğunluk"
                    value={analog.halationIntensity}
                    min={0}
                    max={100}
                    step={1}
                    defaultValue={45}
                    unit="%"
                    onChange={(halationIntensity) => patchAnalog({ halationIntensity })}
                  />
                  <CompactSlider
                    {...sliderTxProps}
                    label="Hal. Yarıçap"
                    value={analog.halationRadius}
                    min={0}
                    max={100}
                    step={1}
                    defaultValue={40}
                    unit="%"
                    onChange={(halationRadius) => patchAnalog({ halationRadius })}
                  />
                  <CompactSlider
                    {...sliderTxProps}
                    label="Grain Miktar"
                    value={analog.grainAmount}
                    min={0}
                    max={100}
                    step={1}
                    defaultValue={30}
                    unit="%"
                    onChange={(grainAmount) => patchAnalog({ grainAmount })}
                  />
                  <CompactSlider
                    {...sliderTxProps}
                    label="Grain Boyut"
                    value={analog.grainSize}
                    min={0}
                    max={100}
                    step={1}
                    defaultValue={35}
                    unit="%"
                    onChange={(grainSize) => patchAnalog({ grainSize })}
                  />
                  <CompactSlider
                    {...sliderTxProps}
                    label="Pürüzlülük"
                    value={analog.grainRoughness}
                    min={0}
                    max={100}
                    step={1}
                    defaultValue={50}
                    unit="%"
                    onChange={(grainRoughness) => patchAnalog({ grainRoughness })}
                  />
                </div>
              </div>
            )
          })()}
        </section>

        {/* 2. BLOK (ORTA): Canlı Renk Skopları (RGB Parade / Waveform / Vectorscope / Histogram) */}
        <VideoScopes
          videoRef={videoRef}
          media={media}
          grade={displayGrade}
          activeLut={effectiveLut}
          playing={playing}
          time={time}
          referenceStillUrl={stills[0]?.thumbnailDataUrl ?? null}
          splitCompare={compareMode !== 'none'}
          registerFrameConsumer={registerScopeFrameConsumer}
          className="soft-card col-span-4 flex h-full flex-col justify-between overflow-hidden p-3.5"
        />

        {/* 3. BLOK (SAĞ): Etkileşimli Eğriler (Custom RGB & Luma Curves + Hue vs Sat + Hue vs Hue) */}
        <section className="soft-card col-span-4 flex h-full flex-col justify-between overflow-hidden p-3.5">
          <ColorCurvesEditor grade={grade} onGrade={onGrade} />
        </section>
      </div>
      )}

      {/* 3. ALT KLİP ŞERİDİ (FILMSTRIP) — Çoklu Timeline Yerine Sadece Video Klipleri */}
      <div
        data-testid="grade-filmstrip"
        className="glass flex h-[86px] shrink-0 items-center gap-3 overflow-hidden px-3.5 py-2"
      >
        <div className="flex shrink-0 flex-col justify-between pr-3">
          <div className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
            <span className="panel-title">Klip Şeridi (Filmstrip)</span>
          </div>
          <span className="font-mono text-[9px] text-[var(--text-muted)]">
            {v1Clips.length} Sahne Klibi
          </span>
          <button
            type="button"
            onClick={onImportMedia}
            className="mt-1 rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[9px] font-medium text-white/80 transition-all duration-200 hover:bg-white/[0.12] hover:text-white active:scale-95"
          >
            + Medya Ekle
          </button>
        </div>

        <div className="flex flex-1 items-center gap-2.5 overflow-x-auto py-0.5">
          {v1Clips.length === 0 ? (
            <div className="flex items-center gap-3 text-xs text-white/45">
              <span>Henüz sahnede video klibi yok.</span>
              {mediaItems.length === 0 && (
                <button type="button" onClick={onImportMedia} className="chip">
                  + Video İçe Aktar
                </button>
              )}
            </div>
          ) : (
            v1Clips.map((clip, idx) => {
              const m = mediaMap.get(clip.mediaId)
              const isSelected =
                (selectedClipId && clip.id === selectedClipId) ||
                (!selectedClipId && activeClip?.id === clip.id)
              const graded = clip.grade ? !isNeutralGrade(clip.grade) : false

              return (
                <button
                  key={clip.id}
                  type="button"
                  data-testid={`filmstrip-clip-${idx}`}
                  onClick={() => onSelectClip(clip.id, clip.start + 0.01)}
                  className={`case-file-card group relative flex h-[66px] w-[148px] shrink-0 overflow-hidden rounded-[13px] text-left transition-all duration-150 ${
                    isSelected
                      ? 'bg-white/[0.08] ring-1 ring-[var(--accent)]/60 shadow-lg '
                      : 'bg-black/40 hover:bg-white/[0.05]'
                  }`}
                >
                  {m?.thumbnail ? (
                    <img
                      src={m.thumbnail}
                      alt={clip.name}
                      draggable={false}
                      className="h-full w-full object-cover opacity-80 transition group-hover:opacity-100"
                    />
                  ) : (
                    <div className="h-full w-full bg-gradient-to-br from-white/10 to-black" />
                  )}

                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-transparent" />

                  <span className="absolute left-1.5 top-1 rounded-full bg-black/75 px-2 py-0.5 font-mono text-[8px] font-bold tracking-wider text-white/90">
                    #{String(idx + 1).padStart(2, '0')} • {Math.round(m?.fps || 24)}FPS
                  </span>

                  {graded && (
                    <span
                      title="Renk düzenlemesi aktif"
                      className="absolute right-1.5 top-1.5 flex items-center gap-1 rounded-full bg-black/80 px-1.5 py-0.5 font-mono text-[8px] text-[var(--accent)] ring-1 ring-[var(--accent)]/50"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
                      GRADE
                    </span>
                  )}

                  <div className="absolute inset-x-2 bottom-1 flex items-center justify-between gap-1">
                    <span className="truncate text-[10px] font-medium text-white/90">
                      {clip.name}
                    </span>
                    <span className="shrink-0 font-mono text-[8px] text-white/60">
                      {fmtDuration(clip.duration)}
                    </span>
                  </div>
                </button>
              )
            })
          )}
        </div>

        {/* Sağ: Yakalanan Referans Kareler (Grab Stills Gallery) & Kopyala/Yapıştır */}
        <div
          data-testid="stills-gallery"
          className="flex h-full shrink-0 items-center gap-2.5 border-l border-white/[0.06] pl-3"
        >
          <div className="flex flex-col justify-between">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setStillsCollapsed((c) => !c)}
                title={stillsCollapsed ? 'Galeriyi Genişlet' : 'Galeriyi Daralt'}
                className="panel-title hover:text-white"
              >
                Referans Kareler {stillsCollapsed ? '▸' : '▾'}
              </button>
            </div>
            <div className="flex items-center gap-1 pt-1">
              {onGrabStill && (
                <button
                  type="button"
                  data-testid="grade-grab-still-btn"
                  onClick={onGrabStill}
                  className="rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[9px] font-medium text-white transition hover:bg-white/[0.15] active:scale-95"
                >
                  + Kare Yakala
                </button>
              )}
              {onCopyGrade && (
                <button
                  type="button"
                  onClick={onCopyGrade}
                  title="Rengi Kopyala"
                  className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[9px] text-white/75 transition hover:bg-white/[0.12] hover:text-white"
                >
                  Kopyala
                </button>
              )}
              {onPasteGrade && (
                <button
                  type="button"
                  onClick={onPasteGrade}
                  disabled={!hasCopiedGrade}
                  title="Kopyalanan Rengi Yapıştır"
                  className="rounded-full bg-[var(--accent)]/20 px-2 py-0.5 text-[9px] font-medium text-[var(--accent)] transition hover:bg-[var(--accent)]/30 disabled:opacity-25"
                >
                  Yapıştır
                </button>
              )}
            </div>
          </div>

          {!stillsCollapsed && (
            <div className="flex items-center gap-2 overflow-x-auto py-0.5">
            {stills.length === 0 ? (
              <div className="rounded-xl bg-white/[0.03] px-3 py-2 text-[9.5px] text-white/40">
                Henüz yakalanmış referans kare yok
              </div>
            ) : (
              stills.map((st, sIdx) => (
                <div
                  key={st.id}
                  data-testid={`still-card-${sIdx}`}
                  onClick={() => onApplyStill?.(st)}
                  title={`${st.name} (${st.timecode}) — Tıkla: Bu karenin renk ayarlarını aktif klibe uygula`}
                  className="group relative h-[64px] w-[112px] shrink-0 cursor-pointer overflow-hidden rounded-[13px] bg-black/50 ring-1 ring-[color:var(--border-subtle)] transition hover:ring-[var(--accent)]"
                >
                  <img
                    src={st.thumbnailDataUrl}
                    alt={st.name}
                    draggable={false}
                    className="h-full w-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/35" />
                  <span className="absolute left-1.5 top-1 rounded-full bg-black/75 px-1.5 py-0.5 font-mono text-[7.5px] text-[var(--accent)]">
                    STILL #{sIdx + 1}
                  </span>
                  {onDeleteStill && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onDeleteStill(st.id)
                      }}
                      title="Referans Kareyi Sil"
                      className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/75 text-[9px] text-white/60 opacity-0 transition group-hover:opacity-100 hover:bg-red-500/80 hover:text-white"
                    >
                      ×
                    </button>
                  )}
                  <div className="absolute inset-x-1.5 bottom-1 flex items-center justify-between">
                    <span className="truncate text-[8.5px] font-medium text-white/90">
                      {st.timecode}
                    </span>
                    <span className="rounded bg-[var(--accent)]/25 px-1 py-0.2 font-mono text-[7px] text-[var(--accent)]">
                      Rengi Uygula
                    </span>
                  </div>
                </div>
              ))
            )}
            </div>
          )}
        </div>
      </div>

      <LookComparisonFullscreenModal
        open={fullscreenCompareOpen}
        videoEl={videoRef.current}
        grade={displayGrade}
        activeLut={effectiveLut}
        mode={compareMode === 'none' ? 'v-wipe' : compareMode}
        wipePercent={compareWipe}
        playing={playing}
        onMode={setCompareMode}
        onWipe={setCompareWipe}
        onTogglePlay={onToggle}
        onClose={() => setFullscreenCompareOpen(false)}
      />
    </div>
  )
}
