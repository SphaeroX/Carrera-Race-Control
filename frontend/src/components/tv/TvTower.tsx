import { useLayoutEffect, useRef } from 'react'
import { useFormat, useT } from '../../i18n/useT'
import { CarLogo } from '../CarLogo'
import { sortCars } from '../Leaderboard'
import { fuelTone, lapTone, participants, towerCell, type GapMode } from '../../lib/tvTiming'
import type { CarState, RaceState } from '../../lib/types'

/** Re-keyed on every change so the new value rolls in (number-flip effect). */
export function Roll({ text }: { text: string }) {
  return (
    <span key={text} className="tv-roll">
      {text}
    </span>
  )
}

/**
 * FLIP: rows that change place slide from their old position; those that gained a place flash.
 * Works on row numbers, so resizing the tower (a bar appears above it) moves nothing.
 */
function useFlip(order: string, reduced: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  const prev = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    const next = new Map<string, number>()
    const rows = [...root.querySelectorAll<HTMLElement>('[data-addr]')]
    const step = rows.length > 1 ? rows[1].offsetTop - rows[0].offsetTop : 0
    rows.forEach((el, i) => {
      const key = el.dataset.addr as string
      next.set(key, i)
      const old = prev.current.get(key)
      if (old === undefined || old === i) return
      if (!reduced && typeof el.animate === 'function') {
        el.animate(
          [
            { transform: `translate3d(0, ${(old - i) * step}px, 0)`, filter: 'blur(0.2em)' },
            { transform: 'translate3d(0, 0, 0)', filter: 'blur(0)' },
          ],
          { duration: 600, easing: 'cubic-bezier(.2,.8,.2,1)' },
        )
      }
      if (i < old) {
        el.dataset.hl = 'true'
        window.setTimeout(() => {
          el.dataset.hl = 'false'
        }, 1000)
      }
    })
    prev.current = next
  }, [order, reduced])
  return ref
}

function SectorPips({ car, race }: { car: CarState; race: RaceState }) {
  if (race.num_sectors <= 1) return null
  return (
    <span className="tv-pips" aria-hidden>
      {Array.from({ length: race.num_sectors }, (_, i) => {
        const value = car.current_sectors[i] ?? car.last_sectors[i] ?? null
        let tone = 'none'
        if (value !== null) {
          if (value === (race.best_sectors[i] ?? null)) tone = 'purple'
          else if (value === (car.best_sectors[i] ?? null)) tone = 'green'
          else tone = 'plain'
        }
        return <i key={`${i}-${value}`} data-s={tone} />
      })}
    </span>
  )
}

/** What a driver has to act on, next to the name. */
function Tags({ car: c, race }: { car: CarState; race: RaceState }) {
  const t = useT()
  const live = race.phase === 'running' || race.phase === 'paused'
  const isFastest = race.best_lap?.address === c.address && c.best_lap_ms === race.best_lap.lap_ms
  const isRecord =
    race.track_record !== null && c.address === race.track_record.address && c.best_lap_ms === race.track_record.lap_ms
  const stops = race.config.pits.min_stops
  const mustPit = live && !c.finished && !c.in_pit && c.fuel_strategy?.must_pit === true
  const penalty = c.penalty_ms ?? 0 // missing in old stored races
  return (
    <span className="tv-mid">
      {c.incident && <span className="tv-tag" data-tag="off" data-testid="tv-off">{t('tv.tower.off')}</span>}
      {c.in_pit && <span className="tv-tag" data-tag="pit" data-testid="tv-pit">{t('tv.tower.pit')}</span>}
      {c.finished && <span className="tv-tag" data-tag="fin" data-testid="tv-fin">{t('tv.finish_line')}</span>}
      {mustPit && (
        <span className="tv-tag" data-tag="must-pit" data-testid="tv-must-pit">
          {t('tv.tower.must_pit', { lap: c.fuel_strategy?.pit_by_lap ?? c.laps })}
        </span>
      )}
      {live && !c.finished && !c.in_pit && !mustPit && race.config.mode !== 'practice' && c.pit_stops < stops && (
        <span className="tv-tag" data-tag="stops" data-testid="tv-stops">
          {t('tv.tower.stops', { done: c.pit_stops, total: stops })}
        </span>
      )}
      {penalty > 0 && (
        <span className="tv-tag" data-tag="penalty" data-testid="tv-penalty" title={t('tv.tower.penalty_title')}>
          {t('tv.tower.penalty', { seconds: Math.round(penalty / 1000) })}
        </span>
      )}
      {isFastest && !isRecord && (
        <span className="tv-tag" data-tag="fastest" data-testid="tv-fastest" title={t('tv.tower.fastest')}>★</span>
      )}
      {isRecord && (
        <span className="tv-tag" data-tag="record" data-testid="tv-record" title={t('tv.tower.record')}>{t('leaderboard.record')}</span>
      )}
      <SectorPips car={c} race={race} />
    </span>
  )
}

const MAX_FUEL = 15

/** Longer names are set smaller (tv.css), so that they fit beside the tags. */
const LONG_NAME = 12

function Fuel({ car, threshold }: { car: CarState; threshold: number }) {
  if (car.fuel === null) return <span role="cell" className="tv-fuel">–</span>
  const fill = Math.min(1, car.fuel / MAX_FUEL)
  return (
    <span role="cell" className="tv-fuel" data-testid="tv-fuel" data-tone={fuelTone(car.fuel, threshold)} aria-label={`${Math.round(fill * 100)} %`}>
      <i style={{ transform: `scaleX(${fill})` }} />
    </span>
  )
}

interface Props {
  race: RaceState
  codes: Map<number, string>
  mode: GapMode
  reduced: boolean
  /** One line per car over the full width (no track map beside it). */
  wide?: boolean
}

export function TvTower({ race, codes, mode, reduced, wide = false }: Props) {
  const t = useT()
  const f = useFormat()
  const rows = sortCars(participants(race))
  const ref = useFlip(rows.map((c) => c.address).join(','), reduced)
  const target = race.config.mode === 'laps' && race.phase !== 'idle' ? `/${race.config.target_laps}` : ''
  return (
    <div
      className="tv-tower"
      data-testid="tv-tower"
      data-wide={wide}
      data-fuel={race.fuel_mode}
      style={{ ['--n' as string]: Math.max(rows.length, 1) }}
    >
      {/* Re-keying on the race restarts the staggered entrance for a new race. */}
      <div ref={ref} key={race.race_id ?? 'none'} className="tv-rows" role="table" aria-label={t('leaderboard.title')}>
        <div className="tv-row tv-row-head" role="row">
          <span className="tv-stats">
            <span role="columnheader">{t('leaderboard.laps')}</span>
            <span role="columnheader">{t('leaderboard.last')}</span>
            <span role="columnheader">{t('leaderboard.best')}</span>
            {race.fuel_mode && <span role="columnheader">{t('leaderboard.fuel')}</span>}
          </span>
          <span role="columnheader" className="tv-gap" data-testid="tv-gap-mode">
            <Roll text={mode === 'gap' ? t('tv.tower.gap') : t('tv.tower.interval')} />
          </span>
        </div>
        {rows.map((c, i) => {
          const cell = towerCell(c, mode, t, f.gap)
          const name = c.driver_name || c.name
          return (
            <div
              key={c.address}
              role="row"
              data-addr={c.address}
              data-testid="tv-row"
              className="tv-row"
              style={{ ['--car' as string]: c.color, ['--i' as string]: i }}
            >
              <span role="cell" className="tv-pos">{c.position ?? '–'}</span>
              <span className="tv-bar" aria-hidden />
              <span className="tv-who">
                <CarLogo logoId={c.logo_id} size="2.2em" className="tv-logo" />
                <span role="cell" className="tv-name" data-testid="tv-name" data-long={name.length > LONG_NAME}>{name}</span>
                {/* Shown instead of the name on narrow portrait screens (tv.css). */}
                <span role="cell" className="tv-code" data-testid="tv-code">{codes.get(c.address) ?? ''}</span>
                <Tags car={c} race={race} />
              </span>
              <span className="tv-stats">
                <span role="cell" data-testid="tv-laps">{c.laps}<small>{target}</small></span>
                <span role="cell" data-testid="tv-last" data-tone={lapTone(c.last_lap_ms, c, race)}>{f.lap(c.last_lap_ms)}</span>
                <span role="cell" data-testid="tv-best" data-tone={lapTone(c.best_lap_ms, c, race) === 'purple' ? 'purple' : 'plain'}>
                  {f.lap(c.best_lap_ms)}
                </span>
                {race.fuel_mode && <Fuel car={c} threshold={race.config.low_fuel_threshold} />}
              </span>
              <span role="cell" className="tv-gap" data-kind={cell.kind} data-testid="tv-gap">
                <Roll text={cell.text} />
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
