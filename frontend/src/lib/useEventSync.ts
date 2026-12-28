import { useEffect } from 'react'
import { api } from './api'
import { useEventUi } from './eventStore'
import { tNow, useStore } from './store'
import type { RaceState } from './types'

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
    return useStore.subscribe((s, prev) => {
      if (s.race !== prev.race) {
        // The result dialog is over once any device moved on to another session or a new race.
        const session = (r: RaceState) => r.session?.session_id
        const started = s.race.phase === 'starting' && prev.race.phase !== 'starting'
        if (useEventUi.getState().finished && (started || session(s.race) !== session(prev.race))) {
          useEventUi.getState().showFinished(null)
        }
      }
      // Somebody created on another device sits in a car: this page does not know the name yet.
      if (s.assignments !== prev.assignments && Object.values(s.assignments).some((id) => !s.drivers.some((d) => d.id === id))) {
        api.drivers().then((r) => useStore.getState().setDrivers(r.drivers), () => undefined)
      }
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
            'info', // no failure of the app; on the TV the start lights show it in full
          )
        } else if (e.type === 'session_finished') {
          const id = e.session_id
          api.event().then(
            (ev) => {
              const ui = useEventUi.getState()
              ui.setEvent(ev)
              const r = ev.results.find((x) => x.session_id === id)
              // Another device may have moved on before the answer arrived.
              const now = useStore.getState().race.session
              if (r && (!now || now.session_id === id)) ui.showFinished(r)
            },
            () => undefined,
          )
        }
      }
    })
  }, [])
}
