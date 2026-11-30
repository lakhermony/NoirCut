import type { SubtitleSegment, SubtitleWord } from '../../shared/timeline'

interface WhisperOjfToken {
  text?: string
  offsets?: { from?: number; to?: number }
  t_dtw?: number
}

interface WhisperOjfItem {
  offsets?: { from?: number; to?: number }
  timestamps?: { from?: string; to?: string }
  text?: string
  tokens?: WhisperOjfToken[]
}

interface WhisperOjfJson {
  transcription?: WhisperOjfItem[]
  result?: { language?: string }
}

/**
 * `whisper-cli -ojf` çıktısını NoirCut'ın `SubtitleSegment[]` (`id`, `start`, `end`, `text`, `words`)
 * yapısına dönüştürür.
 */
export function parseWhisperOjfJson(
  rawJson: string,
  fallbackLang = 'auto'
): SubtitleSegment[] {
  const parsed = JSON.parse(rawJson) as WhisperOjfJson
  const items = Array.isArray(parsed?.transcription) ? parsed.transcription : []
  const detectedLang = parsed?.result?.language || fallbackLang
  const segments: SubtitleSegment[] = []

  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const text = (item.text ?? '').replace(/\s+/g, ' ').trim()
    if (!text) continue

    const startMs = Math.max(0, Number(item.offsets?.from ?? 0))
    const endMs = Math.max(startMs + 80, Number(item.offsets?.to ?? startMs + 500))

    const words: SubtitleWord[] = []
    if (Array.isArray(item.tokens)) {
      for (const tok of item.tokens) {
        const wText = (tok.text ?? '').trim()
        // Özel whisper kontrol token'larını ([_BEG_], [_TT_...]) atla
        if (!wText || /^\[_.*\]$/.test(wText)) continue
        const wFrom = Math.max(startMs, Number(tok.offsets?.from ?? startMs))
        const wTo = Math.max(wFrom + 20, Number(tok.offsets?.to ?? wFrom + 80))
        words.push({
          startMs: wFrom,
          endMs: wTo,
          text: wText
        })
      }
    }

    segments.push({
      id: `asr_${Date.now()}_${i}`,
      start: Number((startMs / 1000).toFixed(3)),
      end: Number((endMs / 1000).toFixed(3)),
      text,
      language: detectedLang,
      words: words.length > 0 ? words : undefined
    })
  }

  return segments
}
