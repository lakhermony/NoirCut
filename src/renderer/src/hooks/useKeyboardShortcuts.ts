import { useEffect, useRef } from 'react'
import { MAIN_TABS } from '../components/CommandIsland'
import type { EditTool } from '../components/timeline/TimelineToolbar'
import type { Tab } from '../types'

export interface UseKeyboardShortcutsParams {
  showLauncher: boolean
  exportOpen: boolean
  aboutOpen: boolean
  hasPendingRecovery: boolean
  rippleMode: boolean
  selectedEffectClipId: string | null
  getSelectedClipCount: () => number
  setTab: React.Dispatch<React.SetStateAction<Tab>>
  setEditTool: React.Dispatch<React.SetStateAction<EditTool>>
  handleSaveProject: () => void
  handleLoadProject: () => void
  handleUndo: () => void
  handleRedo: () => void
  copySelectedClips: () => void
  pasteClipsAction: () => void
  handleSelectAllClips: () => void
  handleGroupSelected: () => void
  handleLinkSelected: () => void
  handleClearSelection: () => void
  handleApplyJLCutMacro: (kind: 'j' | 'l', frames: number) => void
  togglePlay: () => void
  shuttleReverse: () => number
  shuttlePause: () => void
  shuttleForward: () => number
  handleMarkIn: () => void
  handleMarkOut: () => void
  handleAddMarkerAtPlayhead: () => void
  cut: () => void
  removeEffectClip: (id: string) => void
  handleAtomicRippleDelete: () => void
  deleteSelected: () => void
  showToast: (msg: string) => void
}

/**
 * Global NLE klavye kısayolları yöneticisi.
 * Tüm güncel callback ve durumları `latestRef` üzerinden okur; pencere dinleyicileri
 * yalnızca bir kez bağlanır (sıfır re-bind maliyeti, sıfır stale closure).
 */
export function useKeyboardShortcuts(params: UseKeyboardShortcutsParams): void {
  const latestRef = useRef(params)
  latestRef.current = params

  useEffect(() => {
    const isTyping = (t: EventTarget | null) => {
      const el = (t as HTMLElement | null) ?? (document.activeElement as HTMLElement | null)
      if (!el) return false
      if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return true
      if (el.tagName === 'INPUT') {
        const type = (el as HTMLInputElement).type
        return type !== 'range' && type !== 'checkbox' && type !== 'radio' && type !== 'button'
      }
      return false
    }

    const isTextEditingTarget = (t: EventTarget | null) => {
      const el = t as HTMLElement | null
      if (!el) return false
      return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable
    }

    const onTabSwitchKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey) return
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
      if (isTextEditingTarget(e.target) || e.repeat) return
      e.preventDefault()
      e.stopPropagation()
      const delta = e.key === 'ArrowRight' ? 1 : -1
      latestRef.current.setTab((cur) => {
        const idx = MAIN_TABS.findIndex((t) => t.id === cur)
        if (idx === -1) {
          return delta > 0 ? MAIN_TABS[0].id : MAIN_TABS[MAIN_TABS.length - 1].id
        }
        return MAIN_TABS[(idx + delta + MAIN_TABS.length) % MAIN_TABS.length].id
      })
    }

    const onKeyDown = (e: KeyboardEvent) => {
      const p = latestRef.current
      const keyLower = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && keyLower === 's') {
        e.preventDefault()
        p.handleSaveProject()
        return
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'o') {
        e.preventDefault()
        p.handleLoadProject()
        return
      }
      if (isTyping(e.target) || e.repeat) return
      if ((e.ctrlKey || e.metaKey) && keyLower === 'z') {
        e.preventDefault()
        if (e.shiftKey) {
          p.handleRedo()
        } else {
          p.handleUndo()
        }
        return
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'y') {
        e.preventDefault()
        p.handleRedo()
        return
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'c' && !e.shiftKey && !e.altKey) {
        const selText = window.getSelection?.()?.toString() ?? ''
        if (
          selText.length > 0 ||
          p.showLauncher ||
          p.exportOpen ||
          p.aboutOpen ||
          p.hasPendingRecovery
        ) {
          return
        }
        e.preventDefault()
        p.copySelectedClips()
        return
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'v' && !e.shiftKey && !e.altKey) {
        const selText = window.getSelection?.()?.toString() ?? ''
        if (
          selText.length > 0 ||
          p.showLauncher ||
          p.exportOpen ||
          p.aboutOpen ||
          p.hasPendingRecovery
        ) {
          return
        }
        e.preventDefault()
        p.pasteClipsAction()
        return
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'a') {
        e.preventDefault()
        p.handleSelectAllClips()
        return
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'g') {
        e.preventDefault()
        p.handleGroupSelected()
        return
      }
      if ((e.ctrlKey || e.metaKey) && keyLower === 'l') {
        e.preventDefault()
        p.handleLinkSelected()
        return
      }
      if (e.key === 'Escape') {
        if (p.getSelectedClipCount() > 0) {
          e.preventDefault()
          p.handleClearSelection()
          return
        }
      }
      if (e.shiftKey && keyLower === 'j' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        p.handleApplyJLCutMacro('j', 12)
        return
      }
      if (e.shiftKey && keyLower === 'l' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        p.handleApplyJLCutMacro('l', 12)
        return
      }
      if (keyLower === 'v' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        p.setEditTool('select')
        return
      }
      if (keyLower === 'y' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        p.setEditTool('slip')
        return
      }
      if (keyLower === 'u' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        p.setEditTool('slide')
        return
      }
      if (e.code === 'Space') {
        e.preventDefault()
        p.togglePlay()
      } else if (keyLower === 'j' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        const rate = p.shuttleReverse()
        if (rate < 0) p.showToast(`◀◀ Geri Sarma ${Math.abs(rate)}x (J)`)
      } else if (keyLower === 'k' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        p.shuttlePause()
        p.showToast('❚❚ Durduruldu (K)')
      } else if (keyLower === 'l' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        const rate = p.shuttleForward()
        if (rate > 0) p.showToast(`▶▶ İleri Oynatma ${rate}x (L)`)
      } else if (keyLower === 'i' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        p.handleMarkIn()
      } else if (keyLower === 'o' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        p.handleMarkOut()
      } else if (keyLower === 'm' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        p.handleAddMarkerAtPlayhead()
      } else if (keyLower === 'c' && !e.ctrlKey && !e.metaKey) {
        p.cut()
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        if (p.selectedEffectClipId) {
          p.removeEffectClip(p.selectedEffectClipId)
        } else if (e.shiftKey || p.rippleMode) {
          p.handleAtomicRippleDelete()
        } else {
          p.deleteSelected()
        }
      }
    }

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTyping(e.target)) e.preventDefault()
    }

    window.addEventListener('keydown', onTabSwitchKeyDown, { capture: true })
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onTabSwitchKeyDown, { capture: true })
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [])
}
