import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'fs'
import { appendFile, copyFile, mkdir, open, readdir, readFile, rename, rm, stat } from 'fs/promises'
import { applyPatches, enablePatches } from 'immer'
import { join } from 'path'
import {
  CURRENT_PROJECT_SCHEMA_VERSION,
  type PendingRecoverySession,
  type ProjectDocument,
  type RecoveryAppendPatchRequest,
  type RecoveryInitRequest,
  type RecoveryJournalLine,
  type RecoveryLoadResult,
  type RecoverySessionLock,
  type RecoveryWriteSnapshotRequest
} from '../shared/recovery'
import { migrateProjectData } from '../shared/projectSchemaMigration'

enablePatches()

interface SnapshotEnvelope {
  schemaVersion: number
  savedAt: string
  document: ProjectDocument
}

const activeSessionIds = new Set<string>()

function sanitizeProjectId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '') || 'default'
}

export function getRecoveryRootDir(baseDir?: string): string {
  if (baseDir) return join(baseDir, 'recovery')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { app } = require('electron') as typeof import('electron')
  return join(app.getPath('userData'), 'recovery')
}

export function getRecoveryProjectDir(projectId: string, baseDir?: string): string {
  return join(getRecoveryRootDir(baseDir), sanitizeProjectId(projectId))
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    // EPERM: süreç yaşıyor ancak farklı kullanıcı/izin; ESRCH: süreç artık yok
    return code === 'EPERM'
  }
}

export async function atomicWriteJson(targetPath: string, data: unknown): Promise<void> {
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`
  const fh = await open(tmpPath, 'w')
  try {
    await fh.writeFile(JSON.stringify(data), 'utf-8')
    await fh.sync()
  } finally {
    await fh.close()
  }
  await rename(tmpPath, targetPath)
}

function isValidProjectDocument(doc: unknown): doc is ProjectDocument {
  if (!doc || typeof doc !== 'object') return false
  const candidate = doc as Partial<ProjectDocument>
  if (!Array.isArray(candidate.clips)) return false
  if (!candidate.lanes || typeof candidate.lanes !== 'object') return false
  return true
}

function parseSnapshotEnvelope(raw: string): SnapshotEnvelope | null {
  try {
    const parsed = JSON.parse(raw) as Partial<SnapshotEnvelope>
    if (!parsed || typeof parsed !== 'object') return null
    if (!isValidProjectDocument(parsed.document)) return null
    const rawDoc = parsed.document as unknown as Record<string, unknown>
    const docVersion =
      typeof rawDoc.schemaVersion === 'number'
        ? rawDoc.schemaVersion
        : typeof parsed.schemaVersion === 'number'
          ? parsed.schemaVersion
          : 0
    const mig = migrateProjectData({ ...rawDoc, version: 1, schemaVersion: docVersion })
    if (!mig.ok) return null
    return {
      schemaVersion: mig.toVersion,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
      document: {
        ...parsed.document,
        ...mig.project,
        schemaVersion: mig.toVersion
      } as ProjectDocument
    }
  } catch {
    return null
  }
}

async function readValidSnapshot(
  projectDir: string
): Promise<{ envelope: SnapshotEnvelope; source: 'autosave' | 'backup' } | null> {
  const primaryPath = join(projectDir, 'autosave.json')
  const backupPath = join(projectDir, 'autosave.prev.json')

  if (existsSync(primaryPath)) {
    try {
      const raw = await readFile(primaryPath, 'utf-8')
      const env = parseSnapshotEnvelope(raw)
      if (env) return { envelope: env, source: 'autosave' }
    } catch {
      // Yedeğe düş
    }
  }

  if (existsSync(backupPath)) {
    try {
      const raw = await readFile(backupPath, 'utf-8')
      const env = parseSnapshotEnvelope(raw)
      if (env) return { envelope: env, source: 'backup' }
    } catch {
      // Her ikisi de okunamadı
    }
  }

  return null
}

function replayJournalLines(
  baseDoc: ProjectDocument,
  rawJournal: string
): { document: ProjectDocument; appliedCount: number; lastTimestamp: number | null } {
  let doc = baseDoc
  let appliedCount = 0
  let lastTimestamp: number | null = null

  const lines = rawJournal.split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const parsed = JSON.parse(trimmed) as Partial<RecoveryJournalLine>
      if (!Array.isArray(parsed.patches) || parsed.patches.length === 0) continue
      doc = applyPatches(doc, parsed.patches)
      appliedCount++
      if (typeof parsed.timestamp === 'number' && Number.isFinite(parsed.timestamp)) {
        lastTimestamp = parsed.timestamp
      }
    } catch {
      // Çökme anında yarım kalmış (bozuk) satırı atla, kurtarmayı sürdür
    }
  }

  return { document: doc, appliedCount, lastTimestamp }
}

export async function initRecoverySession(
  req: RecoveryInitRequest,
  baseDir?: string
): Promise<{ ok: boolean }> {
  const projectId = sanitizeProjectId(req.projectId)
  const dir = getRecoveryProjectDir(projectId, baseDir)
  await mkdir(dir, { recursive: true })

  const lock: RecoverySessionLock = {
    pid: process.pid,
    projectId,
    projectName: req.projectName || 'Adsız Proje',
    projectPath: req.projectPath ?? null,
    openedAt: new Date().toISOString()
  }
  await atomicWriteJson(join(dir, 'session.lock'), lock)

  const autosavePath = join(dir, 'autosave.json')
  if (!existsSync(autosavePath)) {
    const envelope: SnapshotEnvelope = {
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      savedAt: new Date().toISOString(),
      document: {
        ...req.document,
        schemaVersion: req.document.schemaVersion ?? CURRENT_PROJECT_SCHEMA_VERSION
      }
    }
    await atomicWriteJson(autosavePath, envelope)
  }

  activeSessionIds.add(projectId)
  return { ok: true }
}

export async function appendRecoveryPatch(
  req: RecoveryAppendPatchRequest,
  baseDir?: string
): Promise<{ ok: boolean }> {
  if (!req.entries || req.entries.length === 0) return { ok: true }
  const dir = getRecoveryProjectDir(req.projectId, baseDir)
  await mkdir(dir, { recursive: true })
  const journalPath = join(dir, 'journal.ndjson')
  const payload = req.entries.map((e) => JSON.stringify(e)).join('\n') + '\n'
  await appendFile(journalPath, payload, 'utf-8')
  return { ok: true }
}

export async function writeRecoverySnapshot(
  req: RecoveryWriteSnapshotRequest,
  baseDir?: string
): Promise<{ ok: boolean }> {
  const dir = getRecoveryProjectDir(req.projectId, baseDir)
  await mkdir(dir, { recursive: true })

  const primaryPath = join(dir, 'autosave.json')
  const backupPath = join(dir, 'autosave.prev.json')
  if (existsSync(primaryPath)) {
    try {
      const raw = await readFile(primaryPath, 'utf-8')
      if (parseSnapshotEnvelope(raw)) {
        await copyFile(primaryPath, backupPath)
      }
    } catch {
      // Bozuk primary dosyasının yedeğin üzerine yazılmasını önle
    }
  }

  const envelope: SnapshotEnvelope = {
    schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    document: {
      ...req.document,
      schemaVersion: req.document.schemaVersion ?? CURRENT_PROJECT_SCHEMA_VERSION
    }
  }
  await atomicWriteJson(primaryPath, envelope)

  // Yeni tam snapshot yazıldıktan sonra WAL journal dosyasını sıfırla
  const journalPath = join(dir, 'journal.ndjson')
  const fh = await open(journalPath, 'w')
  try {
    await fh.sync()
  } finally {
    await fh.close()
  }

  return { ok: true }
}

export async function clearRecoverySession(
  projectId: string,
  baseDir?: string
): Promise<{ ok: boolean }> {
  const safeId = sanitizeProjectId(projectId)
  activeSessionIds.delete(safeId)
  const dir = getRecoveryProjectDir(safeId, baseDir)
  if (existsSync(dir)) {
    await rm(dir, { recursive: true, force: true })
  }
  return { ok: true }
}

export function clearActiveRecoverySessionsSync(baseDir?: string): void {
  for (const id of Array.from(activeSessionIds)) {
    const dir = getRecoveryProjectDir(id, baseDir)
    try {
      if (existsSync(dir)) {
        rmSync(dir, { recursive: true, force: true })
      }
    } catch {
      // sessiz geç
    }
  }
  activeSessionIds.clear()

  // Eğer renderer kapatılmadan önce activeSessionIds'te kalmayan ama bu pid'e ait kilit varsa temizle
  const root = getRecoveryRootDir(baseDir)
  if (!existsSync(root)) return
  try {
    for (const entry of readdirSync(root)) {
      const dir = join(root, entry)
      const lockPath = join(dir, 'session.lock')
      if (!existsSync(lockPath)) continue
      try {
        // Sadece bu sürecin sahip olduğu kilidi temizle
        const lockRaw = readFileSync(lockPath, 'utf-8')
        const lock = JSON.parse(lockRaw) as Partial<RecoverySessionLock>
        if (lock.pid === process.pid) {
          rmSync(dir, { recursive: true, force: true })
        }
      } catch {
        // yoksay
      }
    }
  } catch {
    // yoksay
  }
}

export async function checkPendingRecoveries(baseDir?: string): Promise<PendingRecoverySession[]> {
  const root = getRecoveryRootDir(baseDir)
  if (!existsSync(root)) return []

  let dirs: string[] = []
  try {
    dirs = await readdir(root)
  } catch {
    return []
  }

  const pending: PendingRecoverySession[] = []
  for (const name of dirs) {
    const projectDir = join(root, name)
    try {
      const st = await stat(projectDir)
      if (!st.isDirectory()) continue
    } catch {
      continue
    }

    const lockPath = join(projectDir, 'session.lock')
    if (!existsSync(lockPath)) continue

    let lock: RecoverySessionLock | null = null
    try {
      lock = JSON.parse(await readFile(lockPath, 'utf-8')) as RecoverySessionLock
    } catch {
      continue
    }
    if (!lock || typeof lock.pid !== 'number') continue
    if (isPidAlive(lock.pid)) continue

    const snap = await readValidSnapshot(projectDir)
    if (!snap) continue

    const journalPath = join(projectDir, 'journal.ndjson')
    let appliedJournalCount = 0
    let lastUpdatedAt = snap.envelope.savedAt
    if (existsSync(journalPath)) {
      try {
        const rawJournal = await readFile(journalPath, 'utf-8')
        const replayed = replayJournalLines(snap.envelope.document, rawJournal)
        appliedJournalCount = replayed.appliedCount
        if (replayed.lastTimestamp) {
          lastUpdatedAt = new Date(replayed.lastTimestamp).toISOString()
        }
      } catch {
        // yoksay
      }
    }

    const hasContent =
      snap.envelope.document.clips.length > 0 ||
      snap.envelope.document.markers.length > 0 ||
      snap.envelope.document.subtitles.length > 0 ||
      appliedJournalCount > 0
    if (!hasContent) {
      // Boş başlangıç oturumlarını kullanıcıya kurtarma diye sorma
      await rm(projectDir, { recursive: true, force: true }).catch(() => {})
      continue
    }

    pending.push({
      projectId: lock.projectId || name,
      projectName: lock.projectName || 'Adsız Proje',
      projectPath: lock.projectPath ?? null,
      openedAt: lock.openedAt || snap.envelope.savedAt,
      lastUpdatedAt,
      appliedJournalCount,
      snapshotSource: snap.source
    })
  }

  pending.sort((a, b) => (a.lastUpdatedAt < b.lastUpdatedAt ? 1 : -1))
  return pending
}

export async function loadRecoverySession(
  projectId: string,
  baseDir?: string
): Promise<RecoveryLoadResult> {
  const safeId = sanitizeProjectId(projectId)
  const projectDir = getRecoveryProjectDir(safeId, baseDir)
  if (!existsSync(projectDir)) {
    return { ok: false, error: 'Kurtarma klasörü bulunamadı.' }
  }

  const snap = await readValidSnapshot(projectDir)
  if (!snap) {
    return { ok: false, error: 'Geçerli bir kurtarma anlık görüntüsü (autosave) bulunamadı.' }
  }

  let lock: Partial<RecoverySessionLock> = {}
  const lockPath = join(projectDir, 'session.lock')
  if (existsSync(lockPath)) {
    try {
      lock = JSON.parse(await readFile(lockPath, 'utf-8')) as Partial<RecoverySessionLock>
    } catch {
      // yoksay
    }
  }

  let doc = snap.envelope.document
  let appliedJournalCount = 0
  const journalPath = join(projectDir, 'journal.ndjson')
  if (existsSync(journalPath)) {
    try {
      const rawJournal = await readFile(journalPath, 'utf-8')
      const replayed = replayJournalLines(doc, rawJournal)
      doc = replayed.document
      appliedJournalCount = replayed.appliedCount
    } catch {
      // yoksay
    }
  }

  // Kurtarma yüklendiğinde kilidi bu sürece devret
  const newLock: RecoverySessionLock = {
    pid: process.pid,
    projectId: safeId,
    projectName: lock.projectName || 'Adsız Proje',
    projectPath: lock.projectPath ?? null,
    openedAt: new Date().toISOString()
  }
  await atomicWriteJson(lockPath, newLock)
  activeSessionIds.add(safeId)

  return {
    ok: true,
    document: doc,
    projectName: newLock.projectName,
    projectPath: newLock.projectPath,
    appliedJournalCount,
    snapshotSource: snap.source
  }
}

export async function ensureRecoveryDirExists(baseDir?: string): Promise<void> {
  await mkdir(getRecoveryRootDir(baseDir), { recursive: true })
}
