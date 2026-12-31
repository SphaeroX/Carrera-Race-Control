import type { CarState, Lap } from './types'

/**
 * Race plot (race trace): the time of each car minus a reference at every line crossing, so
 * minus is faster, as in timing. The bottom line leads, a falling line is faster than the
 * reference, a crossing of two lines is an overtake. Uses the race clock, so a pause is a step that all cars share.
 */
export interface Trace {
  address: number
  name: string
  color: string
  /** Race time at the start pass (index 0) and at the end of lap n (index n). */
  times: number[]
}

/** average = the leader's average lap so far, fixed = a lap time set by hand, leader = the first car at each lap. */
export type Reference = 'average' | 'fixed' | 'leader'
export const REFERENCES: Reference[] = ['average', 'fixed', 'leader']

const label = (c: CarState) => c.driver_name || c.name
const hasLap = (t: Trace) => t.times.length > 1

export function tracesFromCars(cars: CarState[]): Trace[] {
  return cars.map((c) => ({ address: c.address, name: label(c), color: c.color, times: c.line_ms })).filter(hasLap)
}

/**
 * Stored race. Laps over the time limit count too: the time was lost. Results saved before
 * `line_ms` existed, or rebuilt after a crash, get the start pass from the first lap.
 */
export function tracesFromLaps(laps: Lap[], cars: CarState[]): Trace[] {
  return cars.map((c) => {
    const own = laps.filter((l) => l.address === c.address).sort((a, b) => a.lap_number - b.lap_number)
    const stored = c.line_ms?.length === own.length + 1 ? c.line_ms : null
    const times = stored ?? (own.length > 0 ? [own[0].race_time_ms - own[0].lap_ms, ...own.map((l) => l.race_time_ms)] : [])
    return { address: c.address, name: label(c), color: c.color, times }
  }).filter(hasLap)
}

/** The first car over the line at the start: lap 0 of the reference. */
const startMs = (traces: Trace[]) => Math.min(...traces.map((t) => t.times[0]))

/** Average lap of the car in front (most laps, then first there), so its line ends at zero. */
export function averageLapMs(traces: Trace[]): number | null {
  if (traces.length === 0) return null
  const laps = Math.max(...traces.map((t) => t.times.length - 1))
  const end = Math.min(...traces.filter((t) => t.times.length - 1 === laps).map((t) => t.times[laps]))
  return (end - startMs(traces)) / laps
}

/** Chart rows from lap 0: `c<address>` = ms behind the reference, minus = ahead. `lapMs` is unused for `leader`. */
export function traceRows(traces: Trace[], reference: Reference, lapMs: number): Record<string, number>[] {
  if (traces.length === 0) return []
  const start = startMs(traces)
  return Array.from({ length: Math.max(...traces.map((t) => t.times.length)) }, (_, lap) => {
    const there = traces.filter((t) => lap < t.times.length)
    const target = reference === 'leader' ? Math.min(...there.map((t) => t.times[lap])) : start + lap * lapMs
    const row: Record<string, number> = { lap }
    for (const t of there) row[`c${t.address}`] = Math.round(t.times[lap] - target) + 0 // no -0
    return row
  })
}

/** Decimals for the axis, so that neighbouring ticks of a close race do not read the same. */
export function axisDigits(rows: Record<string, number>[]): number {
  const values = rows.flatMap((r) => Object.keys(r).filter((k) => k !== 'lap').map((k) => r[k]))
  const range = Math.max(0, ...values) - Math.min(0, ...values)
  return range < 200 ? 3 : range < 3000 ? 2 : 1
}
