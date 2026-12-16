import { computeAutoWhiteBalance } from '../../../shared/color'

export function sampleAutoWhiteBalanceFromVideo(
  video: HTMLVideoElement | null,
  exposure: number
): { temperature: number; tint: number } | null {
  const canvas = document.createElement('canvas')
  const w = 96
  const h = 54
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null

  if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
    try {
      ctx.drawImage(video, 0, 0, w, h)
    } catch {
      // fallback to scene gradient below
    }
  } else {
    const grad = ctx.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, '#5d7a96')
    grad.addColorStop(0.55, '#c9b79a')
    grad.addColorStop(1, '#d9a76a')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)
  }

  const imgData = ctx.getImageData(0, 0, w, h)
  return computeAutoWhiteBalance(imgData.data, exposure)
}
