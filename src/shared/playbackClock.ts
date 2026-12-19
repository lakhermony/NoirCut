/**
 * Tek Ana Saat (Single Master Clock):
 * - Oynatma modunda donanım ses saati (`AudioContext.currentTime`) tek otoritedir.
 * - AudioContext yoksa veya askıdaysa `performance.now()` fallback'ine kesintisiz geçer.
 * - Duraklatma / Scrub modunda doğrudan kullanıcı playhead zamanını döndürür.
 * - Video öğeleri saati yönetmez, yalnızca eşiği aşan kaymalarda (drift) düzeltilir.
 */

export interface AudioClockSource {
  readonly currentTime: number
  readonly state?: 'running' | 'suspended' | 'closed' | 'interrupted'
}

export const DRIFT_THRESHOLD_PLAYING_SEC = 0.06
export const DRIFT_THRESHOLD_PAUSED_SEC = 0.01

export function shouldSeekMediaElement(
  mediaCurrentTime: number,
  targetClipTime: number,
  isPlaying: boolean
): boolean {
  if (!Number.isFinite(mediaCurrentTime) || !Number.isFinite(targetClipTime)) return true
  const threshold = isPlaying ? DRIFT_THRESHOLD_PLAYING_SEC : DRIFT_THRESHOLD_PAUSED_SEC
  return Math.abs(mediaCurrentTime - targetClipTime) > threshold
}

export class PlaybackClock {
  private playing = false
  private playbackRate = 1
  private anchorTimelineTime = 0
  private anchorClockSec = 0
  private anchorKind: 'audio' | 'perf' = 'perf'
  private pausedTime = 0
  private audioSource: AudioClockSource | null = null
  private readonly nowMsFn: () => number

  constructor(nowMsFn?: () => number) {
    this.nowMsFn =
      nowMsFn ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()))
  }

  private isAudioRunning(): boolean {
    return Boolean(
      this.audioSource &&
        this.audioSource.state === 'running' &&
        Number.isFinite(this.audioSource.currentTime)
    )
  }

  private readClock(kind: 'audio' | 'perf'): number {
    if (kind === 'audio' && this.audioSource) {
      return this.audioSource.currentTime
    }
    return this.nowMsFn() / 1000
  }

  private reanchor(timelineTime: number): void {
    const safeT = Math.max(0, Number.isFinite(timelineTime) ? timelineTime : 0)
    this.anchorTimelineTime = safeT
    this.pausedTime = safeT
    if (this.isAudioRunning()) {
      this.anchorKind = 'audio'
      this.anchorClockSec = this.readClock('audio')
    } else {
      this.anchorKind = 'perf'
      this.anchorClockSec = this.readClock('perf')
    }
  }

  setAudioSource(source: AudioClockSource | null): void {
    if (this.playing) {
      const current = this.getTime()
      this.audioSource = source
      this.reanchor(current)
    } else {
      this.audioSource = source
    }
  }

  start(timelineTime: number, playbackRate = 1): void {
    this.playbackRate = Number.isFinite(playbackRate) && playbackRate !== 0 ? playbackRate : 1
    this.playing = true
    this.reanchor(timelineTime)
  }

  setRate(playbackRate: number): void {
    const nextRate = Number.isFinite(playbackRate) && playbackRate !== 0 ? playbackRate : 1
    if (this.playing) {
      const cur = this.getTime()
      this.playbackRate = nextRate
      this.reanchor(cur)
    } else {
      this.playbackRate = nextRate
    }
  }

  seek(timelineTime: number): void {
    const safeT = Math.max(0, Number.isFinite(timelineTime) ? timelineTime : 0)
    this.pausedTime = safeT
    if (this.playing) {
      this.reanchor(safeT)
    }
  }

  pause(timelineTime?: number): number {
    const frozen =
      timelineTime !== undefined && Number.isFinite(timelineTime)
        ? Math.max(0, timelineTime)
        : this.getTime()
    this.playing = false
    this.pausedTime = frozen
    this.anchorTimelineTime = frozen
    return frozen
  }

  get isPlaying(): boolean {
    return this.playing
  }

  get clockSourceKind(): 'audio' | 'perf' {
    return this.anchorKind
  }

  getTime(): number {
    if (!this.playing) {
      return this.pausedTime
    }

    const audioRunning = this.isAudioRunning()
    // Ses bağlamı askıya alındıysa veya yeni açıldıysa kesintisiz yeniden çıpala
    if (this.anchorKind === 'audio' && !audioRunning) {
      const elapsed = Math.max(0, this.readClock('audio') - this.anchorClockSec)
      const current = Math.max(0, this.anchorTimelineTime + elapsed * this.playbackRate)
      this.anchorTimelineTime = current
      this.anchorKind = 'perf'
      this.anchorClockSec = this.readClock('perf')
      return current
    }
    if (this.anchorKind === 'perf' && audioRunning) {
      const elapsed = this.readClock('perf') - this.anchorClockSec
      const current = Math.max(0, this.anchorTimelineTime + elapsed * this.playbackRate)
      this.anchorTimelineTime = current
      this.anchorKind = 'audio'
      this.anchorClockSec = this.readClock('audio')
      return current
    }

    const nowClock = this.readClock(this.anchorKind)
    const elapsed = nowClock - this.anchorClockSec
    return Math.max(0, this.anchorTimelineTime + elapsed * this.playbackRate)
  }
}
