import { useEffect, useState } from 'react'
import type {
  MediaItem,
  MissingMediaTarget,
  RelinkApplyEntry,
  RelinkMatchConfidence
} from '../../../shared/types'

interface PendingMatch {
  matchedPath: string
  matchedName: string
  confidence: RelinkMatchConfidence | 'manual'
  approved: boolean
}

function formatBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes)) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function MediaRelinkModal({
  open,
  offlineItems,
  onClose,
  onApplyRelink
}: {
  open: boolean
  offlineItems: MediaItem[]
  onClose: () => void
  onApplyRelink: (entries: RelinkApplyEntry[]) => Promise<void>
}) {
  const [matches, setMatches] = useState<Record<string, PendingMatch>>({})
  const [scanning, setScanning] = useState(false)
  const [applying, setApplying] = useState(false)
  const [scanSummary, setScanSummary] = useState<string | null>(null)

  useEffect(() => {
    if (!open) {
      setMatches({})
      setScanSummary(null)
      setScanning(false)
      setApplying(false)
    }
  }, [open])

  if (!open) return null

  const approvedEntries: RelinkApplyEntry[] = Object.entries(matches)
    .filter(([, m]) => m.approved && Boolean(m.matchedPath))
    .map(([mediaId, m]) => ({ mediaId, newPath: m.matchedPath }))

  const handleScanFolder = async () => {
    if (!window.noircut?.relinkSelectFolder || !window.noircut?.relinkScanFolder) return
    const folder = await window.noircut.relinkSelectFolder()
    if (!folder) return
    setScanning(true)
    setScanSummary(null)
    try {
      const targets: MissingMediaTarget[] = offlineItems.map((m) => ({
        id: m.id,
        path: m.path,
        name: m.name,
        fileSize: m.fileSize,
        duration: m.duration,
        partialHash: m.partialHash,
        mediaKind: m.mediaKind
      }))
      const res = await window.noircut.relinkScanFolder(targets, folder)
      if (!res.ok) {
        setScanSummary(`Tarama hatası: ${res.error ?? 'Bilinmeyen hata'}`)
        return
      }
      setMatches((prev) => {
        const next = { ...prev }
        for (const c of res.matches) {
          next[c.mediaId] = {
            matchedPath: c.matchedPath,
            matchedName: c.matchedName,
            confidence: c.confidence,
            // Yalnızca exact ve likely otomatik işaretlenir; name_only kullanıcı onayı bekler
            approved: c.confidence === 'exact' || c.confidence === 'likely'
          }
        }
        return next
      })
      setScanSummary(
        `${res.scannedFiles} dosya tarandı · ${res.matches.length}/${offlineItems.length} eşleşme bulundu.`
      )
    } finally {
      setScanning(false)
    }
  }

  const handlePickSingleFile = async (item: MediaItem) => {
    if (!window.noircut?.relinkSelectFile) return
    const picked = await window.noircut.relinkSelectFile(item.name)
    if (!picked) return
    const matchedName = picked.split(/[\\/]/).pop() || picked
    setMatches((prev) => ({
      ...prev,
      [item.id]: {
        matchedPath: picked,
        matchedName,
        confidence: 'manual',
        approved: true
      }
    }))
  }

  const toggleApprove = (mediaId: string) => {
    setMatches((prev) => {
      const cur = prev[mediaId]
      if (!cur) return prev
      return { ...prev, [mediaId]: { ...cur, approved: !cur.approved } }
    })
  }

  const handleConfirm = async () => {
    if (approvedEntries.length === 0) return
    setApplying(true)
    try {
      await onApplyRelink(approvedEntries)
      onClose()
    } finally {
      setApplying(false)
    }
  }

  return (
    <div
      data-testid="media-relink-modal"
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
    >
      <div className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#121419]/95 shadow-2xl">
        {/* Üst Başlık */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
              <h2 className="text-sm font-semibold tracking-wide text-zinc-100">
                Kayıp Medya Yeniden Bağlama ({offlineItems.length})
              </h2>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Taşınmış veya yolu değişmiş dosyaları tek bir klasör taramasıyla otomatik eşleştirin.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-xs text-zinc-400 transition hover:bg-white/5 hover:text-zinc-200"
          >
            ✕
          </button>
        </div>

        {/* Otomatik Tarama Çubuğu */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 bg-white/[0.02] px-5 py-3">
          <button
            type="button"
            data-testid="relink-scan-folder-btn"
            disabled={scanning || applying}
            onClick={() => void handleScanFolder()}
            className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-[#0e1013] transition hover:brightness-110 disabled:opacity-50"
          >
            {scanning ? 'Klasör Taranıyor…' : 'Klasör Seç ve Otomatik Tara'}
          </button>
          {scanSummary && <span className="text-xs text-zinc-300">{scanSummary}</span>}
        </div>

        {/* Kayıp Medya Listesi */}
        <div className="flex-1 space-y-2 overflow-y-auto px-5 py-3">
          {offlineItems.map((item) => {
            const match = matches[item.id]
            return (
              <div
                key={item.id}
                className="rounded-xl border border-white/10 bg-white/[0.02] px-3.5 py-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-semibold text-zinc-100">
                        {item.name}
                      </span>
                      <span className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                        {formatBytes(item.fileSize)}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[10px] text-zinc-500" title={item.path}>
                      Eski yol: {item.path}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={applying}
                    onClick={() => void handlePickSingleFile(item)}
                    className="shrink-0 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-200 transition hover:bg-white/10"
                  >
                    Elle Seç
                  </button>
                </div>

                {match ? (
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-black/30 px-2.5 py-1.5">
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={match.approved}
                        onChange={() => toggleApprove(item.id)}
                        className="h-3.5 w-3.5 accent-[var(--accent)]"
                      />
                      <span className="truncate font-mono text-[11px] text-zinc-200" title={match.matchedPath}>
                        {match.matchedPath}
                      </span>
                    </label>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        match.confidence === 'exact'
                          ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                          : match.confidence === 'likely' || match.confidence === 'manual'
                            ? 'bg-lime-500/20 text-lime-200 ring-1 ring-lime-500/40'
                            : 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                      }`}
                    >
                      {match.confidence === 'exact'
                        ? 'Kesin Eşleşme'
                        : match.confidence === 'likely'
                          ? 'Güçlü Aday'
                          : match.confidence === 'manual'
                            ? 'Elle Seçildi'
                            : 'Yalnızca İsim (Onayla)'}
                    </span>
                  </div>
                ) : (
                  <div className="mt-1.5 text-[10px] text-rose-300/80">
                    Henüz eşleşme bulunamadı — klasör tarayın veya elle seçin.
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {/* Alt Aksiyonlar */}
        <div className="flex items-center justify-between border-t border-white/10 px-5 py-3.5">
          <button
            type="button"
            disabled={applying}
            onClick={onClose}
            className="rounded-lg border border-white/10 px-3.5 py-1.5 text-xs text-zinc-300 transition hover:bg-white/5"
          >
            Şimdilik Offline Devam Et
          </button>
          <button
            type="button"
            data-testid="relink-confirm-btn"
            disabled={approvedEntries.length === 0 || applying}
            onClick={() => void handleConfirm()}
            className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-[#0e1013] transition hover:brightness-110 disabled:opacity-40"
          >
            {applying
              ? 'Bağlanıyor…'
              : `Seçilenleri Bağla (${approvedEntries.length})`}
          </button>
        </div>
      </div>
    </div>
  )
}
