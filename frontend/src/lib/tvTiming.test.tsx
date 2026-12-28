import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { clockTone, fuelTone, GAP_CYCLE_MS, isFinalLap, lapTone, nextGapMode, participants, towerCell, useGapMode } from './tvTiming'
import { translate } from '../i18n'
import { formatGap } from './format'
import { car, raceState } from '../test/fixtures'

const t = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate('en', k, p)
const gap = (ms: number) => formatGap(ms, 'en')

describe('gap / interval cycling', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('toggles every cycle and can be pinned', () => {
    expect(nextGapMode('gap')).toBe('interval')
    const { result, rerender } = renderHook(({ paused }) => useGapMode(GAP_CYCLE_MS, paused), {
      initialProps: { paused: false },
    })
    expect(result.current).toBe('gap')
    act(() => void vi.advanceTimersByTime(GAP_CYCLE_MS))
    expect(result.current).toBe('interval')
    act(() => void vi.advanceTimersByTime(GAP_CYCLE_MS))
    expect(result.current).toBe('gap')
    rerender({ paused: true })
    act(() => void vi.advanceTimersByTime(GAP_CYCLE_MS * 3))
    expect(result.current).toBe('gap')
  })
})

describe('towerCell', () => {
  const leader = car({ address: 0, position: 1 })
  const second = car({ address: 1, position: 2, gap_to_leader_ms: 2500, gap_to_ahead_ms: 2500 })
  const third = car({ address: 2, position: 3, gap_to_leader_ms: 4000, gap_to_ahead_ms: 1500 })
  const lapped = car({ address: 3, position: 4, gap_to_leader_laps: 1, gap_to_leader_ms: null, gap_to_ahead_ms: null })

  it('shows the leader label and gaps to the leader', () => {
    expect(towerCell(leader, 'gap', t, gap)).toEqual({ text: 'LEADER', kind: 'leader' })
    expect(towerCell(third, 'gap', t, gap)).toEqual({ text: '+4.000', kind: 'time' })
  })
  it('shows the interval to the car ahead in interval mode', () => {
    expect(towerCell(third, 'interval', t, gap)).toEqual({ text: '+1.500', kind: 'time' })
    expect(towerCell(second, 'interval', t, gap).text).toBe('+2.500')
  })
  it('shows laps for lapped cars', () => {
    expect(towerCell(lapped, 'gap', t, gap)).toEqual({ text: '+1 lap', kind: 'lapped' })
    expect(towerCell(lapped, 'interval', t, gap).kind).toBe('lapped')
  })
  it('falls back to a dash without data', () => {
    expect(towerCell(car({ address: 5, position: 5 }), 'gap', t, gap)).toEqual({ text: '–', kind: 'none' })
  })
})

describe('race state helpers', () => {
  const laps = { ...raceState().config, mode: 'laps' as const, target_laps: 3 }

  it('lists all cars at the start, then only those that crossed the line', () => {
    const [a, b, idle] = [car({ address: 0, position: 1 }), car({ address: 1, position: 2 }), car({ address: 2 })]
    const cars = [a, b, idle]
    expect(participants(raceState({ phase: 'starting', cars }))).toHaveLength(3)
    expect(participants(raceState({ phase: 'running', race_time_ms: 1000, cars }))).toHaveLength(3)
    expect(participants(raceState({ phase: 'running', race_time_ms: 20_000, cars }))).toEqual([a, b])
    expect(participants(raceState({ phase: 'finished', cars }))).toEqual([a, b])
    expect(participants(raceState({ phase: 'finished', cars: [idle] }))).toEqual([])
  })

  it('knows the last lap by the car that has driven the most, also during a pause', () => {
    const race = raceState({ phase: 'running', config: laps, cars: [car({ address: 0, laps: 2 })] })
    expect(isFinalLap(race)).toBe(true)
    expect(isFinalLap({ ...race, phase: 'paused' })).toBe(true)
    expect(isFinalLap({ ...race, finishing: true })).toBe(false)
    expect(isFinalLap({ ...race, cars: [car({ address: 0, laps: 1 })] })).toBe(false)
  })

  it('colours the clock, the fuel and the lap times', () => {
    const timed = (remaining_ms: number) =>
      raceState({ phase: 'running', remaining_ms, config: { ...laps, mode: 'timed' } })
    expect([61_000, 60_000, 10_000].map((ms) => clockTone(timed(ms)))).toEqual(['normal', 'warn', 'critical'])
    expect([7, 6, 3].map((f) => fuelTone(f, 3))).toEqual(['ok', 'low', 'critical'])
    const race = raceState({ best_lap: { address: 0, lap_ms: 5000, lap_number: 1 } })
    expect(lapTone(5000, car({ address: 0, best_lap_ms: 5000 }), race)).toBe('purple')
    expect(lapTone(5100, car({ address: 1, best_lap_ms: 5100 }), race)).toBe('green')
    expect(lapTone(5200, car({ address: 1, best_lap_ms: 5100 }), race)).toBe('plain')
    expect(lapTone(null, car({ address: 1 }), race)).toBe('plain')
  })
})
