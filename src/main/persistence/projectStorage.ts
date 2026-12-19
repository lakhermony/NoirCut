import { createHash } from 'crypto'
import { existsSync } from 'fs'
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'fs/promises'
import { dirname, join, resolve } from 'path'
import type { NoirCutProject } from '../../shared/project'

export const MAX_ROLLING_BACKUPS = 8

const WINDOWS_RETRY_ERROR_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])
const WINDOWS_RETRY_DELAYS_MS = [30, 60, 100, 150]
const POSIX_IGNORED_DIR_FSYNC_CODES = new Set(['EINVAL', 'EPERM', 'EISDIR', 'EBADF', 'ENOTSUP'])

export interface AtomicWriteOptions {
  validateJson?: boolean
  /** Testler için dosya sistemi işlemlerini taklit etme kancası */
  fsHooks?: {
    rename?: (oldPath: string, newPath: string) => Promise<void>
    beforeRename?: (tempPath: string, targetPath: string) => Promise<void>
  }
}

export interface ProjectBackupEntry {
  path: string
  fileName: string
  createdAt: string
  sizeBytes: number
  isPreMigration: boolean
}

export interface ProjectStorageOptions {
  baseUserDataDir?: string
  atomicOpts?: AtomicWriteOptions
}

const pathWriteQueues = new Map<string, Promise<unknown>>()

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

function getDefaultUserDataDir(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { app } = require('electron') as typeof import('electron')
  return app.getPath('userData')
}

function sha256Hex(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

function formatBackupTimestamp(date = new Date()): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, '0')
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}-` +
    `${pad(date.getUTCMilliseconds(), 3)}`
  )
}

/**
 * Aynı hedef dosya yoluna gelen eşzamanlı yazma isteklerini sıraya koyar (Path Write Mutex).
 * Bir yazma başarısız olsa bile kuyruk kilitlenmez; sonraki yazmalar devam eder.
 */
export function enqueuePathWrite<T>(targetPath: string, task: () => Promise<T>): Promise<T> {
  const key = resolve(targetPath)
  const prev = pathWriteQueues.get(key) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(() => task())
  const settled = next.then(
    () => undefined,
    () => undefined
  )
  const cleanup = settled.finally(() => {
    if (pathWriteQueues.get(key) === cleanup) {
      pathWriteQueues.delete(key)
    }
  })
  pathWriteQueues.set(key, cleanup)
  return next
}

async function renameWithRetry(
  tempPath: string,
  targetPath: string,
  renameFn: (oldPath: string, newPath: string) => Promise<void>
): Promise<void> {
  let lastErr: unknown
  for (let attempt = 0; attempt <= WINDOWS_RETRY_DELAYS_MS.length; attempt++) {
    try {
      await renameFn(tempPath, targetPath)
      return
    } catch (err) {
      lastErr = err
      const code = (err as NodeJS.ErrnoException | null)?.code
      if (!code || !WINDOWS_RETRY_ERROR_CODES.has(code) || attempt >= WINDOWS_RETRY_DELAYS_MS.length) {
        throw err
      }
      await sleep(WINDOWS_RETRY_DELAYS_MS[attempt])
    }
  }
  throw lastErr
}

async function syncParentDirBestEffort(targetPath: string): Promise<void> {
  const dir = dirname(targetPath)
  try {
    const dirHandle = await open(dir, 'r')
    try {
      await dirHandle.sync()
    } finally {
      await dirHandle.close()
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code
    if (code && POSIX_IGNORED_DIR_FSYNC_CODES.has(code)) {
      return
    }
    // Windows veya dosya sistemi kısıtlamalarında sessiz geç
  }
}

/**
 * Gerçek atomik dosya yazımı:
 * 1. Aynı dizinde benzersiz .tmp.<pid>.<ts> dosyasına yazar ve fsync() çağırır.
 * 2. Boyut + opsiyonel JSON geçerliliğini doğrular.
 * 3. Windows EPERM/EBUSY/EACCES yeniden denemesiyle rename() yapar.
 * 4. Hata durumunda .tmp dosyasını temizler; hedef dosyayı asla bozmaz.
 */
export async function writeAtomicFile(
  targetPath: string,
  content: string,
  options?: AtomicWriteOptions
): Promise<void> {
  const absTarget = resolve(targetPath)
  const dir = dirname(absTarget)
  await mkdir(dir, { recursive: true })

  const expectedBytes = Buffer.byteLength(content, 'utf8')
  if (expectedBytes === 0) {
    throw new Error('Atomik yazma iptal edildi: boş içerik yazılamaz.')
  }
  if (options?.validateJson) {
    JSON.parse(content)
  }

  const uniqueSuffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`
  const tempPath = `${absTarget}.tmp.${uniqueSuffix}`

  try {
    const handle = await open(tempPath, 'w')
    try {
      await handle.writeFile(content, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }

    const st = await stat(tempPath)
    if (st.size !== expectedBytes || st.size === 0) {
      throw new Error(`Geçici dosya boyut doğrulaması başarısız: ${st.size} !== ${expectedBytes}`)
    }

    if (options?.fsHooks?.beforeRename) {
      await options.fsHooks.beforeRename(tempPath, absTarget)
    }

    const renameFn = options?.fsHooks?.rename ?? rename
    await renameWithRetry(tempPath, absTarget, renameFn)
    await syncParentDirBestEffort(absTarget)
  } catch (err) {
    await rm(tempPath, { force: true }).catch(() => undefined)
    throw err
  }
}

export function getProjectBackupDir(projectPath: string, baseUserDataDir?: string): string {
  const base = baseUserDataDir ?? getDefaultUserDataDir()
  const hash = sha256Hex(resolve(projectPath)).slice(0, 16)
  return join(base, 'backups', hash)
}

function isRollingBackupFile(fileName: string): boolean {
  return fileName.startsWith('backup-') && fileName.endsWith('.noircut.json')
}

function isPreMigrationBackupFile(fileName: string): boolean {
  return fileName.startsWith('pre-migration-') && fileName.endsWith('.noircut.json')
}

async function createRollingBackupIfNeeded(
  targetPath: string,
  opts?: ProjectStorageOptions
): Promise<string | null> {
  const absTarget = resolve(targetPath)
  if (!existsSync(absTarget)) return null

  let existingRaw: string
  try {
    existingRaw = await readFile(absTarget, 'utf8')
    if (!existingRaw.trim()) return null
    JSON.parse(existingRaw)
  } catch {
    // Mevcut dosya okunamıyor veya bozuk JSON ise üstüne yedek almaya zorlama
    return null
  }

  const backupDir = getProjectBackupDir(absTarget, opts?.baseUserDataDir)
  await mkdir(backupDir, { recursive: true })

  const existingFiles = (await readdir(backupDir).catch(() => [] as string[]))
    .filter(isRollingBackupFile)
    .sort()
    .reverse()

  const existingHash = sha256Hex(existingRaw)
  if (existingFiles.length > 0) {
    try {
      const latestRaw = await readFile(join(backupDir, existingFiles[0]), 'utf8')
      if (sha256Hex(latestRaw) === existingHash) {
        return null
      }
    } catch {
      // Son yedek okunamadıysa yeni yedek üretmeye devam et
    }
  }

  const backupName = `backup-${formatBackupTimestamp()}-${Math.random().toString(36).slice(2, 5)}.noircut.json`
  const backupPath = join(backupDir, backupName)
  await writeAtomicFile(backupPath, existingRaw, { validateJson: true })

  // En güncel MAX_ROLLING_BACKUPS adet rolling yedeği koru, eskileri buda
  const updatedRolling = (await readdir(backupDir).catch(() => [] as string[]))
    .filter(isRollingBackupFile)
    .sort()
    .reverse()
  for (const stale of updatedRolling.slice(MAX_ROLLING_BACKUPS)) {
    await rm(join(backupDir, stale), { force: true }).catch(() => undefined)
  }

  return backupPath
}

export async function savePreMigrationBackup(
  projectPath: string,
  rawContent: string,
  fromVersion: number,
  toVersion: number,
  opts?: ProjectStorageOptions
): Promise<string | null> {
  try {
    const backupDir = getProjectBackupDir(projectPath, opts?.baseUserDataDir)
    await mkdir(backupDir, { recursive: true })
    const fileName = `pre-migration-v${fromVersion}-to-v${toVersion}-${formatBackupTimestamp()}.noircut.json`
    const backupPath = join(backupDir, fileName)
    await writeAtomicFile(backupPath, rawContent, { validateJson: true })
    return backupPath
  } catch {
    return null
  }
}

export async function saveProjectAtomic(
  targetPath: string,
  project: NoirCutProject,
  opts?: ProjectStorageOptions
): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
  const absTarget = resolve(targetPath)
  try {
    const serialized = JSON.stringify(project, null, 2)
    await enqueuePathWrite(absTarget, async () => {
      await createRollingBackupIfNeeded(absTarget, opts)
      await writeAtomicFile(absTarget, serialized, {
        validateJson: true,
        ...opts?.atomicOpts
      })
    })
    return { ok: true, path: absTarget }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function listProjectBackups(
  projectPath: string,
  opts?: ProjectStorageOptions
): Promise<ProjectBackupEntry[]> {
  if (!projectPath) return []
  const backupDir = getProjectBackupDir(projectPath, opts?.baseUserDataDir)
  if (!existsSync(backupDir)) return []

  const files = (await readdir(backupDir).catch(() => [] as string[]))
    .filter((f) => isRollingBackupFile(f) || isPreMigrationBackupFile(f))
    .sort()
    .reverse()

  const entries: ProjectBackupEntry[] = []
  for (const fileName of files) {
    const fullPath = join(backupDir, fileName)
    try {
      const st = await stat(fullPath)
      entries.push({
        path: fullPath,
        fileName,
        createdAt: st.mtime.toISOString(),
        sizeBytes: st.size,
        isPreMigration: isPreMigrationBackupFile(fileName)
      })
    } catch {
      // okunamayan dosyayı atla
    }
  }
  return entries
}

export async function restoreProjectBackup(
  backupPath: string
): Promise<{ ok: true; raw: string; project: NoirCutProject } | { ok: false; error: string }> {
  try {
    if (!backupPath || !existsSync(backupPath)) {
      return { ok: false, error: 'Yedek dosyası bulunamadı.' }
    }
    const raw = await readFile(backupPath, 'utf8')
    const parsed = JSON.parse(raw) as NoirCutProject
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.clips)) {
      return { ok: false, error: 'Yedek dosyası geçersiz NoirCut proje biçiminde.' }
    }
    return { ok: true, raw, project: parsed }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
