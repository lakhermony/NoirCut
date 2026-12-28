import { app, BrowserWindow } from 'electron'
import { spawnSync } from 'child_process'
import { createWriteStream, existsSync } from 'fs'
import { chmod, mkdir, readFile, rename, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { dirname, join, resolve } from 'path'
import {
  MIN_DB,
  dbToGain,
  effectiveAverageSpeedFactor,
  isCreditClip,
  isLaneAudible,
  isVideoLane,
  projectEnd,
  type LaneMap,
  type TimelineClip
} from '../../shared/timeline'
import type { AsrGenerateRequest, AsrGenerateResult, AsrModelId, AsrProgress } from '../../shared/types'
import { getEngineInfo } from '../engine/ffmpeg-engine'
import { getMediaItem } from '../media/media-service'
import { runProcess } from '../transcribe/transcribe-service'
import { parseWhisperOjfJson } from './asr-parser'
import { WHISPER_CLI_RELEASE_TAG, WHISPER_CLI_SHA256, verifyFileSha256 } from './checksum'
import { downloadAsrModel, getAsrModelMeta, getAsrModelsStatus } from './modelManager'

let activeAsrAbort: AbortController | null = null

export function cancelActiveAsr(): boolean {
  if (!activeAsrAbort) return false
  activeAsrAbort.abort()
  activeAsrAbort = null
  return true
}

function sendAsrProgress(win: BrowserWindow | null, progress: AsrProgress): void {
  if (win && !win.isDestroyed()) {
    win.webContents.send('asr:progress', progress)
  }
}

export function getAsrBinDir(): string {
  return join(app.getPath('userData'), 'bin', 'whisper')
}

export function resolveWhisperCliBinary(): string | null {
  const exeName = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'
  const userBinDir = getAsrBinDir()
  const candidates = [
    join(userBinDir, exeName),
    join(userBinDir, 'Release', exeName),
    join(userBinDir, 'whisper-bin-ubuntu-x64', exeName),
    join(process.resourcesPath, 'bin', exeName),
    join(process.resourcesPath, 'bin', process.platform === 'win32' ? 'win' : 'linux', exeName),
    resolve(app.getAppPath(), '..', 'bin', exeName),
    resolve(process.cwd(), 'resources', 'bin', exeName),
    resolve(process.cwd(), 'resources', 'bin', process.platform === 'win32' ? 'win' : 'linux', exeName)
  ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }

  const whichCmd = process.platform === 'win32' ? 'where' : 'which'
  for (const binName of process.platform === 'win32' ? ['whisper-cli.exe', 'whisper-cli'] : ['whisper-cli', 'whisper-cpp']) {
    const r = spawnSync(whichCmd, [binName], { encoding: 'utf8', windowsHide: true })
    if (r.status === 0 && r.stdout.trim()) {
      return r.stdout.trim().split(/\r?\n/)[0]
    }
  }
  return null
}

async function ensureWhisperCliBinary(
  onProgress: (percent: number, message: string) => void,
  signal: AbortSignal
): Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }> {
  const existing = resolveWhisperCliBinary()
  if (existing) return { ok: true, path: existing }

  if (process.arch !== 'x64' || (process.platform !== 'linux' && process.platform !== 'win32')) {
    return {
      ok: false,
      error:
        'whisper-cli ikilisi bulunamadı. Lütfen whisper.cpp (whisper-cli) ikilisini resources/bin/ klasörüne veya sistem PATH’ine ekleyin.'
    }
  }

  const isWin = process.platform === 'win32'
  const assetName = isWin ? 'whisper-bin-x64.zip' : 'whisper-bin-ubuntu-x64.tar.gz'
  const url = `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_CLI_RELEASE_TAG}/${assetName}`

  const binDir = getAsrBinDir()
  await mkdir(binDir, { recursive: true })
  const archivePath = join(binDir, assetName)
  const partPath = `${archivePath}.part`

  const cleanupArchive = async () => {
    await rm(partPath, { force: true }).catch(() => {})
    await rm(archivePath, { force: true }).catch(() => {})
  }

  await cleanupArchive()

  try {
    onProgress(0, 'Whisper.cpp motoru (whisper-cli) indiriliyor (~10 MB)…')
    const res = await fetch(url, { signal, redirect: 'follow' })
    if (!res.ok || !res.body) {
      await cleanupArchive()
      return {
        ok: false,
        error: `whisper-cli indirilemedi (HTTP ${res.status}). İnternet bağlantınızı kontrol edin veya ikiliyi PATH'e ekleyin.`
      }
    }

    const totalBytes = Number(res.headers.get('content-length') || 0)
    let receivedBytes = 0
    let lastReportedPct = -1

    const ws = createWriteStream(partPath)
    const reader = res.body.getReader()
    try {
      while (true) {
        if (signal.aborted) {
          throw new DOMException('İptal edildi', 'AbortError')
        }
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
          receivedBytes += value.byteLength
          await new Promise<void>((resolveWrite, rejectWrite) => {
            ws.write(Buffer.from(value), (err) => (err ? rejectWrite(err) : resolveWrite()))
          })
          if (totalBytes > 0) {
            const pct = Math.min(95, Math.round((receivedBytes / totalBytes) * 95))
            if (pct !== lastReportedPct) {
              lastReportedPct = pct
              onProgress(pct, `Whisper.cpp motoru indiriliyor… (%${pct})`)
            }
          }
        }
      }
      await new Promise<void>((resolveEnd, rejectEnd) => {
        ws.end((err?: Error | null) => (err ? rejectEnd(err) : resolveEnd()))
      })
    } catch (err) {
      ws.destroy()
      await cleanupArchive()
      if ((err as Error)?.name === 'AbortError' || signal.aborted) {
        return { ok: false, canceled: true }
      }
      throw err
    }

    const expectedSha = WHISPER_CLI_SHA256[assetName]
    onProgress(95, 'Whisper.cpp motoru SHA-256 ile doğrulanıyor…')
    const check = await verifyFileSha256(partPath, expectedSha)
    if (!check.ok) {
      await cleanupArchive()
      return {
        ok: false,
        error: `whisper-cli SHA-256 doğrulaması başarısız (beklenen: ${check.expected.slice(0, 12)}…, alınan: ${check.actual.slice(0, 12)}…).`
      }
    }

    await rename(partPath, archivePath)
    onProgress(96, 'Whisper.cpp motoru çıkarılıyor…')

    if (isWin) {
      const ext = await runProcess(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${binDir.replace(/'/g, "''")}' -Force`
        ],
        { signal }
      )
      if (ext.aborted || signal.aborted) {
        await cleanupArchive()
        return { ok: false, canceled: true }
      }
      if (ext.code !== 0) {
        // Fallback: Windows 10/11 built-in bsdtar
        const tarRes = await runProcess('tar', ['-xf', archivePath, '-C', binDir], { signal })
        if (tarRes.aborted || signal.aborted) {
          await cleanupArchive()
          return { ok: false, canceled: true }
        }
        if (tarRes.code !== 0) {
          await cleanupArchive()
          return {
            ok: false,
            error: `whisper-cli arşivi açılamadı: ${ext.stderr || tarRes.stderr || 'bilinmeyen hata'}`
          }
        }
      }
    } else {
      const tarRes = await runProcess(
        'tar',
        ['-xzf', archivePath, '--strip-components=1', '-C', binDir],
        { signal }
      )
      if (tarRes.aborted || signal.aborted) {
        await cleanupArchive()
        return { ok: false, canceled: true }
      }
      if (tarRes.code !== 0) {
        await cleanupArchive()
        return {
          ok: false,
          error: `whisper-cli arşivi açılamadı: ${tarRes.stderr || 'tar hatası'}`
        }
      }
    }

    await rm(archivePath, { force: true }).catch(() => {})
    const installedPath = resolveWhisperCliBinary()
    if (!installedPath) {
      return {
        ok: false,
        error: 'whisper-cli arşivden çıkarıldı ancak çalıştırılabilir ikili bulunamadı.'
      }
    }
    if (!isWin) {
      await chmod(installedPath, 0o755).catch(() => {})
    }
    onProgress(100, 'Whisper.cpp motoru hazır.')
    return { ok: true, path: installedPath }
  } catch (err) {
    await cleanupArchive()
    if ((err as Error)?.name === 'AbortError' || signal.aborted) {
      return { ok: false, canceled: true }
    }
    return {
      ok: false,
      error: `whisper-cli kurulumu başarısız: ${err instanceof Error ? err.message : String(err)}`
    }
  }
}

async function mixdownTimelineAudioToWav(
  clips: TimelineClip[],
  lanes: LaneMap,
  outWavPath: string,
  signal: AbortSignal
): Promise<{ ok: boolean; duration: number; silentTimeline?: boolean; canceled?: boolean; error?: string }> {
  const audibleClips = clips.filter((c) => {
    if (isCreditClip(c) || c.duration <= 0.02 || c.gainDb <= MIN_DB) return false
    if (isVideoLane(c.lane) && c.audioDetached) return false
    if (!isLaneAudible(lanes, c.lane)) return false
    const m = getMediaItem(c.mediaId)
    return Boolean(m?.hasAudio)
  })

  if (audibleClips.length === 0) {
    return {
      ok: false,
      duration: 0,
      silentTimeline: true,
      error: 'Timeline üzerinde aktif (susturulmamış) ses içeren klip bulunamadı.'
    }
  }

  const total = Math.max(0.1, projectEnd(clips))
  const { ffmpegPath } = await getEngineInfo()
  if (!ffmpegPath) {
    return { ok: false, duration: 0, error: 'FFmpeg motoru bulunamadı.' }
  }

  const inputArgs: string[] = []
  const mediaInputIdx = new Map<string, number>()
  let nextIdx = 0
  for (const c of audibleClips) {
    if (!mediaInputIdx.has(c.mediaId)) {
      const m = getMediaItem(c.mediaId)
      if (!m?.path || !existsSync(m.path)) continue
      mediaInputIdx.set(c.mediaId, nextIdx++)
      inputArgs.push('-i', m.path)
    }
  }

  if (mediaInputIdx.size === 0) {
    return {
      ok: false,
      duration: 0,
      silentTimeline: true,
      error: 'Ses dosyaları diskte bulunamadı.'
    }
  }

  const filterParts: string[] = [
    `anullsrc=r=16000:cl=mono,atrim=0:${total.toFixed(4)},asetpts=PTS-STARTPTS[abase]`
  ]
  const aLabels: string[] = ['[abase]']

  audibleClips.forEach((c, idx) => {
    const inIdx = mediaInputIdx.get(c.mediaId)
    if (inIdx === undefined) return
    const speedFactor = effectiveAverageSpeedFactor(c)
    const srcDur = Math.max(0.05, c.duration * speedFactor)
    const gain = dbToGain(c.gainDb)
    const chain: string[] = [
      `atrim=start=${c.in.toFixed(4)}:duration=${srcDur.toFixed(4)}`,
      `asetpts=PTS-STARTPTS`
    ]
    if (c.reverse) chain.push('areverse')
    if (Math.abs(speedFactor - 1.0) > 0.01) {
      let rem = speedFactor
      while (rem < 0.5) {
        chain.push('atempo=0.5')
        rem /= 0.5
      }
      while (rem > 2.0) {
        chain.push('atempo=2.0')
        rem /= 2.0
      }
      if (Math.abs(rem - 1.0) > 0.01) chain.push(`atempo=${rem.toFixed(4)}`)
    }
    chain.push(`aresample=16000`, `aformat=sample_fmts=s16:channel_layouts=mono`, `volume=${gain.toFixed(6)}`)
    if (c.fadeIn > 0.005) {
      chain.push(`afade=t=in:st=0:d=${Math.min(c.fadeIn, c.duration).toFixed(4)}:curve=tri`)
    }
    if (c.fadeOut > 0.005) {
      const fo = Math.min(c.fadeOut, c.duration)
      chain.push(`afade=t=out:st=${Math.max(0, c.duration - fo).toFixed(4)}:d=${fo.toFixed(4)}:curve=tri`)
    }
    if (c.start > 0.001) {
      const delayMs = Math.round(c.start * 1000)
      chain.push(`adelay=${delayMs}:all=1`)
    }
    chain.push(`apad=whole_dur=${total.toFixed(4)}`)
    const lbl = `asrc_${idx}`
    filterParts.push(`[${inIdx}:a]${chain.join(',')}[${lbl}]`)
    aLabels.push(`[${lbl}]`)
  })

  filterParts.push(
    `${aLabels.join('')}amix=inputs=${aLabels.length}:duration=first:normalize=0[aout]`
  )

  const res = await runProcess(
    ffmpegPath,
    [
      '-y',
      '-v',
      'error',
      ...inputArgs,
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      '[aout]',
      '-t',
      total.toFixed(4),
      '-vn',
      '-acodec',
      'pcm_s16le',
      '-ar',
      '16000',
      '-ac',
      '1',
      outWavPath
    ],
    { signal }
  )

  if (res.aborted) return { ok: false, duration: total, canceled: true }
  if (res.code !== 0 || !existsSync(outWavPath)) {
    return { ok: false, duration: total, error: res.stderr.trim() || 'Ses mixdown başarısız.' }
  }
  return { ok: true, duration: total }
}

export async function runAsrModelDownload(
  modelId: AsrModelId,
  win: BrowserWindow | null
): Promise<{ ok: boolean; canceled?: boolean; error?: string }> {
  if (activeAsrAbort) {
    return { ok: false, error: 'Zaten devam eden bir ASR indirme veya deşifre işlemi var.' }
  }
  const ac = new AbortController()
  activeAsrAbort = ac
  try {
    const res = await downloadAsrModel(
      modelId,
      (percent, message) => sendAsrProgress(win, { stage: 'downloading', percent, message }),
      ac.signal
    )
    return { ok: res.ok, canceled: res.canceled, error: res.error }
  } finally {
    if (activeAsrAbort === ac) activeAsrAbort = null
  }
}

export async function generateTimelineSubtitles(
  req: AsrGenerateRequest,
  win: BrowserWindow | null
): Promise<AsrGenerateResult> {
  if (activeAsrAbort) {
    return { ok: false, error: 'Zaten devam eden bir otomatik altyazı işlemi var.' }
  }

  const ac = new AbortController()
  activeAsrAbort = ac
  const tempDir = join(tmpdir(), `noircut-asr-${process.pid}-${Date.now()}`)

  try {
    const binCheck = await ensureWhisperCliBinary(
      (percent, message) => sendAsrProgress(win, { stage: 'downloading', percent, message }),
      ac.signal
    )
    if (!binCheck.ok || !binCheck.path) {
      return {
        ok: false,
        canceled: binCheck.canceled,
        binaryMissing: !binCheck.canceled,
        error: binCheck.error
      }
    }
    const whisperBin = binCheck.path

    await mkdir(tempDir, { recursive: true })
    const wavPath = join(tempDir, 'temp_asr.wav')
    const outPrefix = join(tempDir, 'asr_out')

    // 1. Timeline Audio Mixdown (16kHz mono s16le WAV)
    sendAsrProgress(win, {
      stage: 'mixdown',
      percent: 5,
      message: 'Timeline ses kanalları birleştiriliyor (16 kHz PCM)…'
    })
    const mix = await mixdownTimelineAudioToWav(req.clips, req.lanes, wavPath, ac.signal)
    if (!mix.ok) {
      return {
        ok: false,
        canceled: mix.canceled,
        silentTimeline: mix.silentTimeline,
        error: mix.error
      }
    }

    // 2. Model kontrolü & gerekirse on-demand indirme
    const models = getAsrModelsStatus()
    const targetModel = models.find((m) => m.id === req.modelId) ?? models[0]
    let modelPath = targetModel.path
    if (!targetModel.installed) {
      const dl = await downloadAsrModel(
        targetModel.id,
        (percent, message) => sendAsrProgress(win, { stage: 'downloading', percent, message }),
        ac.signal
      )
      if (!dl.ok || !dl.path) {
        return { ok: false, canceled: dl.canceled, error: dl.error }
      }
      modelPath = dl.path
    }

    // 3. whisper-cli çalıştırma
    const meta = getAsrModelMeta(targetModel.id)
    sendAsrProgress(win, {
      stage: 'transcribing',
      percent: 0,
      message: `${meta.label} ile konuşma çözümleniyor…`
    })

    const langArg = req.language && req.language !== 'auto' ? req.language.split('-')[0] : 'auto'
    const maxLen = Math.max(12, Math.min(80, Math.round(req.maxLineChars || 42)))

    const whisperEnv =
      process.platform === 'linux'
        ? {
            ...process.env,
            LD_LIBRARY_PATH: [dirname(whisperBin), process.env.LD_LIBRARY_PATH]
              .filter(Boolean)
              .join(':')
          }
        : undefined

    const wRes = await runProcess(
      whisperBin,
      [
        '-m',
        modelPath,
        '-f',
        wavPath,
        '-l',
        langArg,
        '--split-on-word',
        '-ml',
        String(maxLen),
        '-ojf',
        '-of',
        outPrefix,
        '-pp'
      ],
      {
        signal: ac.signal,
        env: whisperEnv,
        onStderr: (chunk) => {
          const pctMatch = chunk.match(/progress\s*=\s*(\d{1,3})%/i)
          if (pctMatch) {
            const pct = Math.min(99, Math.max(0, Number(pctMatch[1])))
            sendAsrProgress(win, {
              stage: 'transcribing',
              percent: pct,
              message: `Konuşma çözümleniyor… (%${pct})`
            })
            return
          }
          const tsMatch = chunk.match(/-->\s*(\d{2}):(\d{2}):(\d{2})[.,](\d{3})/)
          if (tsMatch && mix.duration > 0) {
            const sec =
              Number(tsMatch[1]) * 3600 +
              Number(tsMatch[2]) * 60 +
              Number(tsMatch[3]) +
              Number(tsMatch[4]) / 1000
            const pct = Math.min(99, Math.max(0, Math.round((sec / mix.duration) * 100)))
            sendAsrProgress(win, {
              stage: 'transcribing',
              percent: pct,
              message: `Konuşma çözümleniyor… (%${pct})`
            })
          }
        }
      }
    )

    if (wRes.aborted) {
      return { ok: false, canceled: true }
    }
    const jsonPath = `${outPrefix}.json`
    if (wRes.code !== 0 || !existsSync(jsonPath)) {
      return {
        ok: false,
        error: wRes.stderr.trim() || `whisper-cli çıkış kodu: ${wRes.code}`
      }
    }

    const rawJson = await readFile(jsonPath, 'utf8')
    const segments = parseWhisperOjfJson(rawJson, langArg)
    sendAsrProgress(win, {
      stage: 'transcribing',
      percent: 100,
      message: `${segments.length} altyazı bloğu oluşturuldu.`
    })

    return {
      ok: true,
      segments,
      mode: req.mode
    }
  } catch (err) {
    if (ac.signal.aborted) {
      return { ok: false, canceled: true }
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    }
  } finally {
    if (activeAsrAbort === ac) activeAsrAbort = null
    try {
      await rm(tempDir, { recursive: true, force: true })
    } catch {
      // yoksay
    }
  }
}
