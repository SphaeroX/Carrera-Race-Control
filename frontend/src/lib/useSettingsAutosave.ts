import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { apiErrorMessage, notifyError } from './errors'
import { useT } from '../i18n/useT'
import { applyPatch, dropSaved, isEmptyPatch, mergePatch, type SettingsPatch } from './settingsPatch'
import { saveSettings, saveSettingsKeepalive } from './settingsSave'
import { useStore } from './store'

const AUTOSAVE_MS = 400

export type SaveStatus =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  | { kind: 'error'; message: string }

/**
 * Debounced autosave for the Settings page: edits live in a local patch on top of the store's
 * settings, and a save applies only that patch to the server's current settings.
 */
export function useSettingsAutosave() {
  const t = useT()
  const [patch, setPatch] = useState<SettingsPatch>({})
  const [status, setStatus] = useState<SaveStatus>({ kind: 'idle' })
  const pending = useRef<SettingsPatch>({})
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mounted = useRef(true)

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const sent = pending.current
    if (isEmptyPatch(sent)) return
    setStatus({ kind: 'saving' })
    try {
      await saveSettings((s) => applyPatch(s, sent))
      pending.current = dropSaved(pending.current, sent)
      setPatch(pending.current)
      setStatus({ kind: 'saved' })
    } catch (e) {
      // After leaving the page there is no status line any more.
      if (mounted.current) setStatus({ kind: 'error', message: apiErrorMessage(e, t) })
      else notifyError(e)
    }
  }, [t])

  const flushRef = useRef(flush)
  useEffect(() => {
    flushRef.current = flush
  }, [flush])

  useEffect(() => {
    mounted.current = true
    const onUnload = () => {
      if (!isEmptyPatch(pending.current)) saveSettingsKeepalive((s) => applyPatch(s, pending.current))
    }
    window.addEventListener('beforeunload', onUnload)
    return () => {
      mounted.current = false
      window.removeEventListener('beforeunload', onUnload)
      void flushRef.current()
    }
  }, [])

  // Another device may have changed something since the app was opened: show what is saved now.
  useEffect(() => {
    const before = useStore.getState().settings
    api.getSettings().then(
      (s) => {
        // A save that landed meanwhile is newer than this answer.
        if (useStore.getState().settings === before) useStore.getState().setSettings(s)
      },
      () => undefined,
    )
  }, [])

  const edit = useCallback((p: SettingsPatch) => {
    pending.current = mergePatch(pending.current, p)
    setPatch(pending.current)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void flushRef.current(), AUTOSAVE_MS)
  }, [])

  return { patch, status, edit, flush }
}
