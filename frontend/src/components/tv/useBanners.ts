import { useEffect, useRef, useState } from 'react'
import { useFormat, useT } from '../../i18n/useT'
import { api } from '../../lib/api'
import { advance, dismiss, dropKind, emptyQueue, enqueue, nextWake, type Banner, type QueueState } from '../../lib/bannerQueue'
import { bannerForEvent, chequeredBanner, resumeBanner, sessionResultBanner, type BannerContext } from '../../lib/tvBanners'
import { photoVersion } from '../../lib/drivers'
import { useStore } from '../../lib/store'
import type { CarState, Driver } from '../../lib/types'

export interface BannerView {
  banner: Banner
  exiting: boolean
}

/** Photo URL of the driver assigned to a car, if that driver has one. */
function photoOf(car: CarState, drivers: Driver[]): string | null {
  const d = car.driver_id ? drivers.find((x) => x.id === car.driver_id) : undefined
  return d?.has_photo ? api.driverPhotoUrl(d.id, photoVersion(d.id)) : null
}

/** An overtake that had to wait is only shown while the car still holds the place it won. */
function isTrue(b: Banner): boolean {
  const { gained } = b
  if (!gained) return true
  return useStore.getState().race.cars.some((c) => c.address === gained.address && c.position === gained.position)
}

/**
 * Turns the live store (domain events and race-state transitions) into queued broadcast banners
 * and tracks which one is on screen. Existing events are marked as seen on mount, so opening
 * the TV window never replays history.
 */
export function useBanners(): BannerView | null {
  const t = useT()
  const f = useFormat()
  const [queue, setQueue] = useState<QueueState>(emptyQueue)
  // `clock` is the time of the last timer wake-up; it drives the exiting flag.
  const [clock, setClock] = useState(0)
  const drivers = useStore((s) => s.drivers)
  const texts = { t, lap: f.lap, gap: f.gap, photoFor: (car: CarState) => photoOf(car, drivers) }
  const ctx = useRef(texts)
  useEffect(() => {
    ctx.current = texts
  })

  useEffect(() => {
    const push = (b: Banner | null) => {
      if (b) setQueue((q) => enqueue(q, b, performance.now(), isTrue))
    }
    const context = (): BannerContext => ({ ...ctx.current, cars: useStore.getState().race.cars })
    const seen = new WeakSet<object>(useStore.getState().events)
    let prev = useStore.getState().race
    if (prev.phase === 'finished') push(chequeredBanner(prev, context()))

    return useStore.subscribe((s) => {
      for (const e of s.events) {
        if (seen.has(e)) continue
        seen.add(e)
        // The start lights show a false start in full; only the penalty is left to tell.
        if (e.type !== 'false_start' || e.action === 'penalty') push(bannerForEvent(e, context()))
        if (e.type === 'session_finished') {
          const sid = e.session_id
          api.event().then((ev) => {
            const result = ev.results.find((r) => r.session_id === sid)
            const now = useStore.getState().race
            // The next start may already be under way when the answer arrives.
            if (!result || now.phase !== 'finished') return
            const c = context()
            const banner = sessionResultBanner(result, now.session?.name ?? '', now, c)
            const at = performance.now()
            // The session card replaces the plain chequered podium of the same race.
            setQueue((q) => dismiss(q, `chequered:${now.race_id}`, at))
            setQueue((q) => enqueue(q, banner, at))
            setClock(at)
          }, () => undefined)
        }
      }
      const race = s.race
      if (race === prev) return
      const c = context()
      push(resumeBanner(prev, race, c.t))
      const at = performance.now()
      if (prev.phase === 'running' && race.phase === 'paused') {
        setQueue((q) => dropKind(q, 'overtake', at))
        setClock(at)
      }
      // Without a connection a whole race can go by between two states.
      const otherRace = race.phase === 'finished' && race.race_id !== null && race.race_id !== prev.race_id
      if (prev.phase === 'finished' && (race.phase !== 'finished' || otherRace)) {
        // A new race (or a reset): the results leave, nothing of the old race follows them.
        setQueue((q) => (q.active ? dismiss({ ...q, queue: [] }, q.active.banner.id, at) : q))
        setClock(at)
      }
      if (race.phase === 'finished' && (prev.phase !== 'finished' || otherRace)) push(chequeredBanner(race, c))
      prev = race
    })
  }, [])

  useEffect(() => {
    const now = performance.now()
    const wait = nextWake(queue, now)
    if (wait === null) return
    const id = setTimeout(() => {
      const at = performance.now()
      setQueue((q) => advance(q, at, isTrue))
      setClock(at)
    }, wait)
    return () => clearTimeout(id)
  }, [queue, clock])

  if (!queue.active) return null
  const { banner } = queue.active
  // The results stay up, and language and photos may load after the race: write them now.
  const cars = useStore.getState().race.cars
  return { banner: banner.rewrite?.({ ...texts, cars }) ?? banner, exiting: clock + 2 >= queue.active.exitAt }
}
