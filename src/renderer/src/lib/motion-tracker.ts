import { findBestPatchOffset } from '../../../shared/motion-track'
import { round3, type ClipMask, type ClipMaskKeyframe, type TimelineClip } from '../../../shared/timeline'

const TRACK_W = 160
const TRACK_H = 90

function seekVideoElement(video: HTMLVideoElement, targetSec: number): Promise<void> {
  return new Promise((resolve) => {
    const clamped = Math.max(0, Math.min(video.duration || targetSec, targetSec))
    if (Math.abs(video.currentTime - clamped) < 0.01 && video.readyState >= 2) {
      resolve()
      return
    }
    let done = false
    const finish = () => {
      if (done) return
      done = true
      video.removeEventListener('seeked', finish)
      resolve()
    }
    video.addEventListener('seeked', finish, { once: true })
    setTimeout(finish, 350)
    try {
      video.currentTime = clamped
    } catch {
      finish()
    }
  })
}

function captureLumaBuffer(
  video: HTMLVideoElement,
  ctx: CanvasRenderingContext2D
): Uint8Array {
  ctx.drawImage(video, 0, 0, TRACK_W, TRACK_H)
  const rgba = ctx.getImageData(0, 0, TRACK_W, TRACK_H).data
  const luma = new Uint8Array(TRACK_W * TRACK_H)
  for (let i = 0, j = 0; i < luma.length; i++, j += 4) {
    luma[i] = Math.round(0.2126 * rgba[j] + 0.7152 * rgba[j + 1] + 0.0722 * rgba[j + 2])
  }
  return luma
}

/**
 * Seçili video klibi boyunca Power Window maskesini kareler arası 2B blok eşleştirmeyle takip eder
 * ve `ClipMaskKeyframe[]` listesi üretir.
 */
export async function trackVideoMaskRegion(
  videoUrl: string,
  clip: TimelineClip,
  initialMask: ClipMask,
  onProgress?: (pct: number) => void
): Promise<ClipMaskKeyframe[]> {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.crossOrigin = 'anonymous'
  video.preload = 'auto'
  video.src = videoUrl

  await new Promise<void>((resolve, reject) => {
    const onOk = () => resolve()
    const onErr = () => reject(new Error('Video yüklenemedi'))
    video.addEventListener('loadeddata', onOk, { once: true })
    video.addEventListener('error', onErr, { once: true })
    setTimeout(onOk, 2500)
  })

  const canvas = document.createElement('canvas')
  canvas.width = TRACK_W
  canvas.height = TRACK_H
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return []

  const spd = Math.max(0.25, Math.min(4, (clip.speed ?? 100) / 100))
  const stepSec = Math.max(0.25, clip.duration / 48)
  const sampleTimes: number[] = []
  for (let lt = 0; lt <= clip.duration + 0.001; lt += stepSec) {
    sampleTimes.push(round3(Math.min(clip.duration, lt)))
  }
  if (sampleTimes[sampleTimes.length - 1] < clip.duration - 0.05) {
    sampleTimes.push(round3(clip.duration))
  }

  let curX = initialMask.x
  let curY = initialMask.y
  const boxW = Math.max(8, Math.round((initialMask.w / 100) * TRACK_W))
  const boxH = Math.max(8, Math.round((initialMask.h / 100) * TRACK_H))
  const keyframes: ClipMaskKeyframe[] = []
  let prevLuma: Uint8Array | null = null

  for (let i = 0; i < sampleTimes.length; i++) {
    const lt = sampleTimes[i]
    const srcTime = clip.in + lt * spd
    await seekVideoElement(video, srcTime)
    const luma = captureLumaBuffer(video, ctx)

    if (prevLuma) {
      const cxPx = (curX / 100) * TRACK_W
      const cyPx = (curY / 100) * TRACK_H
      const { dx, dy } = findBestPatchOffset(
        prevLuma,
        luma,
        TRACK_W,
        TRACK_H,
        cxPx,
        cyPx,
        boxW,
        boxH,
        14
      )
      curX = Math.max(2, Math.min(98, round3(curX + (dx / TRACK_W) * 100)))
      curY = Math.max(2, Math.min(98, round3(curY + (dy / TRACK_H) * 100)))
    }

    keyframes.push({
      time: lt,
      x: curX,
      y: curY,
      w: initialMask.w,
      h: initialMask.h
    })
    prevLuma = luma
    onProgress?.(Math.round(((i + 1) / sampleTimes.length) * 100))
  }

  video.src = ''
  return keyframes
}
