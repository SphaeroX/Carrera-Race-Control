import type { CarState, RaceState } from './types'

/** By position, cars without one last (in controller order). */
export function sortCars(cars: CarState[]): CarState[] {
  return [...cars].sort((a, b) => {
    const pa = a.position ?? Number.MAX_SAFE_INTEGER
    const pb = b.position ?? Number.MAX_SAFE_INTEGER
    return pa - pb || a.address - b.address
  })
}

/** Right after the start nobody has crossed the line yet: keep the grid on screen until then. */
export const GRID_MS = 8000

export interface LiveCars {
  /** The cars to show, in order. */
  shown: CarState[]
  /** Cars that take no part in the race on screen, to be named in one quiet line. */
  absent: CarState[]
}

/**
 * Which cars the dashboard shows (leaderboard, map, chart and phone share this list).
 * Before a race: the cars with a driver, or all of them when nobody is assigned. During and
 * after a race: the cars with a position; the others are `absent`.
 */
export function liveCars(race: Pick<RaceState, 'phase' | 'cars' | 'race_time_ms'>): LiveCars {
  const cars = sortCars(race.cars)
  const assigned = cars.filter((c) => c.driver_id !== null || c.driver_name)
  const grid = assigned.length > 0 ? assigned : cars
  const raced = cars.filter((c) => c.position !== null || c.laps > 0 || c.incident)
  const live = race.phase === 'running' || race.phase === 'paused' || race.phase === 'finished'
  if (!live || raced.length === 0) return { shown: grid, absent: [] }
  if (race.phase !== 'finished' && race.race_time_ms < GRID_MS) {
    return { shown: cars.filter((c) => raced.includes(c) || grid.includes(c)), absent: [] }
  }
  return { shown: raced, absent: cars.filter((c) => !raced.includes(c)) }
}

/** Practice, free run and qualifying: the fastest lap leads and nobody wins (PROTOCOL "Ranking"). */
export function ranksByBestLap(race: Pick<RaceState, 'config' | 'session'>): boolean {
  return race.config.mode === 'practice' || (!!race.session && race.session.kind !== 'race')
}
