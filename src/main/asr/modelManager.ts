import { app } from 'electron'
import { createWriteStream, existsSync, statSync } from 'fs'
import { mkdir, rename, rm } from 'fs/promises'
import { join } from 'path'
import type { AsrModelId, AsrModelStatus } from '../../shared/types'
import { verifyFileSha256 } from './checksum'

export interface AsrModelCatalogEntry {
  id: AsrModelId
  filename: string
  label: string
  sizeLabel: string
  url: string
  sha256: string
}

export const ASR_MODELS_CATALOG: AsrModelCatalogEntry[] = [
  {
    id: 'ggml-base',
    filename: 'ggml-base.bin',
    label: 'Base (Hızlı Taslak)',
    sizeLabel: '~142 MB',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
    sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe'
  },
  {
    id: 'ggml-small',
    filename: 'ggml-small.bin',
    label: 'Small (Dengeli)',
    sizeLabel: '~466 MB',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin',
    sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b'
  },
  {
    id: 'ggml-large-v3-turbo-q5_0',
    filename: 'ggml-large-v3-turbo-q5_0.bin',
    label: 'Large v3 Turbo Q5 (Yüksek Doğruluk / Türkçe)',
    sizeLabel: '~574 MB',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin',
    sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2'
  }
]

export function getAsrModelsDir(): string {
  return join(app.getPath('userData'), 'models')
}

export function getAsrModelMeta(modelId: AsrModelId): AsrModelCatalogEntry {
  return ASR_MODELS_CATALOG.find((m) => m.id === modelId) ?? ASR_MODELS_CATALOG[0]
}

export function getAsrModelsStatus(): AsrModelStatus[] {
  const dir = getAsrModelsDir()
  return ASR_MODELS_CATALOG.map((m) => {
    const filePath = join(dir, m.filename)
    let installed = false
    let sizeBytes = 0
    if (existsSync(filePath)) {
      try {
        const st = statSync(filePath)
        sizeBytes = st.size
        installed = st.isFile() && st.size > 1_000_000
      } catch {
        installed = false
      }
    }
    return {
      ...m,
      installed,
      sizeBytes,
      path: filePath
    }
  })
}

export async function downloadAsrModel(
  modelId: AsrModelId,
  onProgress: (percent: number, message: string) => void,
  signal?: AbortSignal
): Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }> {
  const meta = getAsrModelMeta(modelId)
  const dir = getAsrModelsDir()
  await mkdir(dir, { recursive: true })

  const finalPath = join(dir, meta.filename)
  if (existsSync(finalPath)) {
    try {
      if (statSync(finalPath).size > 1_000_000) {
        onProgress(100, `${meta.label} modeli zaten kurulu.`)
        return { ok: true, path: finalPath }
      }
    } catch {
      // devam et
    }
  }

  const partPath = `${finalPath}.part`
  const cleanupPart = async () => {
    try {
      await rm(partPath, { force: true })
    } catch {
      // yoksay
    }
  }

  await cleanupPart()

  try {
    onProgress(0, `${meta.label} indiriliyor (${meta.sizeLabel})…`)
    const res = await fetch(meta.url, { signal, redirect: 'follow' })
    if (!res.ok || !res.body) {
      await cleanupPart()
      return { ok: false, error: `Model indirilemedi (HTTP ${res.status})` }
    }

    const totalBytes = Number(res.headers.get('content-length') || 0)
    let receivedBytes = 0
    let lastReportedPct = -1

    const ws = createWriteStream(partPath)
    const reader = res.body.getReader()

    try {
      while (true) {
        if (signal?.aborted) {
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
            const pct = Math.min(99, Math.floor((receivedBytes / totalBytes) * 100))
            if (pct !== lastReportedPct) {
              lastReportedPct = pct
              const mbDone = (receivedBytes / (1024 * 1024)).toFixed(1)
              const mbTotal = (totalBytes / (1024 * 1024)).toFixed(0)
              onProgress(pct, `${meta.label} indiriliyor… ${mbDone} / ${mbTotal} MB`)
            }
          }
        }
      }
      await new Promise<void>((resolveEnd, rejectEnd) => {
        ws.end((err?: Error | null) => (err ? rejectEnd(err) : resolveEnd()))
      })
    } catch (streamErr) {
      ws.destroy()
      throw streamErr
    }

    onProgress(99, `${meta.label} SHA-256 ile doğrulanıyor…`)
    const check = await verifyFileSha256(partPath, meta.sha256)
    if (!check.ok) {
      await cleanupPart()
      return {
        ok: false,
        error: `Model SHA-256 doğrulaması başarısız (beklenen: ${check.expected.slice(0, 12)}…, alınan: ${check.actual.slice(0, 12)}…).`
      }
    }

    await rename(partPath, finalPath)
    onProgress(100, `${meta.label} indirildi ve hazır.`)
    return { ok: true, path: finalPath }
  } catch (err) {
    await cleanupPart()
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      return { ok: false, canceled: true }
    }
    return {
      ok: false,
      error: `Model indirme hatası: ${err instanceof Error ? err.message : String(err)}`
    }
  }
}
