import {
  clampGainDb,
  dbToLinear,
  normalizeAudioFxRack,
  sortVolumeKeyframes,
  type AudioFxRack,
  type AudioIrPreset,
  type VolumeKeyframe
} from '../../shared/audioAutomation'
import {
  getClipFadeInSec,
  getClipFadeOutSec,
  getClipVolumeKeyframes,
  type TimelineClip
} from '../../shared/timeline'

export function buildVolumeKeyframeExpr(
  keyframes: VolumeKeyframe[],
  fallbackDb = 0,
  timeVar = 't'
): string {
  if (!keyframes || keyframes.length === 0) {
    return dbToLinear(fallbackDb).toFixed(6)
  }
  const sorted = sortVolumeKeyframes(keyframes)
  if (sorted.length === 1) {
    return dbToLinear(sorted[0].gainDb).toFixed(6)
  }

  const firstLin = dbToLinear(sorted[0].gainDb).toFixed(6)
  const lastLin = dbToLinear(sorted[sorted.length - 1].gainDb).toFixed(6)
  const segs: string[] = []

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]
    const b = sorted[i + 1]
    const t0 = Math.max(0, a.timeSec).toFixed(4)
    const t1 = Math.max(0, b.timeSec).toFixed(4)
    const span = b.timeSec - a.timeSec
    const linA = dbToLinear(a.gainDb)
    const linB = dbToLinear(b.gainDb)

    let segExpr: string
    if (span <= 1e-5 || a.easing === 'hold' || Math.abs(linA - linB) < 1e-6) {
      segExpr = linA.toFixed(6)
    } else if (a.easing === 'easeInOut') {
      const diff = (linB - linA).toFixed(6)
      segExpr = `(${linA.toFixed(6)}+${diff}*0.5*(1-cos(PI*(${timeVar}-${t0})/${span.toFixed(4)})))`
    } else {
      const diff = (linB - linA).toFixed(6)
      segExpr = `(${linA.toFixed(6)}+${diff}*(${timeVar}-${t0})/${span.toFixed(4)})`
    }
    segs.push(`if(between(${timeVar},${t0},${t1}),${segExpr}`)
  }

  let expr = `if(lt(${timeVar},${Math.max(0, sorted[0].timeSec).toFixed(4)}),${firstLin},`
  for (const s of segs) {
    expr += `${s},`
  }
  expr += lastLin
  expr += ')'.repeat(segs.length + 1)
  return expr
}

export function buildAudioEqFilters(fx: AudioFxRack): string[] {
  if (!fx.eq.enabled) return []
  const out: string[] = []
  const hp = Math.max(20, Math.min(500, fx.eq.highPassHz))
  const lp = Math.max(800, Math.min(20000, fx.eq.lowPassHz))
  if (hp > 20.5) out.push(`highpass=f=${hp.toFixed(1)}`)
  if (Math.abs(fx.eq.lowGainDb) > 0.05) {
    out.push(`lowshelf=f=100:g=${Math.max(-12, Math.min(12, fx.eq.lowGainDb)).toFixed(2)}`)
  }
  if (Math.abs(fx.eq.midGainDb) > 0.05) {
    const mf = Math.max(250, Math.min(4000, fx.eq.midFreqHz)).toFixed(1)
    const mq = Math.max(0.5, Math.min(4, fx.eq.midQ)).toFixed(2)
    const mg = Math.max(-12, Math.min(12, fx.eq.midGainDb)).toFixed(2)
    out.push(`equalizer=f=${mf}:t=q:w=${mq}:g=${mg}`)
  }
  if (Math.abs(fx.eq.highGainDb) > 0.05) {
    out.push(`highshelf=f=8000:g=${Math.max(-12, Math.min(12, fx.eq.highGainDb)).toFixed(2)}`)
  }
  if (lp < 19900) out.push(`lowpass=f=${lp.toFixed(1)}`)
  return out
}

export function buildAudioCompressorFilter(fx: AudioFxRack): string | null {
  if (!fx.compressor.enabled) return null
  const th = Math.max(-40, Math.min(0, fx.compressor.thresholdDb)).toFixed(1)
  const ra = Math.max(1, Math.min(20, fx.compressor.ratio)).toFixed(2)
  const att = Math.max(1, Math.min(100, fx.compressor.attackMs)).toFixed(1)
  const rel = Math.max(20, Math.min(1000, fx.compressor.releaseMs)).toFixed(1)
  const mk = Math.max(0, Math.min(12, fx.compressor.makeupDb)).toFixed(1)
  return `acompressor=threshold=${th}dB:ratio=${ra}:attack=${att}:release=${rel}:makeup=${mk}dB`
}

export function buildConvolutionReverbGraph(opts: {
  inLabel: string
  irInputIdx: number
  fx: AudioFxRack
  outLabel: string
  uid: string
}): string[] {
  const { inLabel, irInputIdx, fx, outLabel, uid } = opts
  const wet = Math.max(0, Math.min(1, fx.reverb.wetMix))
  const dry = Math.max(0.25, 1 - wet * 0.5)
  const preDelayMs = Math.max(0, Math.min(80, Math.round(fx.reverb.preDelayMs)))
  const dryLbl = `[rev_dry_${uid}]`
  const wetInLbl = `[rev_wet_in_${uid}]`
  const dryOutLbl = `[rev_dry_g_${uid}]`
  const wetOutLbl = `[rev_wet_g_${uid}]`

  const delayFilter = preDelayMs > 0 ? `adelay=${preDelayMs}:all=1,` : ''
  return [
    `${inLabel}asplit=2${dryLbl}${wetInLbl}`,
    `${dryLbl}volume=${dry.toFixed(4)}${dryOutLbl}`,
    `${wetInLbl}${delayFilter}[${irInputIdx}:a]afir=dry=0:wet=10,volume=${wet.toFixed(4)}${wetOutLbl}`,
    `${dryOutLbl}${wetOutLbl}amix=inputs=2:duration=first:normalize=0${outLabel}`
  ]
}

export interface CompiledAudioTrackInput {
  clip: TimelineClip
  inputLabel: string
}

export interface CompileAudioFilterGraphOptions {
  tracks: CompiledAudioTrackInput[]
  irInputMap: Partial<Record<AudioIrPreset, number>>
  masterGainDb?: number
  loudnormFilter?: string
  outLabel?: string
}

export function compileAudioFilterGraph(opts: CompileAudioFilterGraphOptions): {
  filterParts: string[]
  finalLabel: string
} {
  const filterParts: string[] = []
  const trackLabels: string[] = []
  const outLabel = opts.outLabel ?? '[aout]'

  opts.tracks.forEach((tr, idx) => {
    const uid = `t${idx}`
    const c = tr.clip
    const chain: string[] = []

    // 1) Volume Keyframes (veya sabit gainDb)
    const vkfs = getClipVolumeKeyframes(c)
    if (vkfs.length > 0) {
      const expr = buildVolumeKeyframeExpr(vkfs, clampGainDb(c.gainDb), 't')
      chain.push(`volume='${expr}':eval=frame`)
    } else if (Math.abs(c.gainDb) > 0.05) {
      chain.push(`volume=${dbToLinear(c.gainDb).toFixed(6)}`)
    }

    // 2) Fade In / Fade Out
    const fi = getClipFadeInSec(c)
    const fo = getClipFadeOutSec(c)
    if (fi > 0.005) {
      chain.push(`afade=t=in:st=0:d=${Math.min(fi, c.duration).toFixed(4)}:curve=tri`)
    }
    if (fo > 0.005) {
      const d = Math.min(fo, c.duration)
      const st = Math.max(0, c.duration - d)
      chain.push(`afade=t=out:st=${st.toFixed(4)}:d=${d.toFixed(4)}:curve=tri`)
    }

    // 3) AudioFxRack (EQ + Compressor + Convolution Reverb)
    const rack = c.audioFx ? normalizeAudioFxRack(c.audioFx) : null
    if (rack) {
      chain.push(...buildAudioEqFilters(rack))
      const comp = buildAudioCompressorFilter(rack)
      if (comp) chain.push(comp)
    }

    // 4) Başlangıç gecikmesi (timeline offset)
    if (c.start > 0.001) {
      chain.push(`adelay=${Math.round(c.start * 1000)}:all=1`)
    }

    const preRevLabel = `[aud_pre_${uid}]`
    const finalTrackLabel = `[aud_tr_${uid}]`
    filterParts.push(`${tr.inputLabel}${chain.length > 0 ? chain.join(',') : 'anull'}${preRevLabel}`)

    const irIdx = rack?.reverb.enabled ? opts.irInputMap[rack.reverb.irPreset] : undefined
    if (rack && rack.reverb.enabled && rack.reverb.wetMix > 0.005 && irIdx !== undefined) {
      filterParts.push(
        ...buildConvolutionReverbGraph({
          inLabel: preRevLabel,
          irInputIdx: irIdx,
          fx: rack,
          outLabel: finalTrackLabel,
          uid
        })
      )
    } else {
      filterParts.push(`${preRevLabel}anull${finalTrackLabel}`)
    }
    trackLabels.push(finalTrackLabel)
  })

  const masterDb = opts.masterGainDb ?? 0
  const masterGainExpr =
    Math.abs(masterDb) > 0.05 ? `,volume=${dbToLinear(masterDb).toFixed(6)}` : ''
  const lnFilter = opts.loudnormFilter ? `,${opts.loudnormFilter.replace(/^,/, '')}` : ''

  if (trackLabels.length === 0) {
    filterParts.push(`anullsrc=r=48000:cl=stereo,atrim=0:0.1${masterGainExpr}${lnFilter}${outLabel}`)
  } else if (trackLabels.length === 1) {
    filterParts.push(`${trackLabels[0]}anull${masterGainExpr}${lnFilter}${outLabel}`)
  } else {
    filterParts.push(
      `${trackLabels.join('')}amix=inputs=${trackLabels.length}:duration=longest:dropout_transition=0:normalize=0${masterGainExpr}${lnFilter}${outLabel}`
    )
  }

  return { filterParts, finalLabel: outLabel }
}
