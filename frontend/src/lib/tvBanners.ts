import type { TFunction } from '../i18n'
import { priorityOf, type Banner, type BannerKind } from './bannerQueue'
import { hasWinner, towerCell } from './tvTiming'
import type { CarState, RaceEvent, RaceState, SessionResult } from './types'

/** Visible time of each banner kind, ms. */
const DURATION: Record<BannerKind, number> = {
  fastest_lap: 5200,
  track_record: 6500,
  overtake: 3400,
  pit_in: 3000,
  pit_out: 3000,
  low_fuel: 3600,
  pit_missed: 5200,
  control: 4200,
  chequered: Infinity,
  false_start: 5200,
  incident_cleared: 3000,
  session_result: Infinity,
}

// Only the results may cover the timing: everything else happens while people drive.
const CENTER: BannerKind[] = ['chequered', 'session_result']

export interface BannerContext {
  cars: CarState[]
  t: TFunction
  /** Formats a lap time (ms) for the current language. */
  lap: (ms: number | null | undefined) => string
  /** Formats a time gap (ms). */
  gap: (ms: number) => string
  /** URL of the assigned driver's photo, when the car's driver has one. */
  photoFor?: (car: CarState) => string | null
}

function make(kind: BannerKind, id: string, title: string, extra: Partial<Banner> = {}): Banner {
  return {
    id,
    kind,
    priority: priorityOf(kind),
    durationMs: DURATION[kind],
    layout: CENTER.includes(kind) ? 'center' : 'lower',
    title,
    ...extra,
  }
}

const eventKey = (e: RaceEvent) => `${e.type}:${e.at}:${'address' in e ? e.address : ''}`

/** Broadcast banner for a domain event, or null when the event is not worth a graphic. */
export function bannerForEvent(e: RaceEvent, c: BannerContext): Banner | null {
  const car = (a: number | null) => c.cars.find((x) => x.address === a)
  const name = (a: number) => {
    const x = car(a)
    return x ? x.driver_name || x.name : `#${a + 1}`
  }
  const photo = (a: number | null) => {
    const x = car(a)
    return x ? (c.photoFor?.(x) ?? undefined) : undefined
  }
  const id = eventKey(e)
  switch (e.type) {
    case 'best_lap':
      if (!e.overall) return null
      return make('fastest_lap', id, c.t('tv.banner.fastest_lap'), {
        subtitle: `${name(e.address)}  ${c.lap(e.lap_ms)}`,
        color: car(e.address)?.color,
        photo: photo(e.address),
      })
    case 'track_record':
      return make('track_record', id, c.t('tv.banner.track_record'), {
        subtitle: `${name(e.address)}  ${c.lap(e.lap_ms)}`,
        color: car(e.address)?.color,
        photo: photo(e.address),
      })
    case 'position_change':
      // Only the car that gained the place gets the graphic.
      if (e.new_position >= e.old_position) return null
      return make('overtake', id, `${name(e.address)} ▲ P${e.new_position}`, {
        subtitle: e.passed_address !== null ? c.t('tv.banner.passes', { code: name(e.passed_address) }) : undefined,
        color: car(e.address)?.color,
        gained: { address: e.address, position: e.new_position },
      })
    case 'pit_entry':
      return make('pit_in', id, c.t('tv.banner.pit_in', { code: name(e.address) }), { color: car(e.address)?.color })
    case 'pit_exit':
      return make('pit_out', id, c.t('tv.banner.pit_out', { code: name(e.address) }), { color: car(e.address)?.color })
    case 'low_fuel':
      return make('low_fuel', id, c.t('tv.banner.low_fuel', { code: name(e.address) }), { color: car(e.address)?.color })
    case 'pit_missed':
      return make('pit_missed', id, c.t('tv.banner.pit_missed', { code: name(e.address) }), {
        subtitle: e.penalty_ms > 0 ? c.t('tv.banner.pit_missed_sub', { seconds: Math.round(e.penalty_ms / 1000) }) : undefined,
        color: car(e.address)?.color,
      })
    case 'false_start': {
      if (e.action === 'ignore') return null
      const who = e.address === null ? null : name(e.address)
      const sub =
        e.action === 'penalty'
          ? c.t('tv.banner.false_start_penalty', { seconds: Math.round(e.penalty_ms / 1000) })
          : e.action === 'restart'
            ? c.t('tv.banner.false_start_restart')
            : undefined
      return make('false_start', id, c.t('tv.banner.false_start'), {
        subtitle: [who, sub].filter(Boolean).join('  ') || undefined,
        color: car(e.address)?.color,
      })
    }
    case 'incident_cleared':
      if (e.by === 'race_end') return null
      return make('incident_cleared', id, c.t('tv.banner.incident_cleared'), {
        subtitle: name(e.address),
        color: car(e.address)?.color,
      })
    default:
      return null
  }
}

/** Green-flag banner when a pause ends (the pause itself has a bar that stays, see TvAlerts). */
export function resumeBanner(prev: RaceState, next: RaceState, t: TFunction): Banner | null {
  if (prev.race_id !== next.race_id || prev.phase !== 'paused' || next.phase !== 'running') return null
  return make('control', `control:resume:${next.race_id}:${next.race_time_ms}`, t('tv.banner.resumed'), {
    subtitle: t('tv.banner.resumed_sub'),
  })
}

const penaltyNote = (ms: number, t: TFunction) =>
  ms > 0 ? t('tv.results.penalty', { seconds: Math.round(ms / 1000) }) : undefined

/** Results card at the end: every car that took part. Stays until the race state moves on. */
export function chequeredBanner(race: RaceState, c: BannerContext): Banner {
  const ranked = race.cars.filter((x) => x.position !== null).sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
  const drove = ranked.some((x) => x.laps > 0)
  const contest = hasWinner(race)
  const winner = contest && !race.aborted && drove ? ranked[0] : undefined
  const list = race.session?.kind === 'qualifying' ? 'tv.results.quali_over' : 'tv.results.practice'
  const title = race.aborted ? 'tv.results.aborted' : contest ? 'tv.banner.chequered' : list
  const subtitle = !drove
    ? c.t('tv.results.empty')
    : winner
      ? c.t('tv.results.wins', { name: winner.driver_name || winner.name })
      : c.t(race.aborted ? 'tv.results.aborted_sub' : 'tv.results.practice_sub')
  return make('chequered', `chequered:${race.race_id}`, c.t(title), {
    subtitle,
    winner: winner !== undefined,
    rewrite: (now) => chequeredBanner(race, now),
    rows: ranked.map((x) => ({
      pos: x.position ?? 0,
      name: x.driver_name || x.name,
      photo: c.photoFor?.(x) ?? undefined,
      color: x.color,
      laps: x.laps,
      best: c.lap(x.best_lap_ms),
      gap: x.position === 1 ? '' : towerCell(x, 'gap', c.t, c.gap).text,
      note: penaltyNote(x.penalty_ms ?? 0, c.t),
      record: isRecord(race, x.address, x.best_lap_ms),
    })),
  })
}

/** The car set the layout's record in this very race. */
function isRecord(race: RaceState, address: number, best: number | null): boolean {
  const r = race.track_record
  return !!r && best !== null && r.race_id === race.race_id && r.address === address && r.lap_ms === best
}

/**
 * End-of-session classification card: the stored result, with the gaps of the race it came from.
 * Titled with the session's name, or its kind when it has none.
 */
export function sessionResultBanner(result: SessionResult, name: string, race: RaceState, c: BannerContext): Banner {
  const cars = result.race_id === race.race_id ? race.cars : []
  const drove = result.classification.some((r) => r.laps > 0)
  const first = result.classification[0]
  const winner = result.kind === 'race' && drove
  const sub = winner
    ? c.t('tv.results.wins', { name: first.name })
    : c.t(!drove ? 'tv.results.empty' : result.kind === 'qualifying' ? 'tv.results.qualifying' : 'tv.results.practice_sub')
  return make('session_result', `session:${result.session_id}:${result.finished_at}`, name.trim() || c.t(`ev.kind.${result.kind}`), {
    subtitle: sub,
    winner,
    rewrite: (now) => sessionResultBanner(result, name, race, now),
    rows: result.classification.map((r) => {
      const car = cars.find((x) => x.address === r.address)
      return {
        pos: r.position,
        name: r.name,
        photo: car ? (c.photoFor?.(car) ?? undefined) : undefined,
        color: car?.color ?? race.cars.find((x) => x.address === r.address)?.color ?? '#888888',
        laps: r.laps,
        best: c.lap(r.best_lap_ms),
        gap: car && r.position > 1 ? towerCell(car, 'gap', c.t, c.gap).text : '',
        note: penaltyNote(r.penalty_ms, c.t),
        record: isRecord(race, r.address, r.best_lap_ms),
      }
    }),
  })
}
