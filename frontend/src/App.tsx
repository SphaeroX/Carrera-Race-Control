import { lazy, Suspense, useEffect } from 'react'
import { Header } from './components/Header'
import { SessionResultModal } from './components/event/SessionResultModal'
import { ShortcutHelp } from './components/ShortcutHelp'
import { Toasts } from './components/Toasts'
import { useLanguage, useT } from './i18n/useT'
import { api } from './lib/api'
import { audioPlayer } from './lib/audio'
import { connectionErrorMessage } from './lib/errors'
import { refreshEventData } from './lib/eventData'
import { adoptFirstRun } from './lib/firstRun'
import { useLayoutSync } from './lib/layout'
import { parseHash, useRoute } from './lib/route'
import { useStore } from './lib/store'
import { useEventSync } from './lib/useEventSync'
import { useFuelToasts } from './lib/useFuelToasts'
import { useIncidentToasts, useResultView } from './lib/useRaceNotices'
import { useShortcuts } from './lib/useShortcuts'
import { wsClient } from './lib/ws'
import { Dashboard } from './pages/Dashboard'

// Secondary pages are loaded on demand to keep the initial bundle small.
const History = lazy(() => import('./pages/History').then((m) => ({ default: m.History })))
const HistoryDetail = lazy(() => import('./pages/History').then((m) => ({ default: m.HistoryDetail })))
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))
const Drivers = lazy(() => import('./pages/Drivers').then((m) => ({ default: m.Drivers })))
const Garage = lazy(() => import('./pages/Garage').then((m) => ({ default: m.Garage })))
const TvMode = lazy(() => import('./pages/TvMode').then((m) => ({ default: m.TvMode })))
const EventPage = lazy(() => import('./pages/EventPage').then((m) => ({ default: m.EventPage })))
const TrackEditor = lazy(() => import('./pages/TrackEditor').then((m) => ({ default: m.TrackEditor })))
const CameraPage = lazy(() => import('./pages/CameraPage').then((m) => ({ default: m.CameraPage })))

export default function App() {
  const route = useRoute()
  const t = useT()
  const language = useLanguage()
  const ws = useStore((s) => s.ws)
  const conn = useStore((s) => s.connection)

  useShortcuts()
  useLayoutSync()
  useEventSync()
  useResultView()
  useIncidentToasts()
  useFuelToasts()

  useEffect(() => {
    wsClient.start()
    return () => wsClient.stop()
  }, [])

  // Settings, roster and assignments: load when the backend is reachable and again on page
  // focus, because another device may have changed them.
  useEffect(() => {
    if (ws !== 'open') return
    const loadSettings = () => {
      const before = useStore.getState().settings
      api.getSettings().then(
        (s) => {
          // Something newer landed meanwhile (a save, a change on another device): ask again.
          if (useStore.getState().settings !== before) return loadSettings()
          useStore.getState().setSettings(s)
          adoptFirstRun(s)
        },
        () => undefined,
      )
    }
    const load = () => {
      void refreshEventData()
      loadSettings()
    }
    load()
    const on = () => {
      if (document.visibilityState !== 'hidden') load()
    }
    window.addEventListener('focus', on)
    document.addEventListener('visibilitychange', on)
    return () => {
      window.removeEventListener('focus', on)
      document.removeEventListener('visibilitychange', on)
    }
  }, [ws])

  // The first touch or key anywhere allows sound (browser autoplay rule).
  useEffect(() => {
    const on = () => void audioPlayer.unlock()
    window.addEventListener('pointerdown', on, { once: true })
    window.addEventListener('keydown', on, { once: true })
    return () => {
      window.removeEventListener('pointerdown', on)
      window.removeEventListener('keydown', on)
    }
  }, [])

  useEffect(() => {
    document.documentElement.lang = language
  }, [language])

  // Connection errors as toasts, except where the dashboard explains them in place.
  useEffect(() => {
    if (conn.status !== 'error') return
    if (parseHash(window.location.hash).name === 'dashboard' && useStore.getState().race.phase === 'idle') return
    const msg = connectionErrorMessage(conn, t)
    if (msg) useStore.getState().pushToast(msg)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn.status, conn.error_code, conn.error])

  return (
    // The window itself never scrolls: the header stays put and `main` scrolls on the pages that
    // need it, so the dashboard can be a full-viewport 16:9 grid.
    <div className="flex h-dvh flex-col overflow-hidden">
      {route.name !== 'tv' && <Header route={route} />}
      <main className="min-h-0 flex-1 overflow-y-auto">
        <Suspense fallback={<p className="p-6 text-dim">{t('common.loading')}</p>}>
          {route.name === 'dashboard' && <Dashboard />}
          {route.name === 'history' && <History />}
          {route.name === 'history-detail' && <HistoryDetail id={route.id} />}
          {route.name === 'settings' && <SettingsPage />}
          {route.name === 'drivers' && <Drivers />}
          {route.name === 'event' && <EventPage />}
          {route.name === 'garage' && <Garage />}
          {route.name === 'tv' && <TvMode />}
          {route.name === 'track' && <TrackEditor layout={route.layout} />}
          {route.name === 'camera' && <CameraPage />}
        </Suspense>
      </main>
      {route.name !== 'tv' && <SessionResultModal />}
      <Toasts errorsOnly={route.name === 'tv'} />
      <ShortcutHelp />
    </div>
  )
}
