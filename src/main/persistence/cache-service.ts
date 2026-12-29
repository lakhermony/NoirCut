/**
 * NoirCut Önbellek & Geçici Dosya Yönetim Servisi (Main Process).
 *
 * Proxy önbelleği, eski otomatik yedekler, rolling backup'lar ve geçici
 * render/LUT dosyalarının disk kullanımını hesaplar ve seçici olarak temizler.
 * Kullanıcının asıl `.noircut` proje dosyalarına ve kayıtlı `.cube` LUT'larına asla dokunmaz.
 */
import { lstat, readdir, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import type {
  CacheCategoryId,
  CacheCategoryStats,
  CacheClearResult,
  CacheUsageReport
} from '../../shared/cacheManager'

export interface CacheDirectoryMap {
  proxies: string
  autosaves: string
  backups: string
  tempRoot: string
}

const TEMP_DIR_PREFIXES = ['noircut-lut-', 'noircut-export-', 'noircut-asr-', 'noircut-foley-']

async function measureDirRecursive(
  dirPath: string,
  depth = 0
): Promise<{ bytes: number; fileCount: number }> {
  if (depth > 8) return { bytes: 0, fileCount: 0 }
  let entries: string[]
  try {
    entries = await readdir(dirPath)
  } catch {
    return { bytes: 0, fileCount: 0 }
  }
  let bytes = 0
  let fileCount = 0
  for (const name of entries) {
    const full = join(dirPath, name)
    try {
      const st = await lstat(full)
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) {
        const sub = await measureDirRecursive(full, depth + 1)
        bytes += sub.bytes
        fileCount += sub.fileCount
      } else if (st.isFile()) {
        bytes += st.size
        fileCount += 1
      }
    } catch {
      // erişilemeyen veya silinmiş geçici dosya — atla
    }
  }
  return { bytes, fileCount }
}

async function listNoirCutTempEntries(tempRoot: string): Promise<string[]> {
  let entries: string[]
  try {
    entries = await readdir(tempRoot)
  } catch {
    return []
  }
  const matched: string[] = []
  for (const name of entries) {
    if (TEMP_DIR_PREFIXES.some((p) => name.startsWith(p))) {
      matched.push(join(tempRoot, name))
    }
  }
  return matched
}

async function measureTempEntries(tempRoot: string): Promise<{ bytes: number; fileCount: number }> {
  const dirs = await listNoirCutTempEntries(tempRoot)
  let bytes = 0
  let fileCount = 0
  for (const entryPath of dirs) {
    try {
      const st = await lstat(entryPath)
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) {
        const sub = await measureDirRecursive(entryPath, 1)
        bytes += sub.bytes
        fileCount += sub.fileCount
      } else if (st.isFile()) {
        bytes += st.size
        fileCount += 1
      }
    } catch {
      // atla
    }
  }
  return { bytes, fileCount }
}

export async function inspectCacheUsageWithPaths(
  paths: CacheDirectoryMap
): Promise<CacheUsageReport> {
  const [proxyM, autosaveM, backupM, tempM] = await Promise.all([
    measureDirRecursive(paths.proxies),
    measureDirRecursive(paths.autosaves),
    measureDirRecursive(paths.backups),
    measureTempEntries(paths.tempRoot)
  ])

  const categories: CacheCategoryStats[] = [
    {
      id: 'proxies',
      label: 'Smart Proxy Önbelleği',
      description: '4K / HEVC klipler için üretilen hızlı önizleme kopyaları',
      path: paths.proxies,
      bytes: proxyM.bytes,
      fileCount: proxyM.fileCount
    },
    {
      id: 'autosaves',
      label: 'Otomatik Yedek Anlıkları',
      description: 'Zaman damgalı periyodik oturum yedekleri',
      path: paths.autosaves,
      bytes: autosaveM.bytes,
      fileCount: autosaveM.fileCount
    },
    {
      id: 'backups',
      label: 'Rolling Proje Yedekleri',
      description: 'Kayıt öncesi alınan son 8 proje yedeği',
      path: paths.backups,
      bytes: backupM.bytes,
      fileCount: backupM.fileCount
    },
    {
      id: 'temp',
      label: 'Geçici Render / LUT Dosyaları',
      description: 'Export ve ASR sırasında oluşturulan geçici ara dosyalar',
      path: paths.tempRoot,
      bytes: tempM.bytes,
      fileCount: tempM.fileCount
    }
  ]

  const totalBytes = categories.reduce((acc, c) => acc + c.bytes, 0)
  const totalFiles = categories.reduce((acc, c) => acc + c.fileCount, 0)
  return {
    totalBytes,
    totalFiles,
    categories,
    scannedAt: Date.now()
  }
}

async function clearDirectoryContents(dirPath: string): Promise<void> {
  let entries: string[]
  try {
    entries = await readdir(dirPath)
  } catch {
    return
  }
  for (const name of entries) {
    const full = join(dirPath, name)
    try {
      await rm(full, { recursive: true, force: true })
    } catch {
      // kullanımda olan dosya varsa sessizce atla
    }
  }
}

export async function clearCacheCategoriesWithPaths(
  paths: CacheDirectoryMap,
  categories: CacheCategoryId[]
): Promise<CacheClearResult> {
  const before = await inspectCacheUsageWithPaths(paths)
  const targetSet = new Set<CacheCategoryId>(categories)

  try {
    if (targetSet.has('proxies')) {
      await clearDirectoryContents(paths.proxies)
    }
    if (targetSet.has('autosaves')) {
      await clearDirectoryContents(paths.autosaves)
    }
    if (targetSet.has('backups')) {
      await clearDirectoryContents(paths.backups)
    }
    if (targetSet.has('temp')) {
      const tempEntries = await listNoirCutTempEntries(paths.tempRoot)
      for (const p of tempEntries) {
        try {
          await rm(p, { recursive: true, force: true })
        } catch {
          // atla
        }
      }
    }

    const after = await inspectCacheUsageWithPaths(paths)
    return {
      ok: true,
      freedBytes: Math.max(0, before.totalBytes - after.totalBytes),
      removedFiles: Math.max(0, before.totalFiles - after.totalFiles),
      usage: after
    }
  } catch (err) {
    const after = await inspectCacheUsageWithPaths(paths)
    return {
      ok: false,
      freedBytes: Math.max(0, before.totalBytes - after.totalBytes),
      removedFiles: Math.max(0, before.totalFiles - after.totalFiles),
      usage: after,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export function resolveDefaultCachePaths(userDataDir: string, proxyDir: string): CacheDirectoryMap {
  return {
    proxies: proxyDir,
    autosaves: join(userDataDir, 'autosaves'),
    backups: join(userDataDir, 'backups'),
    tempRoot: tmpdir()
  }
}
