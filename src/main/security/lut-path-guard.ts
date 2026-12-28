import { resolve, sep } from 'path'

export type SafeLutPathResult =
  | { ok: true; resolvedPath: string }
  | { ok: false; error: string }

/**
 * `grade:readCubeLut` IPC'si için dosya yolu doğrulayıcısı.
 * Yalnızca uygulama LUT deposu (`lutsDir`) içindeki `.cube` dosyalarına izin verir;
 * `../` veya farklı dizinlere yönelik path traversal denemelerini reddeder.
 */
export function resolveSafeStoredLutPath(
  storedPath: unknown,
  lutsDir: string
): SafeLutPathResult {
  if (typeof storedPath !== 'string' || !storedPath.trim()) {
    return { ok: false, error: 'Geçersiz LUT dosya yolu.' }
  }
  const base = resolve(lutsDir)
  const target = resolve(storedPath)
  const prefix = base.endsWith(sep) ? base : base + sep
  if (!target.startsWith(prefix)) {
    return { ok: false, error: 'Yalnızca uygulama LUT dizinindeki dosyalar okunabilir.' }
  }
  if (!target.toLowerCase().endsWith('.cube')) {
    return { ok: false, error: 'Yalnızca .cube uzantılı LUT dosyaları desteklenir.' }
  }
  return { ok: true, resolvedPath: target }
}
