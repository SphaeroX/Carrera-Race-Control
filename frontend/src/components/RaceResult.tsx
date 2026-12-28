import { useEffect, useRef, useState } from 'react'
import { useFormat, useT } from '../i18n/useT'
import { audioPlayer } from '../lib/audio'
import { guarded } from '../lib/errors'
import { useViewport } from '../lib/layout'
import { ranksByBestLap, sortCars } from '../lib/liveCars'
import { rematch, wasFreeRun } from '../lib/raceActions'
import { useStore } from '../lib/store'
import type { CarState } from '../lib/types'
import { DriverAvatar } from './DriverAvatar'
import { WhoButton } from './WhoButton'

const btn =
  'inline-flex min-h-11 items-center rounded-md border border-line bg-panel-2 px-4 font-bold uppercase tracking-wide hover:border-amber'

const nameOf = (c: CarState) => c.driver_name || c.name

/** Photo of the driver, else the initials, on the colour of the car. */
function Face({ car, size }: { car: CarState; size: number }) {
  const driver = useStore((s) => s.drivers.find((d) => d.id === car.driver_id))
  return (
    <span className="shrink-0 rounded-full p-1" style={{ background: car.color }}>
      <DriverAvatar driver={driver ?? { id: '', name: nameOf(car), has_photo: false }} size={size} />
    </span>
  )
}

const STEP = ['bg-gold', 'bg-[#c3ccd5]', 'bg-[#c98b55]']
const HEIGHT = { large: ['h-20', 'h-14', 'h-10'], small: ['h-12', 'h-9', 'h-7'] }
const ORDER = ['order-2', 'order-1', 'order-3']

function Podium({ cars, small }: { cars: CarState[]; small: boolean }) {
  return (
    <ol className="flex min-w-0 items-end justify-center gap-2" data-testid="podium">
      {cars.map((c, i) => (
        <li key={c.address} className={`flex min-w-0 max-w-44 flex-1 flex-col items-center gap-1.5 ${ORDER[i]}`}>
          <Face car={c} size={(small ? [56, 44, 44] : [96, 68, 68])[i]} />
          <span
            className={`line-clamp-3 w-full break-words text-center font-black leading-tight ${i === 0 ? (small ? 'text-xl' : 'text-2xl') : small ? 'text-base' : 'text-lg'}`}
          >
            {nameOf(c)}
          </span>
          <span
            className={`num flex w-full items-center justify-center rounded-t-md text-2xl font-black text-black ${STEP[i]} ${HEIGHT[small ? 'small' : 'large'][i]}`}
          >
            {i + 1}
          </span>
        </li>
      ))}
    </ol>
  )
}

/**
 * The result of the race on screen: podium, everybody who was classified, and what to do next.
 * It takes the place of the leaderboard, so race control stays reachable, until it is closed or
 * the next race starts. Practice ranks by best lap and has no winner; neither has a stopped race.
 */
export function RaceResult({ className = '' }: { className?: string }) {
  const t = useT()
  const f = useFormat()
  const race = useStore((s) => s.race)
  const settings = useStore((s) => s.settings)
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLElement>(null)
  const { width, height } = useViewport()
  const small = width < 600 || height < 950
  useEffect(() => {
    const el = ref.current
    // Phones and tablets scroll: bring the result into view when it appears.
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' })
    // Back to START once the result is gone.
    return () => void (document.documentElement.scrollTop = 0)
  }, [])

  const cars = sortCars(race.cars).filter((c) => c.position !== null)
  const practice = ranksByBestLap(race)
  const podium = !practice && !race.aborted
  const fastest = race.best_lap && cars.find((c) => c.address === race.best_lap?.address)
  const winner = podium ? cars[0] : undefined
  const title = practice
    ? t('rc.result.practice')
    : race.aborted
      ? t('rc.result.stopped')
      : winner
        ? t('rc.result.wins', { name: nameOf(winner) })
        : t('rc.result.title')
  const close = () => useStore.getState().setResultOpen(false)
  const again = async () => {
    setBusy(true)
    void audioPlayer.unlock()
    await guarded(rematch)
    setBusy(false)
  }

  const gapOf = (c: CarState, i: number) => {
    if (practice) return i === 0 || c.best_lap_ms === null || cars[0].best_lap_ms === null ? '–' : f.gap(c.best_lap_ms - cars[0].best_lap_ms)
    if (i === 0) return '–'
    if (c.gap_to_leader_laps > 0) return t('gap.laps', { count: c.gap_to_leader_laps })
    return c.gap_to_leader_ms !== null ? f.gap(c.gap_to_leader_ms) : '–'
  }
  const head = 'pb-1 pl-3 text-right text-sm font-normal text-dim'
  const pad = small && width >= 1200 ? 'py-0.5' : 'py-1.5'
  const cell = `num whitespace-nowrap ${pad} pl-3 text-right max-[599px]:pl-2 max-[599px]:text-sm`

  return (
    <section
      ref={ref}
      aria-label={t('rc.result.title')}
      data-testid="race-result"
      className={`flex min-h-0 min-w-0 flex-col gap-3 rounded-lg border-2 border-ink/60 bg-panel p-3 ${className}`}
    >
      <header className="flex items-start gap-3">
        <span aria-hidden className="chequered h-10 w-10 shrink-0 rounded" />
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-2xl font-black leading-tight min-[1200px]:text-3xl" data-testid="result-title">
            {title}
          </h2>
          {race.aborted && !practice && <p className="text-dim">{t('rc.result.stopped_hint')}</p>}
          {!practice && fastest && race.best_lap && (
            <p className="text-purple" data-testid="result-fastest">
              {t('rc.result.fastest_by', { name: nameOf(fastest), time: f.lap(race.best_lap.lap_ms) })}
            </p>
          )}
        </div>
        <Details raceId={race.race_id} className="max-[1199px]:hidden" />
        <button
          type="button"
          data-testid="result-close"
          aria-label={t('rc.result.close')}
          title={t('rc.result.close')}
          className="min-h-11 min-w-11 shrink-0 rounded-md text-2xl text-dim hover:text-ink"
          onClick={close}
        >
          ×
        </button>
      </header>

      <div
        className={`grid min-h-0 flex-1 gap-x-8 gap-y-3 min-[900px]:overflow-auto ${podium ? 'min-[900px]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]' : ''}`}
      >
        {podium && <Podium cars={cars.slice(0, 3)} small={small} />}
        <div className="min-w-0 self-center overflow-x-auto">
          <table className="w-full text-left text-base min-[600px]:text-lg min-[1200px]:text-xl" data-testid="result-table">
            <thead>
              <tr>
                <th className={`${head} !pl-0 !text-left`}>{t('leaderboard.pos')}</th>
                <th className={`${head} !text-left`}>{t('leaderboard.driver')}</th>
                <th className={head}>{t('leaderboard.laps')}</th>
                <th className={head}>{t('leaderboard.gap')}</th>
                <th className={head}>{t('leaderboard.best')}</th>
              </tr>
            </thead>
            <tbody>
              {cars.map((c, i) => {
                const best = race.best_lap?.address === c.address && race.best_lap.lap_ms === c.best_lap_ms
                return (
                  <tr key={c.address} className="border-t border-line" data-testid="result-row">
                    <td className={`num ${pad} font-black`}>{c.position}</td>
                    <td className={`w-full max-w-0 pl-3 max-[599px]:pl-1 ${pad}`}>
                      <span className="flex items-center gap-2">
                        <span aria-hidden className="h-4 w-4 shrink-0 rounded-full" style={{ background: c.color }} />
                        <span className="line-clamp-2 min-w-12 break-words font-bold leading-tight min-[600px]:line-clamp-1" title={nameOf(c)}>
                          {nameOf(c)}
                        </span>
                        {(c.penalty_ms ?? 0) > 0 && <PenaltyBadge ms={c.penalty_ms} />}
                      </span>
                    </td>
                    <td className={cell}>{c.laps}</td>
                    <td className={cell}>{gapOf(c, i)}</td>
                    <td className={`${cell} ${best ? 'font-bold text-purple' : ''}`} title={best ? t('rc.result.fastest') : undefined}>
                      {f.lap(c.best_lap_ms)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* on the wide dashboard race control, right above, has the same buttons */}
      <footer className="flex flex-wrap items-center justify-end gap-2 min-[1200px]:hidden">
        <Details raceId={race.race_id} />
        <WhoButton className={btn} testId="result-who" />
        <button
          type="button"
          data-testid="result-rematch"
          disabled={busy}
          className="min-h-11 rounded-md bg-go px-6 text-lg font-black uppercase tracking-wide text-black disabled:opacity-40"
          onClick={() => void again()}
        >
          {t(wasFreeRun({ race, settings }) ? 'rc.free.again' : 'rc.rematch')}
        </button>
      </footer>
    </section>
  )
}

/** The page of this race in the results (lap by lap). */
function Details({ raceId, className = '' }: { raceId: number | null; className?: string }) {
  const t = useT()
  if (raceId === null) return null
  return (
    <a href={`#/history/${raceId}`} data-testid="result-details" className={`${btn} ${className}`}>
      {t('rc.result.details')}
    </a>
  )
}

/** Time penalty: it explains why a car is ranked behind one that crossed the line later. */
export function PenaltyBadge({ ms }: { ms: number }) {
  const t = useT()
  const seconds = Math.round(ms / 100) / 10
  return (
    <span
      data-testid="penalty-badge"
      title={t('rc.penalty_title', { seconds })}
      className="num whitespace-nowrap rounded bg-signal px-1.5 text-[max(0.75rem,0.65em)] font-bold leading-relaxed text-white"
    >
      {t('rc.penalty', { seconds })}
    </span>
  )
}
