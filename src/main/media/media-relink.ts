import { createHash } from 'crypto'
import { open, readdir, realpath, stat } from 'fs/promises'
import { basename, extname, join, resolve } from 'path'
import type {
  MissingMediaTarget,
  RelinkMatchCandidate,
  RelinkScanResult
} from '../../shared/types'

export const PARTIAL_HASH_CHUNK_BYTES = 64 * 1024 // 64 KB
const SMALL_FILE_THRESHOLD = PARTIAL_HASH_CHUNK_BYTES * 2 // 128 KB

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  '.trash',
  '$recycle.bin',
  'system volume information',
  '__pycache__',
  '.cache',
  '.venv',
  'venv'
])

const SUPPORTED_MEDIA_EXTS = new Set([
  '.mp4',
  '.m4v',
  '.mov',
  '.mkv',
  '.webm',
  '.avi',
  '.mp3',
  '.wav',
  '.aac',
  '.flac',
  '.ogg',
  '.m4a',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp'
])

export interface PartialFingerprint {
  fileSize: number
  partialHash: string
}

/**
 * Büyük 4K video dosyalarında milisaniyeler içinde çalışan hızlı parmak izi:
 * - fileSize <= 128 KB: tüm dosya + fileSize üzerinden SHA-256
 * - fileSize > 128 KB: ilk 64 KB + son 64 KB + fileSize üzerinden SHA-256
 */
export async function computePartialFingerprint(filePath: string): Promise<PartialFingerprint> {
  const absPath = resolve(filePath)
  const st = await stat(absPath)
  const fileSize = st.size
  const hash = createHash('sha256')
  hash.update(`size:${fileSize}:`)

  if (fileSize === 0) {
    return { fileSize: 0, partialHash: hash.digest('hex') }
  }

  const fh = await open(absPath, 'r')
  try {
    if (fileSize <= SMALL_FILE_THRESHOLD) {
      const buf = Buffer.allocUnsafe(fileSize)
      const { bytesRead } = await fh.read(buf, 0, fileSize, 0)
      hash.update(buf.subarray(0, bytesRead))
    } else {
      const head = Buffer.allocUnsafe(PARTIAL_HASH_CHUNK_BYTES)
      const tail = Buffer.allocUnsafe(PARTIAL_HASH_CHUNK_BYTES)
      const hRead = await fh.read(head, 0, PARTIAL_HASH_CHUNK_BYTES, 0)
      const tRead = await fh.read(
        tail,
        0,
        PARTIAL_HASH_CHUNK_BYTES,
        Math.max(0, fileSize - PARTIAL_HASH_CHUNK_BYTES)
      )
      hash.update(head.subarray(0, hRead.bytesRead))
      hash.update(tail.subarray(0, tRead.bytesRead))
    }
  } finally {
    await fh.close()
  }

  return { fileSize, partialHash: hash.digest('hex') }
}

interface ScannedFileInfo {
  fullPath: string
  name: string
  lowerName: string
  size: number
  partialHash?: string
}

/**
 * Seçilen klasörü ve alt klasörlerini symlink döngüsü ve derinlik korumasıyla
 * özyinelemeli tarar, eksik medyaları öncelik sırasıyla eşleştirir:
 * 1. exact (fileSize + partialHash — yeniden adlandırılmış olsa bile)
 * 2. likely (dosya adı + fileSize — hash olmayan eski projeler için)
 * 3. name_only (yalnızca dosya adı — kullanıcı onayı gerektirir)
 */
export async function scanFolderForMissingMedia(
  missingMediaList: MissingMediaTarget[],
  rootFolderPath: string,
  opts?: { maxDepth?: number }
): Promise<RelinkScanResult> {
  const absRoot = resolve(rootFolderPath)
  const maxDepth = opts?.maxDepth ?? 16
  if (!missingMediaList || missingMediaList.length === 0) {
    return { ok: true, rootFolderPath: absRoot, scannedFiles: 0, matches: [] }
  }

  const wantedSizes = new Set<number>()
  const wantedLowerNames = new Set<string>()
  for (const m of missingMediaList) {
    if (typeof m.fileSize === 'number' && m.fileSize > 0) wantedSizes.add(m.fileSize)
    if (m.name) wantedLowerNames.add(m.name.toLowerCase())
    if (m.path) wantedLowerNames.add(basename(m.path).toLowerCase())
  }

  const visitedRealDirs = new Set<string>()
  const candidates: ScannedFileInfo[] = []
  let scannedFiles = 0

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > maxDepth) return
    let realDir: string
    try {
      realDir = await realpath(dir)
    } catch {
      return
    }
    if (visitedRealDirs.has(realDir)) return
    visitedRealDirs.add(realDir)

    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }

    for (const entry of entries) {
      const name = entry.name
      const lower = name.toLowerCase()
      const fullPath = join(dir, name)

      if (entry.isDirectory()) {
        if (name.startsWith('.') || IGNORED_DIRS.has(lower)) continue
        await walk(fullPath, depth + 1)
        continue
      }

      if (entry.isSymbolicLink()) {
        try {
          const st = await stat(fullPath)
          if (st.isDirectory()) {
            if (!name.startsWith('.') && !IGNORED_DIRS.has(lower)) {
              await walk(fullPath, depth + 1)
            }
            continue
          }
          if (!st.isFile()) continue
          scannedFiles++
          const ext = extname(lower)
          if (SUPPORTED_MEDIA_EXTS.has(ext) || wantedLowerNames.has(lower) || wantedSizes.has(st.size)) {
            candidates.push({ fullPath, name, lowerName: lower, size: st.size })
          }
        } catch {
          // kırık symlink atla
        }
        continue
      }

      if (!entry.isFile()) continue
      scannedFiles++
      const ext = extname(lower)
      try {
        const st = await stat(fullPath)
        if (SUPPORTED_MEDIA_EXTS.has(ext) || wantedLowerNames.has(lower) || wantedSizes.has(st.size)) {
          candidates.push({ fullPath, name, lowerName: lower, size: st.size })
        }
      } catch {
        // erişilemeyen dosya atla
      }
    }
  }

  await walk(absRoot, 0)

  const hashCache = new Map<string, string>()
  async function getHash(file: ScannedFileInfo): Promise<string | null> {
    if (file.partialHash) return file.partialHash
    const cached = hashCache.get(file.fullPath)
    if (cached) {
      file.partialHash = cached
      return cached
    }
    try {
      const fp = await computePartialFingerprint(file.fullPath)
      file.partialHash = fp.partialHash
      hashCache.set(file.fullPath, fp.partialHash)
      return fp.partialHash
    } catch {
      return null
    }
  }

  const matches: RelinkMatchCandidate[] = []

  for (const target of missingMediaList) {
    const targetLowerName = (target.name || basename(target.path)).toLowerCase()
    let best: RelinkMatchCandidate | null = null

    // 1. Kesin Eşleşme (exact): fileSize + partialHash
    if (typeof target.fileSize === 'number' && target.fileSize > 0 && target.partialHash) {
      const sameSize = candidates.filter((c) => c.size === target.fileSize)
      for (const cand of sameSize) {
        const h = await getHash(cand)
        if (h && h === target.partialHash) {
          best = {
            mediaId: target.id,
            confidence: 'exact',
            matchedPath: cand.fullPath,
            matchedName: cand.name,
            fileSize: cand.size,
            partialHash: h
          }
          break
        }
      }
    }

    // 2. Güçlü Aday (likely): aynı dosya adı + aynı fileSize
    if (!best && typeof target.fileSize === 'number' && target.fileSize > 0) {
      const cand = candidates.find(
        (c) => c.lowerName === targetLowerName && c.size === target.fileSize
      )
      if (cand) {
        best = {
          mediaId: target.id,
          confidence: 'likely',
          matchedPath: cand.fullPath,
          matchedName: cand.name,
          fileSize: cand.size
        }
      }
    }

    // 3. İsim Eşleşmesi (name_only): yalnızca dosya adı aynı (kullanıcı onayı gerektirir)
    if (!best) {
      const cand = candidates.find((c) => c.lowerName === targetLowerName)
      if (cand) {
        best = {
          mediaId: target.id,
          confidence: 'name_only',
          matchedPath: cand.fullPath,
          matchedName: cand.name,
          fileSize: cand.size
        }
      }
    }

    if (best) {
      matches.push(best)
    }
  }

  return {
    ok: true,
    rootFolderPath: absRoot,
    scannedFiles,
    matches
  }
}
