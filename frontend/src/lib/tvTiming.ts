import { useEffect, useState } from 'react'
import type { TFunction } from '../i18n'
import { liveCars } from './liveCars'
import type { CarState, RaceState } from './types'

export type GapMode = 'gap' | 'interval'

/** Broadcasts alternate between "gap to leader" and "interval to the car ahead". */
export const GAP_CYCLE_MS = 10000

export function nextGapMode(m: GapMode): GapMode {
  return m === 'gap' ? 'interval' : 'gap'
}

/** Auto-cycling gap/interval mode. `paused` keeps the current mode (e.g. when the user pins it). */
export function useGapMode(intervalMs = GAP_CYCLE_MS, paused = false): GapMode {
  const [mode, setMode] = useState<GapMode>('gap')
  useEffect(() => {
    if (paused) return
    const id = setInterval(() => setMode(nextGapMode), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs, paused])
  return mode
}

export interface TowerCell {
  text: string
  /** `leader` renders the label style, `lapped` the "+N LAP" style, `time` a plain gap. */
  kind: 'leader' | 'lapped' | 'time' | 'none'
}

/** Gap or interval text for one timing-tower row. */
export function towerCell(
  car: CarState,
  mode: GapMode,
  t: TFunction,
  gap: (ms: number) => string,
): TowerCell {
  if (car.position === 1) return { text: t('tv.tower.leader'), kind: 'leader' }
  if (car.gap_to_leader_laps > 0 && (mode === 'gap' || car.gap_to_ahead_ms === null)) {
    return { text: t('gap.laps', { count: car.gap_to_leader_laps }), kind: 'lapped' }
  }
  const ms = mode === 'gap' ? car.gap_to_leader_ms : car.gap_to_ahead_ms
  if (ms === null) return { text: '–', kind: 'none' }
  return { text: gap(ms), kind: 'time' }
}

/** Colour of a lap time: best of the race (purple), the car's own best (green) or neither. */
export type LapTone = 'purple' | 'green' | 'plain'

export function lapTone(ms: number | null, car: CarState, race: RaceState): LapTone {
  if (ms === null || ms !== car.best_lap_ms) return 'plain'
  return race.best_lap?.address === car.address && race.best_lap.lap_ms === ms ? 'purple' : 'green'
}

export type FuelTone = 'ok' | 'low' | 'critical'

/** Fuel level 0..15: red at the configured threshold, amber up to twice that. */
export function fuelTone(fuel: number, threshold: number): FuelTone {
  if (fuel <= threshold) return 'critical'
  return fuel <= threshold * 2 ? 'low' : 'ok'
}

/** The cars to list: the same as on the dashboard, but the results name only cars that took part. */
export function participants(race: RaceState): CarState[] {
  return race.phase === 'finished' ? race.cars.filter((c) => c.position !== null) : liveCars(race).shown
}

const live = (race: RaceState) => race.phase === 'running' || race.phase === 'paused'

/** A laps race whose leader is on the last lap. */
export function isFinalLap(race: RaceState): boolean {
  if (!live(race) || race.finishing || race.config.mode !== 'laps' || race.config.target_laps < 2) return false
  return Math.max(0, ...race.cars.map((c) => c.laps)) === race.config.target_laps - 1
}

/** Remaining time (ms) at which the clock of a timed race turns amber and red, with a beep each. */
export const CLOCK_WARN_MS = 60_000
export const CLOCK_CRITICAL_MS = 10_000

export type ClockTone = 'normal' | 'warn' | 'critical'

export function clockTone(race: RaceState): ClockTone {
  if (!live(race) || race.config.mode !== 'timed' || race.remaining_ms === null) return 'normal'
  if (race.remaining_ms <= CLOCK_CRITICAL_MS) return 'critical'
  return race.remaining_ms <= CLOCK_WARN_MS ? 'warn' : 'normal'
}

/** The car that ended a laps race: the first over the full distance, wherever penalties put it since. */
export function flagTaker(race: RaceState): CarState | undefined {
  return race.cars
    .filter((c) => c.finished && c.laps >= race.config.target_laps)
    .sort((a, b) => (a.total_time_ms ?? 0) - (b.total_time_ms ?? 0))[0]
}

/** Practice and qualifying end with a list of best laps, not with somebody winning on the track. */
export function hasWinner(race: RaceState): boolean {
  return race.config.mode !== 'practice' && (race.session?.kind ?? 'race') === 'race'
}
