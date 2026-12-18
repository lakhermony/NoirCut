import { useEffect, useRef, useState } from 'react'
import {
  clampNormalizedCoord,
  computeMotionTitleTransform,
  computeRollingCreditOffsetPx,
  creditTypewriterInfo,
  formatCreditText,
  resolveCreditFontCss,
  resolveCreditPosition,
  type CreditConfig
} from '../../../shared/credits'
import { registerCustomFontFace } from '../lib/custom-fonts'
import { foleyAudio } from '../lib/foley-audio'

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

export default function CreditOverlay({
  credit,
  localTime: initialLocalTime,
  clipStart = 0,
  subscribeTime,
  duration,
  playing = false,
  isPreview = false,
  fps = 24,
  selected = false,
  onSelect,
  onUpdatePosition,
  onUpdateFontSize,
  onDoubleClickEdit,
  onBeginTransaction,
  onCommitTransaction,
  onAbortTransaction
}: {
  credit: CreditConfig
  localTime: number
  clipStart?: number
  subscribeTime?: (cb: (t: number) => void) => () => void
  duration: number
  playing?: boolean
  isPreview?: boolean
  fps?: number
  selected?: boolean
  onSelect?: () => void
  onUpdatePosition?: (x: number, y: number) => void
  onUpdateFontSize?: (fontSize: number) => void
  onDoubleClickEdit?: () => void
  onBeginTransaction?: (label: string) => void
  onCommitTransaction?: () => void
  onAbortTransaction?: () => void
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const [snapGuides, setSnapGuides] = useState<{ x: boolean; y: boolean }>({ x: false, y: false })
  const [dragging, setDragging] = useState(false)
  const [resizing, setResizing] = useState(false)
  const [, setFontLoadTick] = useState(0)
  const [liveLocalTime, setLiveLocalTime] = useState(initialLocalTime)
  useEffect(() => {
    setLiveLocalTime(initialLocalTime)
  }, [initialLocalTime])
  useEffect(() => {
    if (!subscribeTime) return
    return subscribeTime((t) => {
      setLiveLocalTime(Math.max(0, t - clipStart))
    })
  }, [subscribeTime, clipStart])
  const localTime = liveLocalTime
  const dur = Math.max(0.2, duration || credit.duration)
  const p = clamp01(localTime / dur)
  const fontFamily = resolveCreditFontCss(credit)

  useEffect(() => {
    if (credit.font !== 'custom' || !credit.customFont) return
    let alive = true
    void registerCustomFontFace(credit.customFont).then((ok) => {
      if (ok && alive) setFontLoadTick((t) => t + 1)
    })
    return () => {
      alive = false
    }
  }, [credit.font, credit.customFont?.name, credit.customFont?.dataUrl])

  const { totalChars, visibleChars, titleLen } = creditTypewriterInfo(credit, localTime, dur)
  const prevVisibleRef = useRef(visibleChars)

  // Daktilo tuş vuruşu ve satır sonu zil sesi senkronu
  useEffect(() => {
    const prev = prevVisibleRef.current
    prevVisibleRef.current = visibleChars
    if (!playing || !credit.sfxEnabled || !credit.typewriter) return
    if (visibleChars > prev && visibleChars - prev <= 4) {
      const fullText = credit.title + (credit.templateId === 'rolling-credits' ? '' : credit.subtitle)
      const ch = fullText[visibleChars - 1]
      if (ch && ch !== ' ') {
        const isLineEnd =
          (credit.subtitle.length > 0 && visibleChars === titleLen) || visibleChars === totalChars
        foleyAudio.triggerTypewriterKey(credit.sfxVolume / 100, isLineEnd)
      }
    }
  }, [
    visibleChars,
    playing,
    credit.sfxEnabled,
    credit.typewriter,
    credit.sfxVolume,
    credit.title,
    credit.subtitle,
    credit.templateId,
    titleLen,
    totalChars
  ])

  // 35mm Projektör uğultusu / tıkırtısı (Film Titremesi aktifken)
  useEffect(() => {
    const shouldRun = playing && credit.sfxEnabled && credit.filmWeave
    foleyAudio.setProjectorRunning(shouldRun, credit.sfxVolume / 100)
    return () => {
      foleyAudio.stopProjector()
    }
  }, [playing, credit.sfxEnabled, credit.filmWeave, credit.sfxVolume])

  const rawDisplayTitle = credit.typewriter
    ? credit.title.slice(0, Math.min(titleLen, visibleChars))
    : credit.title
  const subChars = Math.max(0, visibleChars - titleLen)
  const rawDisplaySubtitle = credit.typewriter ? credit.subtitle.slice(0, subChars) : credit.subtitle
  const displayTitle = formatCreditText(
    rawDisplayTitle,
    credit.autoAscii,
    credit.templateId === 'standard-text' ? credit.uppercase : false
  )
  const displaySubtitle = formatCreditText(rawDisplaySubtitle, credit.autoAscii)
  const showCaret = credit.typewriter && visibleChars < totalChars

  // Fade zarfı (0..1)
  const fadeInEnd = 0.18
  const fadeOutStart = 0.82
  const alpha =
    credit.typewriter && p < fadeOutStart
      ? 1
      : p < fadeInEnd
        ? p / fadeInEnd
        : p > fadeOutStart
          ? (1 - p) / (1 - fadeOutStart)
          : 1

  const motionTr = computeMotionTitleTransform(credit.motionIn, p)
  const motionCssTransform = `translate3d(${motionTr.translateX.toFixed(1)}px, ${motionTr.translateY.toFixed(1)}px, 0) scale(${motionTr.scale.toFixed(3)})`
  const motionOpacity = credit.typewriter && p < fadeOutStart ? 1 : motionTr.opacity

  const blurPx =
    credit.templateId === 'noir-opening' && !credit.typewriter
      ? p < fadeInEnd
        ? (1 - p / fadeInEnd) * 8
        : p > fadeOutStart
          ? ((p - fadeOutStart) / (1 - fadeOutStart)) * 8
          : 0
      : 0

  // Organik Film Gate Weave titremesi ve ışık sızması
  const weaveX = credit.filmWeave ? Math.sin(localTime * 37.7) * 1.4 + Math.cos(localTime * 19.3) * 0.8 : 0
  const weaveY = credit.filmWeave ? Math.cos(localTime * 43.1) * 1.2 + Math.sin(localTime * 23.7) * 0.6 : 0
  const flicker = credit.filmWeave ? 0.94 + Math.sin(localTime * 53.0) * 0.04 : 1
  const lineHeightVal = credit.lineHeight ?? 1.25
  const shadowAmt = Math.max(0, Math.min(100, credit.textShadow ?? 45)) / 100
  const glowHex = credit.glowColor && credit.glowColor.toLowerCase() !== '#000000' ? credit.glowColor : null
  const cinematicTextShadow =
    shadowAmt <= 0.01
      ? 'none'
      : glowHex
        ? `0 ${(2 + shadowAmt * 4).toFixed(1)}px ${(6 + shadowAmt * 14).toFixed(1)}px rgba(0,0,0,${(0.45 + shadowAmt * 0.45).toFixed(2)}), 0 0 ${(8 + shadowAmt * 22).toFixed(1)}px ${glowHex}, 0 0 ${(14 + shadowAmt * 38).toFixed(1)}px ${glowHex}`
        : `0 ${(2 + shadowAmt * 4).toFixed(1)}px ${(6 + shadowAmt * 22).toFixed(1)}px rgba(0,0,0,${(0.35 + shadowAmt * 0.6).toFixed(2)}), 0 0 ${(shadowAmt * 20).toFixed(1)}px rgba(255,255,255,${(shadowAmt * 0.24).toFixed(2)})`

  const pos = resolveCreditPosition(credit)
  const isRolling = credit.templateId === 'rolling-credits'
  const canDrag = !isRolling && Boolean(onUpdatePosition)

  const handleBoxPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.stopPropagation()
    onSelect?.()
    if (!onUpdatePosition || isRolling) return
    const parent = containerRef.current
    if (!parent) return
    const rect = parent.getBoundingClientRect()
    if (rect.width <= 1 || rect.height <= 1) return

    e.preventDefault()
    const startClientX = e.clientX
    const startClientY = e.clientY
    const startX = pos.x
    const startY = pos.y
    setDragging(true)
    onBeginTransaction?.('Metin Konumlandırma')

    const onMove = (ev: PointerEvent) => {
      const dxNorm = (ev.clientX - startClientX) / rect.width
      const dyNorm = (ev.clientY - startClientY) / rect.height
      let nx = clampNormalizedCoord(startX + dxNorm, 0.5)
      let ny = clampNormalizedCoord(startY + dyNorm, 0.5)
      let snapX = false
      let snapY = false
      if (!ev.altKey) {
        if (Math.abs((nx - 0.5) * rect.width) <= 6) {
          nx = 0.5
          snapX = true
        }
        if (Math.abs((ny - 0.5) * rect.height) <= 6) {
          ny = 0.5
          snapY = true
        }
      }
      setSnapGuides({ x: snapX, y: snapY })
      onUpdatePosition(nx, ny)
    }

    const cleanup = () => {
      setDragging(false)
      setSnapGuides({ x: false, y: false })
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', onAbort)
    }

    const onAbort = () => {
      onAbortTransaction?.()
      cleanup()
    }

    const onKeyDown = (ev: KeyboardEvent) => {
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
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', onAbort)
  }

  const handleCornerPointerDown = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0 || !onUpdateFontSize || isRolling) return
    e.stopPropagation()
    e.preventDefault()
    onSelect?.()
    const box = boxRef.current
    if (!box) return
    const boxRect = box.getBoundingClientRect()
    const cx = boxRect.left + boxRect.width / 2
    const cy = boxRect.top + boxRect.height / 2
    const startDist = Math.max(12, Math.hypot(e.clientX - cx, e.clientY - cy))
    const startFontSize = Math.max(12, Math.min(180, credit.fontSize || 40))
    setResizing(true)
    onBeginTransaction?.('Metin Boyutlandırma')

    const onMove = (ev: PointerEvent) => {
      const dist = Math.max(8, Math.hypot(ev.clientX - cx, ev.clientY - cy))
      const ratio = dist / startDist
      const nextSize = Math.max(12, Math.min(180, Math.round(startFontSize * ratio)))
      onUpdateFontSize(nextSize)
    }

    const cleanup = () => {
      setResizing(false)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', onAbort)
    }

    const onAbort = () => {
      onAbortTransaction?.()
      cleanup()
    }

    const onKeyDown = (ev: KeyboardEvent) => {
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
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', onAbort)
  }

  return (
    <div
      ref={containerRef}
      data-testid="credit-overlay"
      className="pointer-events-none absolute inset-0 z-20 overflow-visible select-none"
      style={{
        fontFamily,
        color: credit.color,
        lineHeight: lineHeightVal,
        textShadow: cinematicTextShadow,
        transform: credit.filmWeave ? `translate(${weaveX.toFixed(2)}px, ${weaveY.toFixed(2)}px)` : undefined,
        opacity: flicker
      }}
    >
      {/* Manyetik Merkez Hizalama Kılavuzları */}
      {dragging && snapGuides.x && (
        <div
          data-testid="credit-snap-x"
          className="pointer-events-none absolute inset-y-0 left-1/2 z-30 w-px -translate-x-1/2 bg-[var(--accent)]/85 shadow-[0_0_8px_var(--accent-glow)]"
        />
      )}
      {dragging && snapGuides.y && (
        <div
          data-testid="credit-snap-y"
          className="pointer-events-none absolute inset-x-0 top-1/2 z-30 h-px -translate-y-1/2 bg-[var(--accent)]/85 shadow-[0_0_8px_var(--accent-glow)]"
        />
      )}
      {credit.filmWeave && (
        <div
          className="absolute inset-0 opacity-25 mix-blend-screen"
          style={{
            background: `radial-gradient(circle at ${20 + Math.sin(localTime * 0.9) * 12}% ${18 + Math.cos(localTime * 0.7) * 10}%, rgba(245,166,35,0.38), transparent 55%)`
          }}
        />
      )}

      {isPreview && (
        <span className="absolute left-3 bottom-3 rounded bg-black/70 px-2 py-0.5 font-mono text-[9px] tracking-wider text-tungsten ring-1 ring-tungsten/40">
          JENERİK ÖNİZLEME
        </span>
      )}

      {isRolling && (
        <div
          className="absolute inset-x-0 flex flex-col items-center gap-4 px-8 text-center"
          style={{
            top: '100%',
            transform: `translate3d(0, -${computeRollingCreditOffsetPx(localTime, dur, fps, 1080)}px, 0)`
          }}
        >
          {credit.title.trim() && (
            <div
              className="mb-4 font-bold uppercase"
              style={{
                fontSize: `clamp(14px, ${credit.fontSize * 0.055}vw, ${credit.fontSize}px)`,
                letterSpacing: `${credit.letterSpacing}px`
              }}
            >
              {displayTitle}
              {showCaret && visibleChars <= titleLen && <span className="animate-pulse opacity-75">|</span>}
            </div>
          )}
          <div className="flex w-full max-w-[82%] flex-col gap-3">
            {credit.rows.map((row) => (
              <div
                key={row.id}
                className="grid grid-cols-2 items-baseline gap-5"
                style={{
                  fontSize: `clamp(11px, ${credit.fontSize * 0.042}vw, ${Math.round(credit.fontSize * 0.72)}px)`
                }}
              >
                <span
                  className="text-right font-semibold uppercase opacity-60"
                  style={{ letterSpacing: `${Math.max(1, credit.letterSpacing * 0.7)}px` }}
                >
                  {formatCreditText(row.role, credit.autoAscii)}
                </span>
                <span
                  className="text-left font-medium"
                  style={{ letterSpacing: `${Math.max(0.5, credit.letterSpacing * 0.35)}px` }}
                >
                  {formatCreditText(row.name, credit.autoAscii)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {!isRolling && (
        <div
          ref={boxRef}
          data-testid="credit-draggable-box"
          onPointerDown={handleBoxPointerDown}
          onDoubleClick={(e) => {
            e.stopPropagation()
            onSelect?.()
            onDoubleClickEdit?.()
          }}
          className={`pointer-events-auto absolute w-max max-w-[94%] ${
            canDrag ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : ''
          } ${
            selected
              ? 'rounded-lg border border-dashed border-[var(--accent)]/90 bg-[var(--accent)]/[0.04] p-2 shadow-[0_0_0_1px_rgba(0,0,0,0.4)]'
              : 'p-1 hover:rounded-lg hover:outline hover:outline-1 hover:outline-dashed hover:outline-white/35'
          }`}
          style={{
            left: `${(pos.x * 100).toFixed(3)}%`,
            top: `${(pos.y * 100).toFixed(3)}%`,
            transform: `translate(-50%, -50%) ${motionCssTransform}`
          }}
        >
          {selected && (
            <>
              <span
                data-testid="credit-resize-tl"
                onPointerDown={handleCornerPointerDown}
                title="Köşeden sürükleyerek boyutlandır"
                className={`absolute -left-1.5 -top-1.5 z-20 h-3 w-3 rounded-full border border-[#101114] bg-[var(--accent)] transition-transform hover:scale-125 ${
                  onUpdateFontSize ? 'pointer-events-auto cursor-nwse-resize' : 'pointer-events-none'
                }`}
              />
              <span
                data-testid="credit-resize-tr"
                onPointerDown={handleCornerPointerDown}
                title="Köşeden sürükleyerek boyutlandır"
                className={`absolute -right-1.5 -top-1.5 z-20 h-3 w-3 rounded-full border border-[#101114] bg-[var(--accent)] transition-transform hover:scale-125 ${
                  onUpdateFontSize ? 'pointer-events-auto cursor-nesw-resize' : 'pointer-events-none'
                }`}
              />
              <span
                data-testid="credit-resize-bl"
                onPointerDown={handleCornerPointerDown}
                title="Köşeden sürükleyerek boyutlandır"
                className={`absolute -bottom-1.5 -left-1.5 z-20 h-3 w-3 rounded-full border border-[#101114] bg-[var(--accent)] transition-transform hover:scale-125 ${
                  onUpdateFontSize ? 'pointer-events-auto cursor-nesw-resize' : 'pointer-events-none'
                }`}
              />
              <span
                data-testid="credit-resize-br"
                onPointerDown={handleCornerPointerDown}
                title="Köşeden sürükleyerek boyutlandır"
                className={`absolute -bottom-1.5 -right-1.5 z-20 h-3 w-3 rounded-full border border-[#101114] bg-[var(--accent)] transition-transform hover:scale-125 ${
                  onUpdateFontSize ? 'pointer-events-auto cursor-nwse-resize' : 'pointer-events-none'
                }`}
              />
              {(dragging || resizing) && (
                <span className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-black/85 px-2 py-0.5 font-mono text-[9px] text-[var(--accent)] ring-1 ring-[var(--accent)]/40">
                  {resizing
                    ? `${Math.round(credit.fontSize)} px`
                    : `X: ${Math.round(pos.x * 100)}% · Y: ${Math.round(pos.y * 100)}%`}
                </span>
              )}
            </>
          )}

          {credit.templateId === 'noir-opening' && (
            <div
              className="flex flex-col items-center justify-center px-4 text-center"
              style={{
                opacity: alpha,
                filter: blurPx > 0.05 ? `blur(${blurPx.toFixed(1)}px)` : 'none'
              }}
            >
              <div
                className="font-bold uppercase"
                style={{
                  fontSize: `clamp(18px, ${credit.fontSize * 0.07}vw, ${credit.fontSize}px)`,
                  letterSpacing: `${credit.letterSpacing}px`,
                  lineHeight: lineHeightVal
                }}
              >
                {displayTitle}
                {showCaret && visibleChars <= titleLen && <span className="animate-pulse opacity-75">|</span>}
              </div>
              {credit.subtitle.trim() && (
                <div
                  className="mt-3 uppercase opacity-75"
                  style={{
                    fontSize: `clamp(10px, ${credit.fontSize * 0.025}vw, ${Math.max(12, Math.round(credit.fontSize * 0.3))}px)`,
                    letterSpacing: `${Math.max(2, credit.letterSpacing * 0.6)}px`
                  }}
                >
                  {displaySubtitle}
                  {showCaret && visibleChars > titleLen && <span className="animate-pulse opacity-75">|</span>}
                </div>
              )}
            </div>
          )}

          {credit.templateId === 'lower-third' && (
            <div
              className="flex items-stretch gap-3 rounded-r-md bg-black/55 px-4 py-2.5"
              style={{ opacity: motionOpacity }}
            >
              <div className="w-1 rounded-full bg-tungsten" />
              <div>
                <div
                  className="font-bold uppercase"
                  style={{
                    fontSize: `clamp(13px, ${credit.fontSize * 0.045}vw, ${Math.round(credit.fontSize * 0.78)}px)`,
                    letterSpacing: `${credit.letterSpacing}px`,
                    lineHeight: lineHeightVal
                  }}
                >
                  {displayTitle}
                  {showCaret && visibleChars <= titleLen && <span className="animate-pulse opacity-75">|</span>}
                </div>
                {credit.subtitle.trim() && (
                  <div
                    className="mt-0.5 opacity-80"
                    style={{
                      fontSize: `clamp(10px, ${credit.fontSize * 0.028}vw, ${Math.max(12, Math.round(credit.fontSize * 0.45))}px)`,
                      letterSpacing: `${Math.max(0.5, credit.letterSpacing * 0.4)}px`
                    }}
                  >
                    {displaySubtitle}
                    {showCaret && visibleChars > titleLen && <span className="animate-pulse opacity-75">|</span>}
                  </div>
                )}
              </div>
            </div>
          )}

          {credit.templateId === 'glass-lower-third' && (
            <div
              className="flex items-stretch gap-3 rounded-2xl border border-white/15 bg-[#101114]/75 px-4 py-3 shadow-[0_12px_32px_rgba(0,0,0,0.55)] backdrop-blur-md"
              style={{ opacity: motionOpacity }}
            >
              <div className="w-1.5 rounded-full bg-[var(--accent)] shadow-[0_0_12px_var(--accent-glow)]" />
              <div>
                <div
                  className="font-bold tracking-wide"
                  style={{
                    fontSize: `clamp(13px, ${credit.fontSize * 0.045}vw, ${Math.round(credit.fontSize * 0.78)}px)`,
                    letterSpacing: `${credit.letterSpacing}px`,
                    lineHeight: lineHeightVal
                  }}
                >
                  {displayTitle}
                  {showCaret && visibleChars <= titleLen && <span className="animate-pulse opacity-75">|</span>}
                </div>
                {credit.subtitle.trim() && (
                  <div
                    className="mt-0.5 text-white/75"
                    style={{
                      fontSize: `clamp(10px, ${credit.fontSize * 0.028}vw, ${Math.max(12, Math.round(credit.fontSize * 0.45))}px)`,
                      letterSpacing: `${Math.max(0.5, credit.letterSpacing * 0.4)}px`
                    }}
                  >
                    {displaySubtitle}
                    {showCaret && visibleChars > titleLen && <span className="animate-pulse opacity-75">|</span>}
                  </div>
                )}
              </div>
            </div>
          )}

          {credit.templateId === 'social-callout' && (
            <div
              className="flex items-center gap-2.5 rounded-full border border-[var(--accent)]/45 bg-[#14171D]/85 px-4 py-2 shadow-[0_10px_28px_rgba(0,0,0,0.6)] backdrop-blur-md"
              style={{ opacity: motionOpacity }}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[11px] font-black text-[var(--accent-fg)]">
                ★
              </span>
              <div>
                <div
                  className="font-bold"
                  style={{
                    fontSize: `clamp(12px, ${credit.fontSize * 0.042}vw, ${Math.round(credit.fontSize * 0.72)}px)`,
                    letterSpacing: `${credit.letterSpacing}px`,
                    lineHeight: lineHeightVal
                  }}
                >
                  {displayTitle}
                </div>
                {credit.subtitle.trim() && (
                  <div
                    className="text-white/75"
                    style={{
                      fontSize: `clamp(9.5px, ${credit.fontSize * 0.026}vw, ${Math.max(11, Math.round(credit.fontSize * 0.42))}px)`
                    }}
                  >
                    {displaySubtitle}
                  </div>
                )}
              </div>
            </div>
          )}

          {credit.templateId === 'standard-text' && (
            <div
              className={`flex flex-col px-3 py-1 ${
                credit.textAlign === 'left'
                  ? 'items-start text-left'
                  : credit.textAlign === 'right'
                    ? 'items-end text-right'
                    : 'items-center text-center'
              }`}
              style={{ opacity: alpha }}
            >
              <div
                className={`whitespace-pre-wrap font-semibold ${
                  credit.uppercase ? 'uppercase' : ''
                }`}
                style={{
                  fontSize: `clamp(14px, ${credit.fontSize * 0.06}vw, ${credit.fontSize}px)`,
                  letterSpacing: `${credit.letterSpacing}px`,
                  lineHeight: lineHeightVal,
                  textShadow: cinematicTextShadow
                }}
              >
                {displayTitle}
                {showCaret && visibleChars <= titleLen && <span className="animate-pulse opacity-75">|</span>}
              </div>
              {credit.subtitle.trim() && (
                <div
                  className="mt-2 whitespace-pre-wrap opacity-80"
                  style={{
                    fontSize: `clamp(10px, ${credit.fontSize * 0.032}vw, ${Math.max(12, Math.round(credit.fontSize * 0.48))}px)`,
                    letterSpacing: `${Math.max(0, credit.letterSpacing * 0.4)}px`,
                    textShadow: '0 1px 10px rgba(0,0,0,0.85)'
                  }}
                >
                  {displaySubtitle}
                  {showCaret && visibleChars > titleLen && <span className="animate-pulse opacity-75">|</span>}
                </div>
              )}
            </div>
          )}

          {credit.templateId === 'chapter-card' && (
            <div
              className="flex flex-col items-center justify-center px-4 text-center"
              style={{ opacity: alpha }}
            >
              <div
                className="font-bold uppercase"
                style={{
                  fontSize: `clamp(16px, ${credit.fontSize * 0.065}vw, ${credit.fontSize}px)`,
                  letterSpacing: `${credit.letterSpacing}px`
                }}
              >
                {displayTitle}
                {showCaret && visibleChars <= titleLen && <span className="animate-pulse opacity-75">|</span>}
              </div>
              <div className="my-3 h-px w-24 bg-current opacity-45" />
              {credit.subtitle.trim() && (
                <div
                  className="italic opacity-85"
                  style={{
                    fontSize: `clamp(11px, ${credit.fontSize * 0.032}vw, ${Math.max(14, Math.round(credit.fontSize * 0.42))}px)`,
                    letterSpacing: `${Math.max(1, credit.letterSpacing * 0.3)}px`
                  }}
                >
                  {displaySubtitle}
                  {showCaret && visibleChars > titleLen && <span className="animate-pulse opacity-75">|</span>}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
