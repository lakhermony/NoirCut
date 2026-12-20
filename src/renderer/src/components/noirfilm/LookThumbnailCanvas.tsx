import { useEffect, useRef } from 'react'
import { evaluateColorGrade, type ColorGrade } from '../../../../shared/color'
import { BUILTIN_LUTS, type Lut3D } from '../../../../shared/lut'

/**
 * Gerçek evaluateColorGrade + LUT + NoirFilm Emülasyon matematiğini kullanarak
 * sinematik önizleme (thumbnail) üretir. Aktif video karesi varsa ondan, yoksa
 * yüksek kontrastlı karanlık oda sinema test sahnesinden örnekler.
 * `splitPreview` aktifse sol yarı ham, sağ yarı uygulanmış önizleme + ince ayırıcı çizgi gösterir.
 */
export default function LookThumbnailCanvas({
  grade,
  customLuts,
  videoEl,
  splitPreview = true,
  isBypass = false,
  className = ''
}: {
  grade: ColorGrade
  customLuts?: Lut3D[]
  videoEl?: HTMLVideoElement | null
  splitPreview?: boolean
  isBypass?: boolean
  className?: string
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const W = 160
    const H = 96
    canvas.width = W
    canvas.height = H

    // Kaynak piksel verisini al (video karesi veya sinematik test sahnesi)
    let srcData: Uint8ClampedArray | null = null
    if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
      try {
        ctx.drawImage(videoEl, 0, 0, W, H)
        srcData = ctx.getImageData(0, 0, W, H).data
      } catch {
        srcData = null
      }
    }

    const out = ctx.createImageData(W, H)
    const dst = out.data
    const lut: Lut3D | null =
      !isBypass && grade.lutId
        ? (customLuts?.find((l) => l.id === grade.lutId) ??
            BUILTIN_LUTS.find((l) => l.id === grade.lutId) ??
            null)
        : null

    const splitX = Math.floor(W / 2)

    for (let y = 0; y < H; y++) {
      const ny = y / (H - 1)
      for (let x = 0; x < W; x++) {
        const nx = x / (W - 1)
        const idx = (y * W + x) * 4

        let r: number
        let g: number
        let b: number

        if (srcData) {
          r = srcData[idx] / 255
          g = srcData[idx + 1] / 255
          b = srcData[idx + 2] / 255
        } else {
          // Yüksek kontrastlı sinematik gece sokağı / stüdyo test sahnesi:
          // sıcak vurgu spotu (sağ üst), soğuk gökyüzü/gölge ve ortada silüet figürü
          const sky = Math.max(0, 1 - ny * 1.35)
          const streetLight = Math.exp(-((nx - 0.68) ** 2 * 11 + (ny - 0.34) ** 2 * 14))
          const neonLeft = Math.exp(-((nx - 0.24) ** 2 * 14 + (ny - 0.42) ** 2 * 12))
          const floorReflect = ny > 0.68 ? Math.exp(-((nx - 0.5) ** 2 * 4.5)) * (ny - 0.68) * 1.4 : 0
          const inFigure =
            Math.abs(nx - 0.5) < 0.065 && ny > 0.26 && ny < 0.88
              ? 0.22
              : 1.0

          r = Math.min(1, (0.05 + 0.16 * sky + 0.78 * streetLight + 0.18 * neonLeft + 0.28 * floorReflect) * inFigure)
          g = Math.min(1, (0.07 + 0.20 * sky + 0.54 * streetLight + 0.42 * neonLeft + 0.24 * floorReflect) * inFigure)
          b = Math.min(1, (0.11 + 0.30 * sky + 0.24 * streetLight + 0.62 * neonLeft + 0.26 * floorReflect) * inFigure)
        }

        if (isBypass || (splitPreview && x < splitX)) {
          dst[idx] = Math.round(r * 255)
          dst[idx + 1] = Math.round(g * 255)
          dst[idx + 2] = Math.round(b * 255)
          dst[idx + 3] = 255
        } else {
          const [ro, go, bo] = evaluateColorGrade(r, g, b, grade, lut)
          dst[idx] = Math.round(ro * 255)
          dst[idx + 1] = Math.round(go * 255)
          dst[idx + 2] = Math.round(bo * 255)
          dst[idx + 3] = 255
        }
      }
    }

    ctx.putImageData(out, 0, 0)

    if (splitPreview && !isBypass) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.32)'
      ctx.fillRect(splitX, 0, 1, H)
    }
  }, [grade, customLuts, videoEl, splitPreview, isBypass])

  return (
    <canvas
      ref={canvasRef}
      className={`block h-full w-full object-cover ${className}`}
    />
  )
}
