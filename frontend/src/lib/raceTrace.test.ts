import { afterEach, describe, expect, it } from 'vitest'
import { car } from '../test/fixtures'
import { loadChartPrefs, saveChartPrefs } from './chartPrefs'
import { formatDelta } from './format'
import { averageLapMs, axisDigits, traceRows, tracesFromCars, tracesFromLaps } from './raceTrace'
import type { Lap } from './types'

// Rosso leads until Blu passes on lap 3; Verde is a lap down.
const cars = [
  car({ address: 0, name: 'Rosso', line_ms: [500, 8500, 16_500, 26_500] }),
  car({ address: 1, name: 'Blu', driver_name: 'Oma', line_ms: [900, 9500, 17_500, 25_100] }),
  car({ address: 2, name: 'Verde', line_ms: [1000, 12_000, 24_000] }),
  car({ address: 3, name: 'Giallo', line_ms: [1100] }),
]

describe('race trace', () => {
  const traces = tracesFromCars(cars)

  it('takes the cars with a completed lap, by driver name', () => {
    expect(traces.map((t) => t.name)).toEqual(['Rosso', 'Oma', 'Verde'])
    expect(tracesFromCars([cars[3]])).toEqual([])
  })

  it('averages the laps of the car in front, whose line then ends at zero', () => {
    expect(averageLapMs(traces)).toBe((25_100 - 500) / 3)
    const rows = traceRows(traces, 'average', averageLapMs(traces)!)
    expect(rows[0]).toEqual({ lap: 0, c0: 0, c1: -400, c2: -500 })
    expect(rows[3]).toEqual({ lap: 3, c0: -1400, c1: 0 })
    expect(averageLapMs([])).toBeNull()
  })

  it('measures against a fixed lap time: faster laps rise', () => {
    const rows = traceRows(traces, 'fixed', 8500)
    expect(rows.map((r) => r.c0)).toEqual([0, 500, 1000, -500])
  })

  it('measures against the first car at each lap', () => {
    expect(traceRows(traces, 'leader', 0)).toEqual([
      { lap: 0, c0: 0, c1: -400, c2: -500 },
      { lap: 1, c0: 0, c1: -1000, c2: -3500 },
      { lap: 2, c0: 0, c1: -1000, c2: -7500 },
      { lap: 3, c0: -1400, c1: 0 },
    ])
    expect(traceRows([], 'leader', 0)).toEqual([])
  })

  it('builds the same trace from stored laps, invalid ones included', () => {
    const laps: Lap[] = cars.slice(0, 3).flatMap((c) =>
      c.line_ms.slice(1).map((ms, i) => ({ address: c.address, lap_number: i + 1, lap_ms: ms - c.line_ms[i], race_time_ms: ms, valid: i !== 1 })),
    )
    expect(tracesFromLaps(laps, cars.map((c) => ({ ...c, line_ms: undefined as never })))).toEqual(traces)
    // The CU restarted during lap 1: only the stored crossings know the start pass.
    const restarted = car({ address: 0, name: 'Rosso', line_ms: [400, 27_999] })
    const lap: Lap = { address: 0, lap_number: 1, lap_ms: 8000, race_time_ms: 27_999, valid: true }
    expect(tracesFromLaps([lap], [restarted])[0].times).toEqual([400, 27_999])
  })

  it('shows more decimals on the axis of a close race', () => {
    expect([150, 1000, 8000].map((ms) => axisDigits([{ lap: 99_999, c0: 0, c1: -ms }]))).toEqual([3, 2, 1])
  })
})

describe('formatDelta', () => {
  it('signs and localises seconds', () => {
    expect(formatDelta(1234)).toBe('+1.234')
    expect(formatDelta(-1500, 'de', 1)).toBe('−1,5')
    expect(formatDelta(0, 'en', 1)).toBe('0.0')
  })
})

describe('chart preferences', () => {
  afterEach(() => localStorage.clear())

  it('keeps the choice and ignores broken values', () => {
    saveChartPrefs({ view: 'race' })
    saveChartPrefs({ reference: 'fixed', fixedMs: 8200 })
    expect(loadChartPrefs()).toEqual({ view: 'race', reference: 'fixed', fixedMs: 8200 })
    const defaults = { view: 'times', reference: 'average', fixedMs: null }
    localStorage.setItem('carrera.charts', '{"view":"x","reference":1,"fixedMs":-5}')
    expect(loadChartPrefs()).toEqual(defaults)
    for (const broken of ['null', '{oops', '3']) {
      localStorage.setItem('carrera.charts', broken)
      expect(loadChartPrefs()).toEqual(defaults)
    }
  })
})
