import { useEffect } from 'react'
import { useT } from '../i18n/useT'

/** Ask before leaving with unsaved work: tab close, reload and in-app links. */
export function useUnsavedGuard(dirty: boolean): void {
  const t = useT()
  useEffect(() => {
    if (!dirty) return
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault()
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href^="#/"]')
      if (a && !window.confirm(t('editor.leave_confirm'))) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', onUnload)
    document.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('beforeunload', onUnload)
      document.removeEventListener('click', onClick, true)
    }
  }, [dirty, t])
}
