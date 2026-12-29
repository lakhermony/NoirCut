import {
  blendModeToFfmpegMode,
  buildFfmpegKeyframeExpr,
  getParamKeyframes,
  type TimelineClip
} from '../../shared/timeline'

export interface UpperLaneCompositeInput {
  currentVLabel: string
  streamLabel: string
  pendingChain: string[]
  clip: TimelineClip
  ovIdx: number
  width: number
  height: number
  fps: number
}

export interface UpperLaneCompositeResult {
  filterParts: string[]
  nextVLabel: string
}

/**
 * Üst video kanalları (V2, V3...) için WebGL2 kompozitörü ile birebir eşleşen
 * FFmpeg overlay / blend filter_complex zincirini üretir.
 *
 * - `blendMode === 'normal'`: doğrudan `overlay` (alfa + chroma key + transform + keyframes)
 * - `screen | multiply | overlay | add | darken | lighten`:
 *   önce şeffaf tam-kare tuvale konumlandırır, `rgb24` üzerinde `blend` uygular,
 *   `alphaextract` + `alphamerge` ile üst katman alfasını (opacity, dönüş/ölçek sınırı,
 *   chroma key ve fade) koruyarak `mix(bg, blend(bg, fg), alpha)` formülünü birebir üretir.
 */
export function buildUpperLaneCompositeFilter(
  input: UpperLaneCompositeInput
): UpperLaneCompositeResult {
  const { currentVLabel, streamLabel, pendingChain, clip: c, ovIdx, width, height, fps } = input
  const filterParts: string[] = []
  const fgLbl = `vupper${ovIdx}`
  const nextVLabel = `[vcomp${ovIdx}]`

  const hasKeyframes = (c.keyframes?.length ?? 0) > 0
  const tf = c.transform
  const chain: string[] = [...pendingChain, `trim=duration=${c.duration.toFixed(4)}`, `format=rgba`]

  if (hasKeyframes) {
    const scaleExpr = buildFfmpegKeyframeExpr(c, 'scale', 't')
    const rotExpr = buildFfmpegKeyframeExpr(c, 'rotation', 't')
    chain.push(
      `scale=w='max(16,trunc(${width}*clip((${scaleExpr})/100,0.1,4.0)/2)*2)':h='max(16,trunc(${height}*clip((${scaleExpr})/100,0.1,4.0)/2)*2)':eval=frame`
    )
    if (getParamKeyframes(c, 'rotation').length > 0 || Math.abs(tf?.rotation ?? 0) > 0.25) {
      chain.push(`rotate=a='((${rotExpr})*PI/180)':ow=iw:oh=ih:c=0x00000000`)
    }
    const op = Math.max(0, Math.min(1, (tf?.opacity ?? 100) / 100))
    if (op < 0.995) {
      chain.push(`colorchannelmixer=aa=${op.toFixed(3)}`)
    }
  } else if (tf) {
    const sc = Math.max(0.1, Math.min(4.0, (tf.scale ?? 100) / 100))
    if (Math.abs(sc - 1) > 0.01) {
      const sw = Math.max(16, Math.round((width * sc) / 2) * 2)
      const sh = Math.max(16, Math.round((height * sc) / 2) * 2)
      chain.push(`scale=${sw}:${sh}`)
    }
    const rotRad = ((tf.rotation ?? 0) * Math.PI) / 180
    if (Math.abs(rotRad) > 0.005) {
      chain.push(`rotate=${rotRad.toFixed(4)}:ow=iw:oh=ih:c=0x00000000`)
    }
    const op = Math.max(0, Math.min(1, (tf.opacity ?? 100) / 100))
    if (op < 0.995) {
      chain.push(`colorchannelmixer=aa=${op.toFixed(3)}`)
    }
  }

  if (c.transitionType && c.transitionType !== 'none' && (c.transitionDuration ?? 0) > 0.05) {
    const trDur = Math.min(c.duration * 0.48, c.transitionDuration ?? 0.8)
    const foStart = Math.max(0, c.duration - trDur)
    chain.push(
      `fade=t=in:st=0:d=${trDur.toFixed(4)}:alpha=1`,
      `fade=t=out:st=${foStart.toFixed(4)}:d=${trDur.toFixed(4)}:alpha=1`
    )
  }

  const start = c.start.toFixed(4)
  const end = (c.start + c.duration).toFixed(4)
  const ffmpegBlend = blendModeToFfmpegMode(c.blendMode)

  if (!ffmpegBlend) {
    // Normal karışım modu: doğrudan overlay
    chain.push(`setpts=PTS-STARTPTS+${start}/TB`)
    filterParts.push(`${streamLabel}${chain.join(',')}[${fgLbl}]`)

    if (hasKeyframes) {
      const posXExpr = buildFfmpegKeyframeExpr(c, 'posX', `(t-${start})`)
      const posYExpr = buildFfmpegKeyframeExpr(c, 'posY', `(t-${start})`)
      filterParts.push(
        `${currentVLabel}[${fgLbl}]overlay=x='(W-w)/2+(W*(${posXExpr})/100)':y='(H-h)/2+(H*(${posYExpr})/100)':eof_action=pass:enable='between(t,${start},${end})':format=auto${nextVLabel}`
      )
    } else {
      const px = (((tf?.posX ?? 0) / 100) * width).toFixed(2)
      const py = (((tf?.posY ?? 0) / 100) * height).toFixed(2)
      filterParts.push(
        `${currentVLabel}[${fgLbl}]overlay=x='(W-w)/2+(${px})':y='(H-h)/2+(${py})':eof_action=pass:enable='between(t,${start},${end})':format=auto${nextVLabel}`
      )
    }
    return { filterParts, nextVLabel }
  }

  // Blend Mode (Screen / Multiply / Overlay / Add / Darken / Lighten):
  // 1) Üst katmanı yerel zamanda (t=0..duration) tam-kare şeffaf tuvale yerleştir
  chain.push('setpts=PTS-STARTPTS')
  filterParts.push(`${streamLabel}${chain.join(',')}[${fgLbl}]`)

  const safeFps = Math.max(1, fps)
  const canvLbl = `ovcanv${ovIdx}`
  const posLbl = `ovpos${ovIdx}`
  filterParts.push(
    `color=c=black@0.0:s=${width}x${height}:r=${safeFps}:d=${c.duration.toFixed(4)},format=rgba[${canvLbl}]`
  )

  if (hasKeyframes) {
    const posXExpr = buildFfmpegKeyframeExpr(c, 'posX', 't')
    const posYExpr = buildFfmpegKeyframeExpr(c, 'posY', 't')
    filterParts.push(
      `[${canvLbl}][${fgLbl}]overlay=x='(W-w)/2+(W*(${posXExpr})/100)':y='(H-h)/2+(H*(${posYExpr})/100)':shortest=1:format=auto,setpts=PTS-STARTPTS+${start}/TB[${posLbl}]`
    )
  } else {
    const px = (((tf?.posX ?? 0) / 100) * width).toFixed(2)
    const py = (((tf?.posY ?? 0) / 100) * height).toFixed(2)
    filterParts.push(
      `[${canvLbl}][${fgLbl}]overlay=x='(W-w)/2+(${px})':y='(H-h)/2+(${py})':shortest=1:format=auto,setpts=PTS-STARTPTS+${start}/TB[${posLbl}]`
    )
  }

  // 2) Alfa maskesini ayır, RGB üzerinde blend uygula, alphamerge ile birleştirip overlay et
  const ovRgbSrc = `ov_rgb_src_${ovIdx}`
  const ovASrc = `ov_a_src_${ovIdx}`
  const ovAlpha = `ov_alpha_${ovIdx}`
  const bgKeep = `bg_keep_${ovIdx}`
  const bgBlend = `bg_blend_${ovIdx}`
  const bgRgb = `bg_rgb_${ovIdx}`
  const fgRgb = `fg_rgb_${ovIdx}`
  const blendedRgb = `blended_rgb_${ovIdx}`
  const blendedRgba = `blended_rgba_${ovIdx}`

  filterParts.push(`[${posLbl}]split=2[${ovRgbSrc}][${ovASrc}]`)
  filterParts.push(`[${ovASrc}]alphaextract[${ovAlpha}]`)
  filterParts.push(`${currentVLabel}split=2[${bgKeep}][${bgBlend}]`)
  filterParts.push(`[${bgBlend}]format=rgb24[${bgRgb}]`)
  filterParts.push(`[${ovRgbSrc}]format=rgb24[${fgRgb}]`)
  filterParts.push(
    `[${bgRgb}][${fgRgb}]blend=all_mode=${ffmpegBlend}:eof_action=pass[${blendedRgb}]`
  )
  filterParts.push(`[${blendedRgb}][${ovAlpha}]alphamerge[${blendedRgba}]`)
  filterParts.push(
    `[${bgKeep}][${blendedRgba}]overlay=0:0:eof_action=pass:enable='between(t,${start},${end})':format=auto${nextVLabel}`
  )

  return { filterParts, nextVLabel }
}
