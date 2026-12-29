/**
 * Akıllı 4K/Ağır Medya Proxy Sınıflandırması ve Önbellek Boyut Yardımcıları.
 * Hem Main Process (disk tarama/temizlik) hem Renderer (UI öneri kartı) tarafından paylaşılır.
 */
import type { MediaItem } from './types'

export type CacheCategoryId = 'proxies' | 'autosaves' | 'backups' | 'temp'

export interface CacheCategoryStats {
  id: CacheCategoryId
  label: string
  description: string
  path: string
  bytes: number
  fileCount: number
}

export interface CacheUsageReport {
  totalBytes: number
  totalFiles: number
  categories: CacheCategoryStats[]
  scannedAt: number
}

export interface CacheClearResult {
  ok: boolean
  freedBytes: number
  removedFiles: number
  usage: CacheUsageReport
  error?: string
}

export interface HeavyMediaAssessment {
  isHeavy: boolean
  reasons: string[]
  recommendedScale: '1/2' | '1/4'
  needsGeneration: boolean
}

export interface HeavyMediaSummary {
  items: MediaItem[]
  mediaIds: string[]
  reasons: string[]
  recommendedScale: '1/2' | '1/4'
}

const HEAVY_CODECS = new Set([
  'hevc',
  'h265',
  'h.265',
  'prores',
  'dnxhd',
  'dnxhr',
  'av1',
  'vp9',
  'mjpeg',
  'rawvideo'
])

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let val = bytes
  let idx = 0
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024
    idx++
  }
  return idx === 0 ? `${Math.round(val)} B` : `${val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`
}

/**
 * Bir medya öğesinin 4K, HEVC/H.265/ProRes veya yüksek bit hızlı ağır medya olup olmadığını sınıflandırır.
 */
export function classifyHeavyMedia(item: MediaItem): HeavyMediaAssessment {
  if (item.mediaKind === 'audio' || item.mediaKind === 'image' || item.isOffline) {
    return { isHeavy: false, reasons: [], recommendedScale: '1/2', needsGeneration: false }
  }

  const reasons: string[] = []
  const maxDim = Math.max(item.width || 0, item.height || 0)
  const minDim = Math.min(item.width || 0, item.height || 0)
  const is4kOrAbove = maxDim >= 3840 || minDim >= 2160
  const isOver1080p = maxDim > 1920 || minDim > 1088

  if (is4kOrAbove) {
    reasons.push(`4K+ (${item.width}×${item.height})`)
  } else if (isOver1080p) {
    reasons.push(`2K+ (${item.width}×${item.height})`)
  }

  const codecLow = (item.codec || '').toLowerCase()
  if (HEAVY_CODECS.has(codecLow) || codecLow.includes('hevc') || codecLow.includes('prores')) {
    reasons.push(item.codec.toUpperCase())
  }

  if (item.fileSize && item.duration > 0.5) {
    const estBitrateMbps = (item.fileSize * 8) / item.duration / 1_000_000
    if (estBitrateMbps > 24) {
      reasons.push(`${Math.round(estBitrateMbps)} Mbps`)
    }
  }

  const isHeavy = reasons.length > 0 || Boolean(item.needsProxy)
  if (isHeavy && reasons.length === 0) {
    reasons.push('Yüksek Karmaşıklık')
  }

  const recommendedScale: '1/2' | '1/4' = is4kOrAbove ? '1/4' : '1/2'
  const needsGeneration =
    isHeavy && item.proxyState !== 'ready' && item.proxyState !== 'building'

  return { isHeavy, reasons, recommendedScale, needsGeneration }
}

/**
 * Medya havuzunda henüz proxy'si üretilmemiş 4K/ağır klipleri özetler.
 */
export function findHeavyMediaNeedingProxy(mediaList: MediaItem[]): HeavyMediaSummary {
  const items: MediaItem[] = []
  const reasonSet = new Set<string>()
  let has4k = false

  for (const m of mediaList) {
    const res = classifyHeavyMedia(m)
    if (res.needsGeneration) {
      items.push(m)
      for (const r of res.reasons) reasonSet.add(r)
      if (res.recommendedScale === '1/4') has4k = true
    }
  }

  return {
    items,
    mediaIds: items.map((m) => m.id),
    reasons: Array.from(reasonSet).slice(0, 3),
    recommendedScale: has4k ? '1/4' : '1/2'
  }
}
