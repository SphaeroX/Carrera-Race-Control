import { useEffect, useState } from 'react'
import { useT } from '../i18n/useT'
import { api, ApiError } from '../lib/api'
import { ADDRESSES, carSlots, crossingState, driverLabel, rememberDriver, seatChange } from '../lib/drivers'
import { guarded, notifyError } from '../lib/errors'
import { useStore } from '../lib/store'
import type { Driver } from '../lib/types'
import { DriverAvatar } from './DriverAvatar'
import { DriverPicker } from './DriverPicker'

type Picking = { kind: 'car'; address: number } | { kind: 'crossing' } | null

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(id)
  }, [active])
  return now
}

/** "Who's driving?": one big tile per controller, plus "assign by crossing". */
export function WhoDriving() {
  const t = useT()
  const settingsCars = useStore((s) => s.settings?.cars)
  const raceCars = useStore((s) => s.race.cars)
  const drivers = useStore((s) => s.drivers)
  const assignments = useStore((s) => s.assignments)
  const armedDriverId = useStore((s) => s.armedDriverId)
  const armedUntil = useStore((s) => s.armedUntil)
  const lastAssignment = useStore((s) => s.lastAssignment)
  const [picking, setPicking] = useState<Picking>(null)
  const [baseline, setBaseline] = useState(lastAssignment)
  const [timedOut, setTimedOut] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const live = useStore((s) => ['starting', 'running', 'paused'].includes(s.race.phase) && !s.race.free_run)

  const slots = carSlots(settingsCars ?? raceCars)
  const byId = new Map(drivers.map((d) => [d.id, d]))
  const armed = armedDriverId !== null
  const now = useNow(armed)
  const countdown = armed ? crossingState(armedUntil, now) : { status: 'idle' as const }

  // "Assigned" feedback: a crossing `driver_assigned` event newer than when we last armed.
  const done =
    lastAssignment && lastAssignment !== baseline && lastAssignment.method === 'crossing'
      ? t('who.crossing_done', { name: lastAssignment.driver_name, n: lastAssignment.address + 1 })
      : timedOut
        ? t('who.crossing_expired')
        : null

  // The server drops an expired arming on its own; mirror that locally when the time is up.
  useEffect(() => {
    if (!armedUntil || !armedDriverId) return
    const iso = /(Z|[+-]\d\d:?\d\d)$/.test(armedUntil) ? armedUntil : `${armedUntil}Z`
    const id = setTimeout(() => {
      useStore.getState().setArmed(null, null)
      setTimedOut(true)
    }, Math.max(0, Date.parse(iso) - Date.now()))
    return () => clearTimeout(id)
  }, [armedUntil, armedDriverId])

  const assign = async (address: number, driver: Driver | null) => {
    setPicking(null)
    const res = await guarded(() =>
      api.setAssignments(seatChange(useStore.getState().assignments, address, driver?.id ?? null)),
    )
    if (!res) return
    if (driver) rememberDriver(driver.id)
    useStore.getState().setAssignments(res.assignments)
  }

  // The second tap must come soon: the question goes away on its own.
  useEffect(() => {
    if (!confirmClear) return
    const id = setTimeout(() => setConfirmClear(false), 5000)
    return () => clearTimeout(id)
  }, [confirmClear])

  const clearAll = async () => {
    if (!confirmClear) {
      setConfirmClear(true)
      return
    }
    setConfirmClear(false)
    const body = Object.fromEntries(ADDRESSES.map((a) => [String(a), null]))
    const res = await guarded(() => api.setAssignments(body))
    if (res) useStore.getState().setAssignments(res.assignments)
  }

  const arm = async (driver: Driver | null) => {
    setPicking(null)
    if (!driver) return
    setTimedOut(false)
    setBaseline(useStore.getState().lastAssignment)
    rememberDriver(driver.id)
    let ok: { armed: boolean } | undefined
    try {
      ok = await api.armNextCrossing(driver.id)
    } catch (e) {
      // `busy` is ambiguous with the track's busy code, so it is handled here.
      if (e instanceof ApiError && e.code === 'busy') useStore.getState().pushToast(t('who.busy'))
      else notifyError(e)
    }
    if (!ok) return
    const ev = await guarded(() => api.event())
    if (ev) useStore.getState().setEventState(ev)
    else useStore.getState().setArmed(driver.id, null)
  }

  const cancel = async () => {
    await guarded(() => api.cancelNextCrossing())
    useStore.getState().setArmed(null, null)
  }

  const armedDriver = armedDriverId ? byId.get(armedDriverId) : undefined

  return (
    <section aria-label={t('who.title')} data-testid="who-driving" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-lg font-black uppercase tracking-widest">{t('who.title')}</h2>
        <button
          type="button"
          data-testid="by-crossing"
          disabled={armed}
          className="min-h-12 rounded-md border border-line bg-panel-2 px-4 text-base font-bold uppercase tracking-wide hover:border-amber disabled:opacity-40"
          onClick={() => setPicking({ kind: 'crossing' })}
        >
          {t('who.by_crossing')}
        </button>
        <button
          type="button"
          data-testid="clear-all"
          disabled={Object.keys(assignments).length === 0}
          className={`min-h-12 rounded-md border px-4 text-base font-bold uppercase tracking-wide disabled:opacity-40 ${
            confirmClear ? 'border-signal bg-signal text-white' : 'border-line bg-panel-2 hover:border-signal'
          }`}
          onClick={() => void clearAll()}
        >
          {confirmClear ? t('whod.clear_confirm') : t('who.clear_all')}
        </button>
      </div>
      <p className="text-sm text-dim">{t('who.keep')}</p>
      {live && (
        <p className="rounded-md border border-gold px-3 py-2 text-sm text-gold" data-testid="who-live">
          {t('whod.live')}
        </p>
      )}

      {armed && (
        <div
          role="status"
          data-testid="crossing-banner"
          className="flex flex-wrap items-center gap-3 rounded-lg border-2 border-amber bg-amber/10 px-4 py-3"
        >
          <span className="flex-1 text-lg font-black">
            {t('who.crossing_wait', {
              name: armedDriver ? driverLabel(armedDriver) : '…',
              seconds: countdown.status === 'armed' ? countdown.seconds : 0,
            })}
          </span>
          <button
            type="button"
            data-testid="crossing-cancel"
            className="min-h-12 rounded-md border border-line bg-panel-2 px-4 font-bold uppercase"
            onClick={() => void cancel()}
          >
            {t('who.crossing_cancel')}
          </button>
        </div>
      )}
      {!armed && done && (
        <p role="status" data-testid="crossing-done" className="rounded-lg border border-go bg-go/10 px-4 py-2 font-bold">
          {done}
        </p>
      )}

      <ul className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 min-[900px]:grid-cols-3">
        {slots.map((c) => {
          const driver = byId.get(assignments[String(c.address)] ?? '')
          return (
            <li key={c.address}>
              <button
                type="button"
                data-testid="car-tile"
                data-address={c.address}
                aria-label={t('who.tile', {
                  n: c.address + 1,
                  name: c.name,
                  driver: driver ? driver.name : t('who.no_driver'),
                })}
                className="flex min-h-20 w-full items-center min-[480px]:min-h-28 gap-3 rounded-lg border border-line bg-panel-2 p-3 text-left transition-colors hover:border-amber focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber"
                style={{ borderLeft: `8px solid ${c.color}` }}
                onClick={() => setPicking({ kind: 'car', address: c.address })}
              >
                {driver ? <DriverAvatar driver={driver} size={56} /> : null}
                <span className="flex min-w-0 flex-col">
                  <span className="text-xs font-bold uppercase tracking-widest text-dim">
                    {t('who.controller', { n: c.address + 1 })} · {c.name}
                  </span>
                  <span className={driver ? 'truncate text-2xl font-black' : 'text-lg font-bold leading-tight text-dim'}>
                    {driver ? driver.name : t('who.no_driver')}
                  </span>
                  {driver?.nickname && <span className="truncate text-sm text-dim">{driver.nickname}</span>}
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      {picking?.kind === 'car' && (
        <DriverPicker
          allowNone
          title={t('who.picker_title_car', {
            name: slots.find((c) => c.address === picking.address)?.name ?? '',
          })}
          onPick={(d) => void assign(picking.address, d)}
          onClose={() => setPicking(null)}
        />
      )}
      {picking?.kind === 'crossing' && (
        <DriverPicker title={t('who.picker_title_crossing')} onPick={(d) => void arm(d)} onClose={() => setPicking(null)} />
      )}
    </section>
  )
}
