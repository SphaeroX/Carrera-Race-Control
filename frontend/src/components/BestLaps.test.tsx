import '@testing-library/jest-dom/vitest'
import { afterEach, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { api } from '../lib/api'
import { useStore } from '../lib/store'
import { car, raceState, settingsResponse } from '../test/fixtures'
import { BestLapsPanel } from './BestLaps'

afterEach(() => vi.restoreAllMocks())

it('ranks the drivers by best lap and reloads when a car improves', async () => {
  const entry = (name: string, lap_ms: number, address: number) => ({
    name, lap_ms, address, driver_id: name.toLowerCase(), race_id: 1, raced_at: '2026-01-01T00:00:00Z',
  })
  const load = vi
    .spyOn(api, 'bestLaps')
    .mockResolvedValueOnce({ layout: 'Default', laps: [entry('Anna', 9871, 1), entry('Bruno', 10392, 4)] })
    .mockResolvedValue({ layout: 'Default', laps: [entry('Bruno', 9500, 4), entry('Anna', 9871, 1)] })
  useStore.setState({ language: 'en', settings: settingsResponse(), race: raceState({ cars: [car({ address: 4 })] }) })
  render(<BestLapsPanel />)
  const rows = () => screen.getAllByTestId('best-lap-row').map((r) => r.textContent)
  await waitFor(() => expect(rows()).toEqual(['1Anna9.871–', '2Bruno10.392+0.521']))
  expect(load).toHaveBeenCalledWith('Default')
  act(() => useStore.setState({ race: raceState({ cars: [car({ address: 4, best_lap_ms: 9500 })] }) }))
  await waitFor(() => expect(rows()[0]).toBe('1Bruno9.500–'))
  expect(load).toHaveBeenCalledTimes(2)
})
