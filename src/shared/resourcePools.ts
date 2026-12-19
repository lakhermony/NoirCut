/**
 * Bellek ve GPU/Dekoder hijyeni için sınırlı LRU havuzları:
 * 1. LruVideoDecoderPool: Aynı anda en fazla N (varsayılan 8) `<video>` dekoderini canlı tutar;
 *    tahliye edilenleri `pause()`, `removeAttribute('src')`, `load()` ile temizler.
 * 2. LruAudioBufferCache: Çözülmüş ses tamponlarını belirli byte bütçesi (varsayılan 64 MB)
 *    içinde tutar; aşılınca en az kullanılan (LRU) tamponları tahliye eder.
 */

export interface DisposableVideoLike {
  pause(): void
  removeAttribute(name: string): void
  load(): void
}

export function disposeVideoElement(el: DisposableVideoLike | null | undefined): void {
  if (!el) return
  try {
    el.pause()
  } catch {
    // sessiz geç
  }
  try {
    el.removeAttribute('src')
    el.load()
  } catch {
    // sessiz geç
  }
}

export class LruVideoDecoderPool<T extends DisposableVideoLike = DisposableVideoLike> {
  private readonly maxSize: number
  private readonly entries = new Map<string, T>()
  private readonly onEvict?: (key: string, el: T) => void

  constructor(maxSize = 8, onEvict?: (key: string, el: T) => void) {
    this.maxSize = Math.max(1, Math.trunc(maxSize))
    this.onEvict = onEvict
  }

  get size(): number {
    return this.entries.size
  }

  keys(): string[] {
    return Array.from(this.entries.keys())
  }

  get(key: string): T | undefined {
    const existing = this.entries.get(key)
    if (!existing) return undefined
    // MRU konumuna taşı
    this.entries.delete(key)
    this.entries.set(key, existing)
    return existing
  }

  acquire(key: string, factory: () => T): T {
    const existing = this.get(key)
    if (existing) return existing

    while (this.entries.size >= this.maxSize) {
      const oldestKey = this.entries.keys().next().value
      if (oldestKey === undefined) break
      this.evictKey(oldestKey)
    }

    const created = factory()
    this.entries.set(key, created)
    return created
  }

  private evictKey(key: string): void {
    const el = this.entries.get(key)
    if (!el) return
    this.entries.delete(key)
    disposeVideoElement(el)
    this.onEvict?.(key, el)
  }

  release(key: string): boolean {
    if (!this.entries.has(key)) return false
    this.evictKey(key)
    return true
  }

  clear(): void {
    for (const key of Array.from(this.entries.keys())) {
      this.evictKey(key)
    }
  }
}

export interface SizedAudioBufferLike {
  readonly numberOfChannels?: number
  readonly length?: number
  readonly byteLength?: number
}

export function estimateAudioBufferBytes(buf: SizedAudioBufferLike): number {
  if (typeof buf.byteLength === 'number' && Number.isFinite(buf.byteLength) && buf.byteLength >= 0) {
    return buf.byteLength
  }
  const ch = typeof buf.numberOfChannels === 'number' ? buf.numberOfChannels : 2
  const len = typeof buf.length === 'number' ? buf.length : 0
  return Math.max(0, ch * len * 4) // Float32 PCM = 4 byte/örnek
}

export class LruAudioBufferCache<T extends SizedAudioBufferLike = SizedAudioBufferLike> {
  private readonly maxBytes: number
  private readonly entries = new Map<string, { value: T; bytes: number }>()
  private currentBytes = 0
  private readonly onEvict?: (key: string, value: T) => void

  constructor(maxBytes = 64 * 1024 * 1024, onEvict?: (key: string, value: T) => void) {
    this.maxBytes = Math.max(1024, Math.trunc(maxBytes))
    this.onEvict = onEvict
  }

  get size(): number {
    return this.entries.size
  }

  get totalBytes(): number {
    return this.currentBytes
  }

  keys(): string[] {
    return Array.from(this.entries.keys())
  }

  get(key: string): T | undefined {
    const hit = this.entries.get(key)
    if (!hit) return undefined
    this.entries.delete(key)
    this.entries.set(key, hit)
    return hit.value
  }

  set(key: string, value: T): void {
    const bytes = estimateAudioBufferBytes(value)
    if (this.entries.has(key)) {
      const prev = this.entries.get(key)!
      this.currentBytes -= prev.bytes
      this.entries.delete(key)
    }

    while (this.entries.size > 0 && this.currentBytes + bytes > this.maxBytes) {
      const oldestKey = this.entries.keys().next().value
      if (oldestKey === undefined) break
      const oldest = this.entries.get(oldestKey)!
      this.entries.delete(oldestKey)
      this.currentBytes -= oldest.bytes
      this.onEvict?.(oldestKey, oldest.value)
    }

    this.entries.set(key, { value, bytes })
    this.currentBytes += bytes
  }

  delete(key: string): boolean {
    const hit = this.entries.get(key)
    if (!hit) return false
    this.entries.delete(key)
    this.currentBytes -= hit.bytes
    this.onEvict?.(key, hit.value)
    return true
  }

  clear(): void {
    for (const [key, hit] of Array.from(this.entries.entries())) {
      this.entries.delete(key)
      this.currentBytes -= hit.bytes
      this.onEvict?.(key, hit.value)
    }
    this.currentBytes = 0
  }
}
