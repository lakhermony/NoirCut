import {
  evaluateEffectParamAt,
  getEffectParamKeyframes,
  sortEffectsByOrder,
  type EffectClip,
  type EffectEasing,
  type EffectInstance
} from '../../shared/effects'
import type { LaneMap, TimelineClip } from '../../shared/timeline'

export interface ClipEffectsFilterResult {
  parts: string[]
  outLabel: string
}

export function buildEffectParamExpr(
  effect: EffectInstance,
  param: string,
  defaultEasing: EffectEasing = 'ease-in-out',
  timeVar = 't'
): string {
  const kfs = getEffectParamKeyframes(effect, param)
  if (kfs.length === 0) return (effect.params[param] ?? 0).toFixed(4)
  if (kfs.length === 1) return kfs[0].value.toFixed(4)

  let expr = kfs[kfs.length - 1].value.toFixed(4)
  for (let i = kfs.length - 2; i >= 0; i--) {
    const a = kfs[i]
    const b = kfs[i + 1]
    const t0 = a.time.toFixed(4)
    const t1 = b.time.toFixed(4)
    const dt = Math.max(0.001, b.time - a.time).toFixed(4)
    const v0 = a.value.toFixed(4)
    const dv = (b.value - a.value).toFixed(4)
    const uExpr = `((${timeVar}-${t0})/${dt})`
    const mode: EffectEasing = a.easing ?? defaultEasing
    const easedExpr =
      mode === 'ease-in-out' ? `(pow(${uExpr},2)*(3-2*${uExpr}))` : uExpr
    const segVal = `(${v0}+(${dv})*${easedExpr})`
    expr = `if(lte(${timeVar},${t1}),${segVal},${expr})`
  }
  const firstT = kfs[0].time.toFixed(4)
  const firstV = kfs[0].value.toFixed(4)
  return `if(lte(${timeVar},${firstT}),${firstV},${expr})`
}

/**
 * EFFECTS Workspace'teki 5 kategorili aktif efekt yığınını sırasına (`order`) göre
 * FFmpeg `-filter_complex` segmentlerine dönüştürür (Transform -> Effects -> Color Grading).
 */
export function buildClipEffectsFilters(opts: {
  inLabel: string
  segId: number | string
  clip: Pick<TimelineClip, 'duration' | 'effects' | 'keyframeEasing'>
  width: number
  height: number
}): ClipEffectsFilterResult {
  const ordered = sortEffectsByOrder(opts.clip.effects).filter((e) => e.enabled)
  if (ordered.length === 0) {
    return { parts: [], outLabel: opts.inLabel }
  }

  const easing: EffectEasing = opts.clip.keyframeEasing ?? 'ease-in-out'
  const midT = Math.max(0, opts.clip.duration * 0.5)
  const parts: string[] = []
  let curLabel = opts.inLabel

  for (let i = 0; i < ordered.length; i++) {
    const ef = ordered[i]
    const nextLabel = `vfx_${opts.segId}_${i}`
    const val = (k: string) => evaluateEffectParamAt(ef, k, midT, easing)

    switch (ef.effectType) {
      case 'gaussian-blur': {
        const amt = Math.max(0, val('amount'))
        if (amt < 0.5) break
        const sigma = Math.max(0.2, (amt / 100) * 18)
        parts.push(`${curLabel}gblur=sigma=${sigma.toFixed(2)}[${nextLabel}]`)
        curLabel = `[${nextLabel}]`
        break
      }

      case 'directional-blur':
      case 'motion-blur': {
        const amt = Math.max(0, val('amount'))
        if (amt < 0.5) break
        const angRad = (val('angle') * Math.PI) / 180
        const sigmaBase = (amt / 100) * 18
        const sigmaX = Math.max(0.2, sigmaBase * (0.2 + 0.8 * Math.abs(Math.cos(angRad))))
        const sigmaY = Math.max(0.2, sigmaBase * (0.2 + 0.8 * Math.abs(Math.sin(angRad))))
        parts.push(
          `${curLabel}gblur=sigma=${sigmaX.toFixed(2)}:sigmaV=${sigmaY.toFixed(2)}[${nextLabel}]`
        )
        curLabel = `[${nextLabel}]`
        break
      }

      case 'radial-blur':
      case 'zoom-blur':
      case 'lens-blur': {
        const intensity = Math.max(0, val(ef.effectType === 'lens-blur' ? 'radius' : 'intensity'))
        if (intensity < 0.5) break
        const sigma = Math.max(0.5, (intensity / 100) * 10)
        const baseL = `vfx_rb0_${opts.segId}_${i}`
        const blurL = `vfx_rb1_${opts.segId}_${i}`
        const alpha = Math.min(0.85, (intensity / 100) * 0.78)
        parts.push(`${curLabel}split=2[${baseL}][${blurL}_src]`)
        parts.push(`[${blurL}_src]gblur=sigma=${sigma.toFixed(2)}[${blurL}]`)
        parts.push(
          `[${baseL}][${blurL}]blend=all_mode=normal:all_opacity=${alpha.toFixed(3)}[${nextLabel}]`
        )
        curLabel = `[${nextLabel}]`
        break
      }

      case 'glow-bloom':
      case 'light-rays':
      case 'lens-flare':
      case 'light-leak': {
        const threshold = ef.effectType === 'glow-bloom' ? Math.max(0, Math.min(100, val('threshold'))) : 55
        const radius = ef.effectType === 'glow-bloom' ? Math.max(1, val('radius')) : 45
        const intensity = Math.max(0, val('intensity'))
        if (intensity < 0.5) break
        const yThresh = Math.round((threshold / 100) * 215)
        const sigma = Math.max(1, (radius / 100) * 20)
        const opacity = Math.min(1, (intensity / 100) * 0.9)
        const baseL = `vfx_gb0_${opts.segId}_${i}`
        const hiL = `vfx_gb1_${opts.segId}_${i}`
        parts.push(`${curLabel}split=2[${baseL}][${hiL}_src]`)
        parts.push(
          `[${hiL}_src]lutyuv=y='if(gt(val,${yThresh}),val,0)',gblur=sigma=${sigma.toFixed(2)}[${hiL}]`
        )
        parts.push(
          `[${baseL}][${hiL}]blend=all_mode=screen:all_opacity=${opacity.toFixed(3)}[${nextLabel}]`
        )
        curLabel = `[${nextLabel}]`
        break
      }

      case 'flash': {
        const intensity = Math.max(0, val('intensity'))
        if (intensity < 1) break
        const bright = ((intensity / 100) * 0.35).toFixed(3)
        parts.push(
          `${curLabel}eq=brightness='${bright}*exp(-mod(t,1.0)*4.0)':eval=frame[${nextLabel}]`
        )
        curLabel = `[${nextLabel}]`
        break
      }

      case 'flicker': {
        const spd = 8 + (Math.max(1, val('speed')) / 100) * 40
        const amt = ((Math.max(0, val('intensity')) / 100) * 0.2).toFixed(3)
        parts.push(
          `${curLabel}eq=brightness='${amt}*sin(t*${spd.toFixed(1)})':eval=frame[${nextLabel}]`
        )
        curLabel = `[${nextLabel}]`
        break
      }

      case 'lens-distortion': {
        const amt = val('amount') / 100
        if (Math.abs(amt) < 0.01) break
        const k1 = (amt * 0.45).toFixed(4)
        const k2 = (amt * 0.16).toFixed(4)
        parts.push(`${curLabel}lenscorrection=k1=${k1}:k2=${k2}[${nextLabel}]`)
        curLabel = `[${nextLabel}]`
        break
      }

      case 'camera-shake': {
        const boost = val('preset') >= 0.5 ? 1.5 : 1.0
        const spd = 1 + (Math.max(0, val('speed')) / 100) * 20 * boost
        const ax = Math.round((Math.max(0, val('ampX')) / 100) * opts.width * 0.036 * boost)
        const ay = Math.round((Math.max(0, val('ampY')) / 100) * opts.height * 0.036 * boost)
        const rot = (Math.max(0, val('rotation')) / 100) * 0.08 * boost
        if (ax === 0 && ay === 0 && rot < 0.001) break
        const zoom = Math.max(0.8, 1 - Math.min(0.18, Math.max(ax / opts.width, ay / opts.height) * 2.5 + rot))
        const cw = Math.max(16, Math.round((opts.width * zoom) / 2) * 2)
        const ch = Math.max(16, Math.round((opts.height * zoom) / 2) * 2)
        const chain: string[] = [
          `crop=w=${cw}:h=${ch}:x='clip((iw-ow)/2+sin(t*${spd.toFixed(2)})*${ax},0,iw-ow)':y='clip((ih-oh)/2+cos(t*${(spd * 0.91).toFixed(2)})*${ay},0,ih-oh)'`,
          `scale=${opts.width}:${opts.height}`
        ]
        if (rot >= 0.002) {
          chain.push(
            `rotate=a='${rot.toFixed(4)}*sin(t*${(spd * 0.83).toFixed(2)})':ow=${opts.width}:oh=${opts.height}:c=black`
          )
        }
        parts.push(`${curLabel}${chain.join(',')}[${nextLabel}]`)
        curLabel = `[${nextLabel}]`
        break
      }

      case 'rgb-split': {
        const dist = Math.max(0, val('distance'))
        if (dist < 0.5) break
        const angRad = (val('angle') * Math.PI) / 180
        const px = Math.max(1, Math.round((dist / 100) * opts.width * 0.028))
        const dx = Math.round(Math.cos(angRad) * px)
        const dy = Math.round(Math.sin(angRad) * px)
        parts.push(
          `${curLabel}format=rgba,rgbashift=rh=${dx}:rv=${dy}:bh=${-dx}:bv=${-dy}:edge=smear[${nextLabel}]`
        )
        curLabel = `[${nextLabel}]`
        break
      }

      case 'vhs-scanlines': {
        const density = Math.max(0, val('lineDensity'))
        const shift = Math.round((Math.max(0, val('colorShift')) / 100) * opts.width * 0.015)
        const noise = Math.round((Math.max(0, val('noise')) / 100) * 32)
        const step = Math.max(2, Math.round(10 - (density / 100) * 7))
        const alpha = Math.min(0.45, (density / 100) * 0.35).toFixed(2)
        const chain: string[] = []
        if (shift > 0) chain.push(`format=rgba,rgbashift=rh=${shift}:bh=${-shift}:edge=smear`)
        if (density > 1) chain.push(`drawgrid=w=0:h=${step}:t=1:c=black@${alpha}`)
        if (noise > 0) chain.push(`noise=alls=${noise}:allf=t`)
        if (chain.length === 0) break
        parts.push(`${curLabel}${chain.join(',')}[${nextLabel}]`)
        curLabel = `[${nextLabel}]`
        break
      }

      case 'digital-glitch':
      case 'signal-interference': {
        const blockShift = Math.round(
          (Math.max(0, val(ef.effectType === 'digital-glitch' ? 'blockShift' : 'intensity')) / 100) *
            opts.width *
            0.04
        )
        const noiseAmt = Math.round(
          (Math.max(0, val(ef.effectType === 'digital-glitch' ? 'intensity' : 'noise')) / 100) * 28
        )
        if (blockShift === 0 && noiseAmt === 0) break
        const chain: string[] = []
        if (blockShift > 0) chain.push(`format=rgba,rgbashift=rh=${blockShift}:bh=${-blockShift}:edge=wrap`)
        if (noiseAmt > 0) chain.push(`noise=alls=${noiseAmt}:allf=t+u`)
        parts.push(`${curLabel}${chain.join(',')}[${nextLabel}]`)
        curLabel = `[${nextLabel}]`
        break
      }

      case 'wave-distortion': {
        const amp = Math.max(0, val('amplitude'))
        if (amp < 1) break
        const shift = Math.max(1, Math.round((amp / 100) * 12))
        parts.push(`${curLabel}format=rgba,rgbashift=rh=${shift}:bv=${-shift}:edge=smear[${nextLabel}]`)
        curLabel = `[${nextLabel}]`
        break
      }

      case 'film-noise':
      case 'dust-scratches': {
        const amt = Math.round(
          (Math.max(0, val(ef.effectType === 'film-noise' ? 'amount' : 'intensity')) / 100) * 28
        )
        if (amt < 1) break
        parts.push(`${curLabel}noise=alls=${amt}:allf=t[${nextLabel}]`)
        curLabel = `[${nextLabel}]`
        break
      }

      case 'vintage-film': {
        const fade = (Math.max(0, val('fade')) / 100) * 0.1
        const vig = (Math.max(0, val('vignette')) / 100) * 0.55
        parts.push(
          `${curLabel}eq=brightness=${fade.toFixed(3)}:saturation=0.82,vignette=angle=${(Math.PI / 4 + vig * 0.6).toFixed(3)}[${nextLabel}]`
        )
        curLabel = `[${nextLabel}]`
        break
      }

      case 'old-movie': {
        const noiseAmt = Math.round((Math.max(0, val('scratches')) / 100) * 20)
        const chain = [
          `colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131`
        ]
        if (noiseAmt > 0) chain.push(`noise=alls=${noiseAmt}:allf=t`)
        parts.push(`${curLabel}${chain.join(',')}[${nextLabel}]`)
        curLabel = `[${nextLabel}]`
        break
      }

      case 'film-burn': {
        const exp = ((Math.max(0, val('exposure')) / 100) * 0.25).toFixed(3)
        parts.push(`${curLabel}eq=brightness=${exp}:saturation=1.25[${nextLabel}]`)
        curLabel = `[${nextLabel}]`
        break
      }

      case 'black-white': {
        const c = (1 + (Math.max(0, val('contrast')) / 100) * 0.6).toFixed(3)
        parts.push(`${curLabel}hue=s=0,eq=contrast=${c}[${nextLabel}]`)
        curLabel = `[${nextLabel}]`
        break
      }

      case 'posterize': {
        const lv = Math.max(2, Math.min(24, Math.round(val('levels'))))
        const step = Math.max(8, Math.round(255 / lv))
        parts.push(
          `${curLabel}lutyuv=y='trunc(val/${step})*${step}':u='trunc(val/${step})*${step}':v='trunc(val/${step})*${step}'[${nextLabel}]`
        )
        curLabel = `[${nextLabel}]`
        break
      }

      case 'invert': {
        if (val('mix') < 50) break
        parts.push(`${curLabel}negate[${nextLabel}]`)
        curLabel = `[${nextLabel}]`
        break
      }

      case 'emboss': {
        parts.push(`${curLabel}convolution=-2 -1 0 -1 1 1 0 1 2:-2 -1 0 -1 1 1 0 1 2:-2 -1 0 -1 1 1 0 1 2:1:1:1:0:128:128:128[${nextLabel}]`)
        curLabel = `[${nextLabel}]`
        break
      }

      case 'mosaic': {
        const bs = Math.max(2, Math.round(val('blockSize')))
        const dw = Math.max(8, Math.round(opts.width / bs))
        const dh = Math.max(8, Math.round(opts.height / bs))
        parts.push(
          `${curLabel}scale=${dw}:${dh}:flags=neighbor,scale=${opts.width}:${opts.height}:flags=neighbor[${nextLabel}]`
        )
        curLabel = `[${nextLabel}]`
        break
      }

      case 'mirror': {
        const mode = Math.round(val('mode'))
        if (mode === 1) {
          parts.push(`${curLabel}vflip[${nextLabel}]`)
        } else {
          parts.push(`${curLabel}hflip[${nextLabel}]`)
        }
        curLabel = `[${nextLabel}]`
        break
      }

      case 'edge-detection': {
        parts.push(`${curLabel}edgedetect=low=0.1:high=0.35[${nextLabel}]`)
        curLabel = `[${nextLabel}]`
        break
      }
    }
  }

  return { parts, outLabel: curLabel }
}

/**
 * Birleştirilmiş video kanallarının (`V1`, `V2`...) üzerine zaman aralıklı `EffectClip`
 * bloklarını alttan üste kanal sırasıyla uygular.
 */
export function buildTimelineEffectClipsFilters(opts: {
  inLabel: string
  effectClips: readonly EffectClip[] | undefined
  lanes: LaneMap
  width: number
  height: number
}): ClipEffectsFilterResult {
  if (!opts.effectClips || opts.effectClips.length === 0) {
    return { parts: [], outLabel: opts.inLabel }
  }
  const active = opts.effectClips
    .filter((ec) => {
      if (!ec.enabled || ec.duration <= 0.02) return false
      const st = opts.lanes?.[ec.trackId]
      return !st?.hidden && !st?.muted
    })
    .slice()
    .sort((a, b) => {
      const rank = (t: string) => {
        const up = t.toUpperCase()
        const n = parseInt(up.replace(/^[A-Z]+/, ''), 10) || 1
        return up.startsWith('FX') ? 1000 + n : n
      }
      return rank(a.trackId) - rank(b.trackId)
    })

  if (active.length === 0) {
    return { parts: [], outLabel: opts.inLabel }
  }

  const parts: string[] = []
  let curLabel = opts.inLabel

  for (let i = 0; i < active.length; i++) {
    const ec = active[i]
    const inst: EffectInstance = {
      id: ec.id,
      effectType: ec.effectType,
      name: ec.name,
      enabled: ec.enabled,
      order: i,
      params: ec.params,
      keyframes: ec.keyframes
    }
    const baseL = `fxb_base_${i}`
    const inL = `fxb_in_${i}`
    const outL = `fxb_out_${i}`
    const fxRes = buildClipEffectsFilters({
      inLabel: `[${inL}]`,
      segId: `fxc_${i}`,
      clip: {
        duration: ec.duration,
        effects: [inst],
        keyframeEasing: ec.easing ?? 'ease-in-out'
      },
      width: opts.width,
      height: opts.height
    })
    if (fxRes.parts.length === 0) continue

    const t0 = Math.max(0, ec.startTime).toFixed(4)
    const t1 = Math.max(0, ec.startTime + ec.duration).toFixed(4)
    parts.push(`${curLabel}split=2[${baseL}][${inL}]`)
    parts.push(...fxRes.parts)
    parts.push(
      `[${baseL}]${fxRes.outLabel}overlay=enable='between(t,${t0},${t1})':shortest=1[${outL}]`
    )
    curLabel = `[${outL}]`
  }

  return { parts, outLabel: curLabel }
}
