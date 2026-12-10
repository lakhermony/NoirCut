import type { ClipMaskKeyframe, TransformKeyframe } from './timeline'

/**
 * Takip edilen Power Window keyframe'lerini klip/metin katmanı için `x` ve `y` Transform keyframe'lerine dönüştürür.
 */
export function maskKeyframesToTransformKeyframes(
  maskKfs: readonly ClipMaskKeyframe[],
  baseX = 0,
  baseY = 0
): TransformKeyframe[] {
  if (maskKfs.length === 0) return []
  const refX = maskKfs[0].x
  const refY = maskKfs[0].y
  const out: TransformKeyframe[] = []
  for (let i = 0; i < maskKfs.length; i++) {
    const k = maskKfs[i]
    out.push(
      { id: `trk_x_${i}`, time: k.time, param: 'posX', value: Number((baseX + (k.x - refX)).toFixed(2)) },
      { id: `trk_y_${i}`, time: k.time, param: 'posY', value: Number((baseY + (k.y - refY)).toFixed(2)) }
    )
  }
  return out
}

/**
 * Saf 2B Luma Blok Eşleştirme (SAD — Sum of Absolute Differences) nesne takip çekirdeği.
 * Hem tarayıcı Motion Tracker hem de Node regresyon testleri tarafından paylaşılır.
 */
export function findBestPatchOffset(
  prevLuma: Uint8Array,
  nextLuma: Uint8Array,
  width: number,
  height: number,
  cxPx: number,
  cyPx: number,
  boxW: number,
  boxH: number,
  searchRadius = 14
): { dx: number; dy: number; confidence: number } {
  const halfW = Math.max(3, Math.floor(boxW / 2))
  const halfH = Math.max(3, Math.floor(boxH / 2))
  const cx = Math.max(halfW, Math.min(width - halfW - 1, Math.round(cxPx)))
  const cy = Math.max(halfH, Math.min(height - halfH - 1, Math.round(cyPx)))

  let bestDx = 0
  let bestDy = 0
  let bestSad = Number.POSITIVE_INFINITY
  let secondSad = Number.POSITIVE_INFINITY

  for (let dy = -searchRadius; dy <= searchRadius; dy++) {
    const ny = cy + dy
    if (ny - halfH < 0 || ny + halfH >= height) continue
    for (let dx = -searchRadius; dx <= searchRadius; dx++) {
      const nx = cx + dx
      if (nx - halfW < 0 || nx + halfW >= width) continue

      let sad = 0
      for (let py = -halfH; py <= halfH; py += 2) {
        const rowPrev = (cy + py) * width
        const rowNext = (ny + py) * width
        for (let px = -halfW; px <= halfW; px += 2) {
          sad += Math.abs(prevLuma[rowPrev + cx + px] - nextLuma[rowNext + nx + px])
        }
      }

      if (sad < bestSad) {
        secondSad = bestSad
        bestSad = sad
        bestDx = dx
        bestDy = dy
      } else if (sad < secondSad) {
        secondSad = sad
      }
    }
  }

  const confidence =
    Number.isFinite(secondSad) && secondSad > 0
      ? Number(Math.max(0, Math.min(1, (secondSad - bestSad) / secondSad)).toFixed(3))
      : 0
  return { dx: bestDx, dy: bestDy, confidence }
}
