import type { Lut3D } from './lut'

export interface ParsedCubeLut extends Lut3D {
  domainMin: [number, number, number]
  domainMax: [number, number, number]
  /** WebGL2 TEXTURE_3D yüklemesine hazır RGBA Float32Array (uzunluk = size^3 * 4, x=R, y=G, z=B) */
  rgbaFloat32: Float32Array
}

/**
 * Standart Adobe / DaVinci Resolve `.cube` 3D LUT ayrıştırıcısı.
 * - TITLE, LUT_3D_SIZE, DOMAIN_MIN, DOMAIN_MAX başlıklarını okur.
 * - # yorum satırlarını ve boş satırları atlar.
 * - LUT_1D_SIZE tespitinde açıklayıcı hata fırlatır.
 * - Veri satırı sayısının tam olarak size^3 olduğunu doğrular.
 */
export function parseCubeLutStrict(
  content: string,
  id = `lut-${Date.now().toString(36)}`,
  fallbackName = 'Custom 3D LUT'
): ParsedCubeLut {
  const lines = content.split(/\r?\n/)
  let size = 0
  let title = fallbackName
  let domainMin: [number, number, number] = [0, 0, 0]
  let domainMax: [number, number, number] = [1, 1, 1]
  const rawTriplets: number[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line || line.startsWith('#')) continue

    if (/^LUT_1D_SIZE\b/i.test(line)) {
      throw new Error('1D LUT (.cube) dosyaları desteklenmiyor; lütfen 3D LUT kullanın.')
    }
    if (/^TITLE\b/i.test(line)) {
      const m = line.match(/^TITLE\s+"?([^"]+)"?/i)
      if (m?.[1]) title = m[1].trim()
      continue
    }
    if (/^LUT_3D_SIZE\b/i.test(line)) {
      const n = parseInt(line.split(/\s+/)[1] ?? '', 10)
      if (!Number.isFinite(n) || n < 2 || n > 128) {
        throw new Error(`Geçersiz LUT_3D_SIZE değeri: ${line}`)
      }
      size = n
      continue
    }
    if (/^DOMAIN_MIN\b/i.test(line)) {
      const parts = line.split(/\s+/).slice(1).map(Number)
      if (parts.length < 3 || !parts.slice(0, 3).every(Number.isFinite)) {
        throw new Error(`Geçersiz DOMAIN_MIN satırı: ${line}`)
      }
      domainMin = [parts[0], parts[1], parts[2]]
      continue
    }
    if (/^DOMAIN_MAX\b/i.test(line)) {
      const parts = line.split(/\s+/).slice(1).map(Number)
      if (parts.length < 3 || !parts.slice(0, 3).every(Number.isFinite)) {
        throw new Error(`Geçersiz DOMAIN_MAX satırı: ${line}`)
      }
      domainMax = [parts[0], parts[1], parts[2]]
      continue
    }
    if (/^[A-Z_]+/i.test(line)) {
      // LUT_3D_INPUT_RANGE vb. ek başlık anahtarlarını atla
      continue
    }

    const parts = line.split(/\s+/)
    if (parts.length < 3) {
      throw new Error(`Geçersiz LUT veri satırı (#${i + 1}): ${line}`)
    }
    const r = Number(parts[0])
    const g = Number(parts[1])
    const b = Number(parts[2])
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
      throw new Error(`Sayısal olmayan LUT değeri (#${i + 1}): ${line}`)
    }
    rawTriplets.push(r, g, b)
  }

  if (size <= 0) {
    throw new Error('.cube dosyasında LUT_3D_SIZE başlığı bulunamadı.')
  }

  const expectedEntries = size * size * size
  const actualEntries = rawTriplets.length / 3
  if (actualEntries !== expectedEntries) {
    throw new Error(
      `.cube veri satırı sayısı uyuşmuyor: beklenen ${expectedEntries} (${size}³), bulunan ${actualEntries}.`
    )
  }

  const rgbaFloat32 = new Float32Array(expectedEntries * 4)
  for (let i = 0; i < expectedEntries; i++) {
    const src = i * 3
    const dst = i * 4
    rgbaFloat32[dst] = rawTriplets[src]
    rgbaFloat32[dst + 1] = rawTriplets[src + 1]
    rgbaFloat32[dst + 2] = rawTriplets[src + 2]
    rgbaFloat32[dst + 3] = 1.0
  }

  return {
    id,
    name: title,
    size,
    domainMin,
    domainMax,
    data: rawTriplets,
    rgbaFloat32
  }
}
