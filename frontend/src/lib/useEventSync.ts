import { useEffect } from 'react'
import { api } from './api'
import { useEventUi } from './eventStore'
import { tNow, useStore } from './store'

/** Keeps the event UI state in sync with the backend and reacts to session / false start events (once, from App). */
export function useEventSync(): void {
  const ws = useStore((s) => s.ws)
  const sessionId = useStore((s) => s.race.session?.session_id ?? null)
  useEffect(() => {
    if (ws !== 'open') return
    useEventUi.getState().refresh().catch(() => undefined)
  }, [ws, sessionId])

  useEffect(() => {
    const seen = new WeakSet<object>(useStore.getState().events)
    return useStore.subscribe((s) => {
      for (const e of s.events) {
        if (seen.has(e)) continue
        seen.add(e)
        if (e.type === 'false_start') {
          const car = useStore.getState().race.cars.find((c) => c.address === e.address)
          const who = car ? car.driver_name || car.name : null
          const key =
            e.action === 'penalty'
              ? 'ev.toast.false_start_penalty'
              : e.action === 'restart'
                ? 'ev.toast.false_start_restart'
                : 'ev.toast.false_start'
          useStore.getState().pushToast(
            tNow(key, { name: who ?? tNow('ev.toast.unknown_car'), seconds: Math.round(e.penalty_ms / 1000) }),
            'error',
          )
        } else if (e.type === 'session_finished') {
          const id = e.session_id
          api.event().then(
            (ev) => {
              const ui = useEventUi.getState()
              ui.setEvent(ev)
              const r = ev.results.find((x) => x.session_id === id)
              if (r) ui.showFinished(r)
            },
            () => undefined,
          )
        }
      }
    })
  }, [])
}
