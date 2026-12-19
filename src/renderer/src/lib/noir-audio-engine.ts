/**
 * NoirAudio Engine — Web Audio API tabanlı gerçek zamanlı NLE ses işleme motoru.
 *
 * Özellikler:
 * - Tekil (singleton) 48kHz AudioContext yönetimi ve otomatik resume()
 * - WeakMap tabanlı HTMLMediaElement -> MediaElementAudioSourceNode önbelleği (InvalidStateError korumalı)
 * - Kanal/Slot bazlı DSP şeridi:
 *   1) Pre-Gain (+12 dB'ye kadar gerçek kazanç ve üçgen Fade In/Out zarfı)
 *   2) Noise Reduction (85Hz Highpass + 11.5kHz Lowpass + 4.5kHz Presence/Hiss yumuşatma)
 *   3) 3-Bant Parametrik EQ (100Hz Low · 1kHz Mid · 8kHz High + Bass Boost preset desteği)
 *   4) Compressor (DynamicsCompressorNode: threshold, ratio, 15ms attack, 180ms release)
 *   5) Reverb (60ms & 110ms çift kademeli yankı + 3.8kHz sönümleme, FFmpeg aecho uyumlu)
 *   6) Brickwall Limiter (Fast 20:1 DynamicsCompressorNode)
 *   7) Stereo Pan (StereoPannerNode: -100 Sol .. +100 Sağ)
 *   8) Post-Gain (Auto-Ducking, Mute/Solo ve A/B tampon geçişleri için 12ms yumuşatmalı)
 * - Master Bus (Master Fader -36..+12 dB + gerçek zamanlı AnalyserNode tepe/RMS ölçümü)
 */
import {
  dbToLinear,
  normalizeAudioFxRack,
  type AudioFxRack,
  type AudioIrPreset
} from '../../../shared/audioAutomation'
import { LruAudioBufferCache } from '../../../shared/resourcePools'
import {
  dbToGain,
  defaultAudioEffectsChain,
  type AudioEffectsChain,
  type AudioFxPreset,
  type TimelineClip
} from '../../../shared/timeline'

interface ChannelStripNodes {
  source: MediaElementAudioSourceNode
  preGain: GainNode
  hpf: BiquadFilterNode
  lpf: BiquadFilterNode
  hissDip: BiquadFilterNode
  eqLow: BiquadFilterNode
  eqMid: BiquadFilterNode
  eqHigh: BiquadFilterNode
  compressor: DynamicsCompressorNode
  makeupGain: GainNode
  dryGain: GainNode
  wetGain: GainNode
  preDelay: DelayNode
  convolver: ConvolverNode
  activeIrPreset: AudioIrPreset | null
  limiter: DynamicsCompressorNode
  panner: StereoPannerNode
  postGain: GainNode
  analyser: AnalyserNode
  meterBuf: Float32Array<ArrayBuffer>
}

export class NoirAudioEngine {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private masterAnalyser: AnalyserNode | null = null
  private masterMeterBuf: Float32Array<ArrayBuffer> | null = null
  private masterFreqBuf: Uint8Array<ArrayBuffer> | null = null
  private failed = false

  /** Bir HTMLMediaElement üzerinde createMediaElementSource yalnızca bir kez çağrılabilir */
  private readonly stripMap = new WeakMap<HTMLMediaElement, ChannelStripNodes>()
  /** Kanal kimliği (V1, A1, A2...) -> o kanalda en son aktif olan şerit (canlı VU/Peak okuması için) */
  private readonly activeLaneStrips = new Map<string, ChannelStripNodes>()
  /** Yüklenmiş Impulse Response / AudioBuffer önbelleği (64 MB LRU sınırı) */
  private readonly irBufferCache = new LruAudioBufferCache<AudioBuffer>(64 * 1024 * 1024)
  private readonly irLoading = new Set<AudioIrPreset>()

  /** Tek Ana Saat (Single Master Clock) için aktif AudioContext erişimi */
  public getAudioContext(): AudioContext | null {
    return this.ctx
  }

  public clearBufferCache(): void {
    this.irBufferCache.clear()
  }

  private loadIrBuffer(preset: AudioIrPreset, onLoaded?: (buf: AudioBuffer) => void): void {
    const cached = this.irBufferCache.get(preset)
    if (cached) {
      onLoaded?.(cached)
      return
    }
    if (this.irLoading.has(preset)) return
    const ctx = this.ctx
    if (!ctx) return
    this.irLoading.add(preset)
    void (async () => {
      try {
        const raw = await window.noircut?.audioReadIrWav?.(preset)
        if (raw && this.ctx) {
          const decoded = await this.ctx.decodeAudioData(raw.slice(0))
          this.irBufferCache.set(preset, decoded)
          onLoaded?.(decoded)
          return
        }
      } catch {
        // Fallback sentetik IR
      } finally {
        this.irLoading.delete(preset)
      }
      if (!this.ctx) return
      const dur = preset === 'small_room' ? 0.45 : preset === 'dark_corridor' ? 1.25 : preset === 'concrete_hall' ? 2.2 : 1.5
      const len = Math.floor(this.ctx.sampleRate * dur)
      const fb = this.ctx.createBuffer(2, len, this.ctx.sampleRate)
      for (let ch = 0; ch < 2; ch++) {
        const d = fb.getChannelData(ch)
        d[0] = 0.85
        for (let i = 1; i < len; i++) {
          d[i] = (Math.random() * 2 - 1) * Math.exp((-6.91 * i) / (this.ctx.sampleRate * dur)) * 0.35
        }
      }
      this.irBufferCache.set(preset, fb)
      onLoaded?.(fb)
    })()
  }

  private ensureContext(): AudioContext | null {
    if (this.failed) return null
    if (this.ctx) return this.ctx
    if (typeof window === 'undefined') return null
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) {
      this.failed = true
      return null
    }
    try {
      const ctx = new AudioCtx({ latencyHint: 'interactive', sampleRate: 48000 })
      const masterGain = ctx.createGain()
      masterGain.gain.value = 1

      const masterAnalyser = ctx.createAnalyser()
      masterAnalyser.fftSize = 256
      masterAnalyser.smoothingTimeConstant = 0.65

      masterGain.connect(masterAnalyser)
      masterAnalyser.connect(ctx.destination)

      this.ctx = ctx
      this.masterGain = masterGain
      this.masterAnalyser = masterAnalyser
      this.masterMeterBuf = new Float32Array(new ArrayBuffer(masterAnalyser.fftSize * 4))
      this.masterFreqBuf = new Uint8Array(new ArrayBuffer(masterAnalyser.frequencyBinCount))
      return ctx
    } catch {
      this.failed = true
      return null
    }
  }

  public resume(): void {
    const ctx = this.ensureContext()
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {})
    }
  }

  private getOrCreateStrip(el: HTMLMediaElement): ChannelStripNodes | null {
    const existing = this.stripMap.get(el)
    if (existing) return existing

    const ctx = this.ensureContext()
    if (!ctx || !this.masterGain) return null

    try {
      // crossOrigin özniteliği yoksa yerel noircut-media:// için güvenli olarak ata
      if (!el.crossOrigin) {
        el.crossOrigin = 'anonymous'
      }
      const source = ctx.createMediaElementSource(el)
      const preGain = ctx.createGain()
      preGain.gain.value = 1

      // 1) Noise Reduction filtreleri (varsayılan: şeffaf bypass)
      const hpf = ctx.createBiquadFilter()
      hpf.type = 'highpass'
      hpf.frequency.value = 10
      hpf.Q.value = 0.707

      const lpf = ctx.createBiquadFilter()
      lpf.type = 'lowpass'
      lpf.frequency.value = 22050
      lpf.Q.value = 0.707

      const hissDip = ctx.createBiquadFilter()
      hissDip.type = 'peaking'
      hissDip.frequency.value = 4500
      hissDip.Q.value = 1.8
      hissDip.gain.value = 0

      // 2) 5-Bant EQ (Highpass, Low Shelf @100Hz, Peaking Mid, High Shelf @8000Hz, Lowpass)
      const eqLow = ctx.createBiquadFilter()
      eqLow.type = 'lowshelf'
      eqLow.frequency.value = 100
      eqLow.gain.value = 0

      const eqMid = ctx.createBiquadFilter()
      eqMid.type = 'peaking'
      eqMid.frequency.value = 1000
      eqMid.Q.value = 1.0
      eqMid.gain.value = 0

      const eqHigh = ctx.createBiquadFilter()
      eqHigh.type = 'highshelf'
      eqHigh.frequency.value = 8000
      eqHigh.gain.value = 0

      // 3) Compressor + Makeup Gain
      const compressor = ctx.createDynamicsCompressor()
      compressor.threshold.value = 0
      compressor.knee.value = 6
      compressor.ratio.value = 1
      compressor.attack.value = 0.012
      compressor.release.value = 0.18

      const makeupGain = ctx.createGain()
      makeupGain.gain.value = 1

      // 4) Konvolüsyon Reverb (DryGain + PreDelay + ConvolverNode + WetGain)
      const dryGain = ctx.createGain()
      dryGain.gain.value = 1

      const wetGain = ctx.createGain()
      wetGain.gain.value = 0

      const preDelay = ctx.createDelay(0.25)
      preDelay.delayTime.value = 0.012

      const convolver = ctx.createConvolver()
      convolver.normalize = true

      // 5) Brickwall Limiter (hızlı 20:1 kompresör)
      const limiter = ctx.createDynamicsCompressor()
      limiter.threshold.value = 0
      limiter.knee.value = 0
      limiter.ratio.value = 1
      limiter.attack.value = 0.001
      limiter.release.value = 0.06

      // 6) Stereo Pan & Post-Gain & Kanal Analyser
      const panner = ctx.createStereoPanner()
      panner.pan.value = 0

      const postGain = ctx.createGain()
      postGain.gain.value = 1

      const analyser = ctx.createAnalyser()
      analyser.fftSize = 256
      analyser.smoothingTimeConstant = 0.65

      // Sabit Bağlantı Topolojisi (parametre/bypass değişiminde grafik yeniden kurulmaz)
      source.connect(preGain)
      preGain.connect(hpf)
      hpf.connect(lpf)
      lpf.connect(hissDip)
      hissDip.connect(eqLow)
      eqLow.connect(eqMid)
      eqMid.connect(eqHigh)
      eqHigh.connect(compressor)
      compressor.connect(makeupGain)

      // Kuru (Dry) hat
      makeupGain.connect(dryGain)
      dryGain.connect(limiter)

      // Islak (Wet Convolution Reverb) hat
      makeupGain.connect(preDelay)
      preDelay.connect(convolver)
      convolver.connect(wetGain)
      wetGain.connect(limiter)

      limiter.connect(panner)
      panner.connect(postGain)
      postGain.connect(analyser)
      analyser.connect(this.masterGain)

      const strip: ChannelStripNodes = {
        source,
        preGain,
        hpf,
        lpf,
        hissDip,
        eqLow,
        eqMid,
        eqHigh,
        compressor,
        makeupGain,
        dryGain,
        wetGain,
        preDelay,
        convolver,
        activeIrPreset: null,
        limiter,
        panner,
        postGain,
        analyser,
        meterBuf: new Float32Array(new ArrayBuffer(analyser.fftSize * 4))
      }
      this.stripMap.set(el, strip)
      return strip
    } catch {
      return null
    }
  }

  /**
   * Her RAF / syncElement adımında ilgili HTMLMediaElement'in kazanç, pan, fade,
   * auto-ducking, DSP zinciri ve master bus parametrelerini tıklamasız (smoothed) günceller.
   * Web Audio bağlanabilmişse `true`, fallback (HTML5 el.volume) gerekiyorsa `false` döner.
   */
  public syncElementAudio(
    el: HTMLMediaElement,
    clip: TimelineClip | undefined,
    clipLinearGain: number,
    postMultiplier: number,
    masterGainDb: number,
    isSilent: boolean
  ): boolean {
    const strip = this.getOrCreateStrip(el)
    if (!strip || !this.ctx || !this.masterGain) return false

    const now = this.ctx.currentTime
    const tau = 0.012 // 12ms tıklama önleyici yumuşatma sabiti

    // Master Bus kazancını güncelle (-36..+12 dB)
    const masterLin = dbToGain(masterGainDb)
    this.masterGain.gain.setTargetAtTime(masterLin, now, tau)

    if (!clip || isSilent) {
      strip.postGain.gain.setTargetAtTime(0, now, 0.008)
      return true
    }

    // HTML5 medya elementinin kendi sesini 1.0'da sabit tut (+12 dB headroom Web Audio preGain üzerinden sağlanır)
    el.muted = false
    if (Math.abs(el.volume - 1) > 0.01) {
      el.volume = 1
    }

    this.activeLaneStrips.set(clip.lane, strip)

    const fx: AudioEffectsChain = clip.audioEffects ?? defaultAudioEffectsChain()
    const rack: AudioFxRack | null = clip.audioFx ? normalizeAudioFxRack(clip.audioFx) : null
    const preset: AudioFxPreset = clip.audioPreset ?? 'none'

    // 1) Pre-Gain (10 ms mikro rampa ile çıtırtı/click önleme)
    const safePreGain = Math.max(0, Math.min(4.5, clipLinearGain))
    strip.preGain.gain.cancelScheduledValues(now)
    strip.preGain.gain.setTargetAtTime(safePreGain, now, 0.01)

    // 2) 5-Bant EQ (yeni AudioFxRack veya eski AudioEffectsChain + Denoise/BassBoost)
    const denoiseOn = Boolean(fx.noiseReduction || preset === 'denoise')
    const lowBoost = preset === 'bass-boost' ? 7 : 0
    if (rack) {
      const eq = rack.eq
      strip.hpf.frequency.setTargetAtTime(eq.enabled ? Math.max(20, Math.min(500, eq.highPassHz)) : denoiseOn ? 85 : 10, now, tau)
      strip.lpf.frequency.setTargetAtTime(eq.enabled ? Math.max(800, Math.min(20000, eq.lowPassHz)) : denoiseOn ? 11500 : 22050, now, tau)
      strip.hissDip.gain.setTargetAtTime(denoiseOn ? -2.5 : 0, now, tau)
      strip.eqLow.gain.setTargetAtTime(eq.enabled ? Math.max(-12, Math.min(12, eq.lowGainDb)) + lowBoost : lowBoost, now, tau)
      strip.eqMid.frequency.setTargetAtTime(eq.enabled ? Math.max(250, Math.min(4000, eq.midFreqHz)) : 1000, now, tau)
      strip.eqMid.Q.setTargetAtTime(eq.enabled ? Math.max(0.5, Math.min(4, eq.midQ)) : 1.0, now, tau)
      strip.eqMid.gain.setTargetAtTime(eq.enabled ? Math.max(-12, Math.min(12, eq.midGainDb)) : 0, now, tau)
      strip.eqHigh.gain.setTargetAtTime(eq.enabled ? Math.max(-12, Math.min(12, eq.highGainDb)) : 0, now, tau)
    } else {
      strip.hpf.frequency.setTargetAtTime(denoiseOn ? 85 : 10, now, tau)
      strip.lpf.frequency.setTargetAtTime(denoiseOn ? 11500 : 22050, now, tau)
      strip.hissDip.gain.setTargetAtTime(denoiseOn ? -2.5 : 0, now, tau)
      strip.eqLow.gain.setTargetAtTime(
        Math.max(-18, Math.min(18, (fx.eqLowDb || 0) + lowBoost)),
        now,
        tau
      )
      strip.eqMid.frequency.setTargetAtTime(1000, now, tau)
      strip.eqMid.Q.setTargetAtTime(1.2, now, tau)
      strip.eqMid.gain.setTargetAtTime(Math.max(-18, Math.min(18, fx.eqMidDb || 0)), now, tau)
      strip.eqHigh.gain.setTargetAtTime(Math.max(-18, Math.min(18, fx.eqHighDb || 0)), now, tau)
    }

    // 3) Compressor + Makeup Gain
    if (rack ? rack.compressor.enabled : fx.compressorEnabled) {
      const comp = rack?.compressor
      strip.compressor.threshold.setTargetAtTime(
        Math.max(-60, Math.min(0, comp ? comp.thresholdDb : fx.compressorThresholdDb ?? -18)),
        now,
        tau
      )
      strip.compressor.ratio.setTargetAtTime(
        Math.max(1, Math.min(20, comp ? comp.ratio : fx.compressorRatio ?? 3)),
        now,
        tau
      )
      strip.compressor.attack.setTargetAtTime(
        Math.max(0.001, Math.min(0.1, (comp ? comp.attackMs : 15) / 1000)),
        now,
        tau
      )
      strip.compressor.release.setTargetAtTime(
        Math.max(0.02, Math.min(1.0, (comp ? comp.releaseMs : 180) / 1000)),
        now,
        tau
      )
      strip.makeupGain.gain.setTargetAtTime(
        comp ? dbToLinear(Math.max(0, Math.min(12, comp.makeupDb))) : 1,
        now,
        tau
      )
    } else {
      strip.compressor.threshold.setTargetAtTime(0, now, tau)
      strip.compressor.ratio.setTargetAtTime(1, now, tau)
      strip.makeupGain.gain.setTargetAtTime(1, now, tau)
    }

    // 4) Konvolüsyon Reverb
    const revEnabled = rack ? rack.reverb.enabled && rack.reverb.wetMix > 0.005 : fx.reverbMix > 1
    if (revEnabled) {
      const irPreset: AudioIrPreset = rack ? rack.reverb.irPreset : 'small_room'
      const wet = rack ? Math.max(0, Math.min(1, rack.reverb.wetMix)) : Math.max(0, Math.min(1, fx.reverbMix / 100))
      const preDelaySec = rack ? Math.max(0, Math.min(0.08, rack.reverb.preDelayMs / 1000)) : 0.012
      strip.preDelay.delayTime.setTargetAtTime(preDelaySec, now, tau)
      strip.dryGain.gain.setTargetAtTime(Math.max(0.25, 1 - wet * 0.5), now, tau)
      strip.wetGain.gain.setTargetAtTime(wet, now, tau)
      if (strip.activeIrPreset !== irPreset) {
        strip.activeIrPreset = irPreset
        this.loadIrBuffer(irPreset, (buf) => {
          strip.convolver.buffer = buf
        })
      }
    } else {
      strip.dryGain.gain.setTargetAtTime(1, now, tau)
      strip.wetGain.gain.setTargetAtTime(0, now, tau)
    }

    // 6) Brickwall Limiter
    if (fx.limiterEnabled) {
      strip.limiter.threshold.setTargetAtTime(
        Math.max(-24, Math.min(0, fx.limiterCeilingDb ?? -1)),
        now,
        tau
      )
      strip.limiter.ratio.setTargetAtTime(20, now, tau)
    } else {
      strip.limiter.threshold.setTargetAtTime(0, now, tau)
      strip.limiter.ratio.setTargetAtTime(1, now, tau)
    }

    // 7) Stereo Pan (-100..+100 -> -1..+1)
    const panNorm = Math.max(-1, Math.min(1, (clip.pan ?? 0) / 100))
    strip.panner.pan.setTargetAtTime(panNorm, now, tau)

    // 8) Post-Gain (Auto-Ducking & Kanal Audibility)
    strip.postGain.gain.setTargetAtTime(Math.max(0, Math.min(2, postMultiplier)), now, tau)

    return true
  }

  /** İlgili kanalın gerçek zamanlı DSP sonrası tepe (peak dBFS) değerini okur (yoksa null). */
  public readLanePeakDb(laneId: string): number | null {
    const strip = this.activeLaneStrips.get(laneId)
    if (!strip || !this.ctx || this.ctx.state !== 'running') return null
    strip.analyser.getFloatTimeDomainData(strip.meterBuf)
    let peak = 0
    for (let i = 0; i < strip.meterBuf.length; i++) {
      const abs = Math.abs(strip.meterBuf[i])
      if (abs > peak) peak = abs
    }
    if (peak <= 0.0001) return -60
    return Math.max(-60, Math.min(6, 20 * Math.log10(peak)))
  }

  /** Master Bus gerçek zamanlı DSP sonrası tepe (peak dBFS) değerini okur (yoksa null). */
  public readMasterPeakDb(): number | null {
    if (!this.masterAnalyser || !this.masterMeterBuf || !this.ctx || this.ctx.state !== 'running') {
      return null
    }
    this.masterAnalyser.getFloatTimeDomainData(this.masterMeterBuf)
    let peak = 0
    for (let i = 0; i < this.masterMeterBuf.length; i++) {
      const abs = Math.abs(this.masterMeterBuf[i])
      if (abs > peak) peak = abs
    }
    if (peak <= 0.0001) return -60
    return Math.max(-60, Math.min(6, 20 * Math.log10(peak)))
  }

  /** Master Bus canlı FFT frekans spektrumunu `bars` adet 0..1 çubuk olarak döndürür. */
  public readMasterSpectrum(bars = 24): number[] | null {
    if (!this.masterAnalyser || !this.masterFreqBuf || !this.ctx || this.ctx.state !== 'running') {
      return null
    }
    this.masterAnalyser.getByteFrequencyData(this.masterFreqBuf)
    const n = this.masterFreqBuf.length
    if (n === 0 || bars <= 0) return null
    const out: number[] = []
    for (let i = 0; i < bars; i++) {
      // Logaritmik frekans dağılımı (alt ve orta frekanslarda daha hassas çözünürlük)
      const f0 = Math.floor(Math.pow(i / bars, 1.35) * (n * 0.85))
      const f1 = Math.max(f0 + 1, Math.floor(Math.pow((i + 1) / bars, 1.35) * (n * 0.85)))
      let maxVal = 0
      for (let b = f0; b < Math.min(n, f1); b++) {
        if (this.masterFreqBuf[b] > maxVal) maxVal = this.masterFreqBuf[b]
      }
      out.push(Math.max(0.04, Math.min(1, maxVal / 255)))
    }
    return out
  }
}

export const noirAudioEngine = new NoirAudioEngine()
