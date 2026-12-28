import { describe, expect, it } from 'vitest'
import { car, raceState } from '../test/fixtures'
import { GRID_MS, liveCars } from './liveCars'

const ids = (cars: { address: number }[]) => cars.map((c) => c.address)

describe('liveCars', () => {
  const idle = [car({ address: 0 }), car({ address: 1, driver_id: 'a', driver_name: 'Anna' }), car({ address: 2 })]

  it('shows only the cars with a driver before a race, all when nobody is assigned', () => {
    expect(ids(liveCars(raceState({ cars: idle })).shown)).toEqual([1])
    expect(ids(liveCars(raceState({ cars: [car({ address: 1 }), car({ address: 0 })] })).shown)).toEqual([0, 1])
  })

  it('folds cars without a position during and after a race', () => {
    const cars = [car({ address: 0 }), car({ address: 1, position: 2 }), car({ address: 2, position: 1 })]
    for (const phase of ['running', 'paused', 'finished'] as const) {
      const r = liveCars(raceState({ phase, race_time_ms: GRID_MS, cars }))
      expect(ids(r.shown)).toEqual([2, 1])
      expect(ids(r.absent)).toEqual([0])
    }
  })

  it('keeps the grid in the first seconds, while the cars cross the line one by one', () => {
    const cars = [car({ address: 0, position: 1 }), car({ address: 1 })]
    expect(ids(liveCars(raceState({ phase: 'running', race_time_ms: 500, cars })).shown)).toEqual([0, 1])
    expect(ids(liveCars(raceState({ phase: 'finished', race_time_ms: 500, cars })).absent)).toEqual([1])
  })
})
