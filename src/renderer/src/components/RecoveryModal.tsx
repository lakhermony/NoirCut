import type { PendingRecoverySession } from '../../../shared/recovery'

export default function RecoveryModal({
  session,
  busy = false,
  onRecover,
  onOpenOriginal,
  onSaveAs
}: {
  session: PendingRecoverySession
  busy?: boolean
  onRecover: () => void
  onOpenOriginal: () => void
  onSaveAs: () => void
}) {
  const formattedTime = (() => {
    try {
      return new Date(session.lastUpdatedAt).toLocaleString('tr-TR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        day: '2-digit',
        month: 'short'
      })
    } catch {
      return session.lastUpdatedAt
    }
  })()

  return (
    <div
      data-testid="crash-recovery-modal"
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
    >
      <div className="w-full max-w-md rounded-2xl border border-[color:var(--border-subtle)] bg-[var(--bg-panel)] p-5 shadow-[0_24px_64px_rgba(0,0,0,0.75)]">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--accent)]/35 bg-[var(--accent)]/12 text-[var(--accent)]">
            <svg
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-5 w-5"
            >
              <path d="M10 3a7 7 0 1 0 6.3 4" />
              <path d="M16 3v4h-4" />
              <path d="M10 7v3.5l2.5 1.5" />
            </svg>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-[var(--accent)]/15 px-2 py-0.5 font-mono text-[9px] font-semibold tracking-wider text-[var(--accent)]">
                OTURUM KURTARMA
              </span>
              {session.snapshotSource === 'backup' && (
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[9px] text-amber-300">
                  YEDEK SNAPSHOT
                </span>
              )}
            </div>
            <h2 className="mt-1.5 text-sm font-semibold text-[var(--text-primary)]">
              Beklenmeyen Kapanma Tespit Edildi
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
              Son oturum temiz kapatılmadı. Kurtarma günlüğü (WAL) ve anlık görüntü kullanılarak
              çalışmanız geri yüklenebilir.
            </p>
          </div>
        </div>

        <div className="mt-4 space-y-2 rounded-xl border border-white/8 bg-[var(--bg-surface)] p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--text-muted)]">Proje</span>
            <span className="truncate font-medium text-[var(--text-primary)]" title={session.projectName}>
              {session.projectName}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--text-muted)]">Son Kurtarma</span>
            <span className="font-mono text-[11px] text-[var(--text-primary)]">{formattedTime}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--text-muted)]">Günlük İşlemi (WAL)</span>
            <span className="font-mono text-[11px] text-[var(--accent)]">
              {session.appliedJournalCount} işlem
            </span>
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button"
            disabled={busy}
            data-testid="recovery-recover-btn"
            onClick={onRecover}
            className="flex w-full items-center justify-center rounded-xl bg-[var(--accent)] px-4 py-2.5 text-xs font-semibold text-[var(--accent-fg)] shadow-[0_0_20px_var(--accent-glow)] transition hover:brightness-105 disabled:opacity-50"
          >
            Kurtar ve Devam Et
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              data-testid="recovery-open-original-btn"
              onClick={onOpenOriginal}
              className="rounded-xl border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition hover:bg-white/5 disabled:opacity-50"
            >
              Orijinali Aç
            </button>
            <button
              type="button"
              disabled={busy}
              data-testid="recovery-save-as-btn"
              onClick={onSaveAs}
              className="rounded-xl border border-[color:var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition hover:bg-white/5 disabled:opacity-50"
            >
              Farklı Kaydet
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
