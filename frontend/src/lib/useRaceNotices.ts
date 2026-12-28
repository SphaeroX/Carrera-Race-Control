import { useEffect } from 'react'
import { incidentPlace, incidentSector } from './incidents'
import { parseHash } from './route'
import { tNow, useStore, type AppState } from './store'

/** Did a race on this screen just end with something to show? A reload of an old result did not. */
export function resultJustIn(now: Pick<AppState, 'race'>, before: Pick<AppState, 'race'>): boolean {
  const was = before.race.phase
  return (
    (was === 'running' || was === 'paused') &&
    now.race.phase === 'finished' &&
    !now.race.session && // an event session has its own result dialog
    now.race.cars.some((c) => c.position !== null)
  )
}

/** Opens the result view at the finish and closes it when the next race begins (once, from App). */
export function useResultView(): void {
  useEffect(
    () =>
      useStore.subscribe((s, prev) => {
        if (s.race === prev.race) return
        if (s.race.phase !== 'finished') {
          if (s.resultOpen) s.setResultOpen(false)
        } else if (resultJustIn(s, prev)) s.setResultOpen(true)
      }),
    [],
  )
}

/**
 * Toast on a new incident, only where the marshal panel is not on screen anyway (events already
 * in the store at mount are not replayed).
 */
export function useIncidentToasts(): void {
  useEffect(() => {
    const seen = new WeakSet<object>(useStore.getState().events)
    return useStore.subscribe((s) => {
      for (const e of s.events) {
        if (seen.has(e)) continue
        seen.add(e)
        if (e.type !== 'incident_started' || parseHash(window.location.hash).name === 'dashboard') continue
        const car = s.race.cars.find((c) => c.address === e.address)
        const name = car ? car.driver_name || car.name : `#${e.address + 1}`
        const text = tNow('event.incident_started', { name })
        const place = incidentSector(e, s.race.num_sectors) !== null ? incidentPlace(e, s.race.num_sectors, tNow) : null
        s.pushToast(place ? tNow('incident.toast_at', { text, place }) : text, 'info')
      }
    })
  }, [])
}
