/**
 * Alt Süreç (Child Process) Yaşam Döngüsü Yöneticisi:
 * - Tüm ffmpeg, ffprobe ve whisper-cli süreçlerini tek merkezden takip eder.
 * - İptalde önce SIGTERM gönderir, 1500ms içinde kapanmazsa SIGKILL
 *   (Windows'ta `taskkill /pid <pid> /T /F`) ile süreç ağacını kesin sonlandırır.
 * - Uygulama kapanırken (`before-quit` / `will-quit`) zombi süreç bırakmaz.
 */
import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from 'child_process'

export interface TrackedProcessEntry {
  id: string
  tag: string
  pid: number | undefined
  child: ChildProcess
  startedAt: number
}

function forceKillTree(child: ChildProcess): void {
  const pid = child.pid
  if (process.platform === 'win32' && pid) {
    try {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      })
      return
    } catch {
      // fallback
    }
  }
  try {
    child.kill('SIGKILL')
  } catch {
    // süreç zaten kapanmış
  }
}

function forceKillTreeSync(child: ChildProcess): void {
  const pid = child.pid
  if (process.platform === 'win32' && pid) {
    try {
      spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
        timeout: 2000
      })
      return
    } catch {
      // fallback
    }
  }
  try {
    child.kill('SIGKILL')
  } catch {
    // süreç zaten kapanmış
  }
}

export class ProcessRegistry {
  private readonly tracked = new Map<string, TrackedProcessEntry>()
  private seq = 1

  get activeCount(): number {
    return this.tracked.size
  }

  listActive(): Array<{ id: string; tag: string; pid: number | undefined; startedAt: number }> {
    return Array.from(this.tracked.values()).map(({ id, tag, pid, startedAt }) => ({
      id,
      tag,
      pid,
      startedAt
    }))
  }

  register(child: ChildProcess, tag: string): string {
    const id = `${tag}-${this.seq++}`
    const entry: TrackedProcessEntry = {
      id,
      tag,
      pid: child.pid,
      child,
      startedAt: Date.now()
    }
    this.tracked.set(id, entry)

    const cleanup = () => {
      this.tracked.delete(id)
    }
    child.once('exit', cleanup)
    child.once('close', cleanup)
    child.once('error', cleanup)
    return id
  }

  spawn(
    command: string,
    args: readonly string[],
    options: SpawnOptions = {},
    tag = 'child'
  ): { id: string; child: ChildProcess } {
    const child = spawn(command, args, { windowsHide: true, ...options })
    const id = this.register(child, tag)
    return { id, child }
  }

  async kill(idOrChild: string | ChildProcess, graceMs = 1500): Promise<boolean> {
    let entry: TrackedProcessEntry | undefined
    if (typeof idOrChild === 'string') {
      entry = this.tracked.get(idOrChild)
    } else {
      for (const e of this.tracked.values()) {
        if (e.child === idOrChild) {
          entry = e
          break
        }
      }
    }
    const child = entry?.child ?? (typeof idOrChild !== 'string' ? idOrChild : undefined)
    if (!child) return false

    if (child.exitCode !== null || child.signalCode !== null) {
      if (entry) this.tracked.delete(entry.id)
      return true
    }

    return new Promise<boolean>((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (entry) this.tracked.delete(entry.id)
        resolve(true)
      }

      child.once('exit', finish)
      child.once('close', finish)

      try {
        child.kill('SIGTERM')
      } catch {
        finish()
        return
      }

      const timer = setTimeout(() => {
        if (settled) return
        forceKillTree(child)
        // SIGKILL sonrası kısa süre içinde çöz
        setTimeout(finish, 120)
      }, Math.max(50, graceMs))
    })
  }

  async killByTag(tag: string, graceMs = 1500): Promise<number> {
    const matching = Array.from(this.tracked.values()).filter((e) => e.tag === tag)
    if (matching.length === 0) return 0
    await Promise.all(matching.map((e) => this.kill(e.id, graceMs)))
    return matching.length
  }

  async killAll(graceMs = 1500): Promise<number> {
    const all = Array.from(this.tracked.values())
    if (all.length === 0) return 0
    await Promise.all(all.map((e) => this.kill(e.id, graceMs)))
    return all.length
  }

  killAllSync(): number {
    const all = Array.from(this.tracked.values())
    for (const e of all) {
      if (e.child.exitCode === null && e.child.signalCode === null) {
        forceKillTreeSync(e.child)
      }
      this.tracked.delete(e.id)
    }
    return all.length
  }
}

export const processRegistry = new ProcessRegistry()
