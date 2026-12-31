import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { emptyRace, useStore } from '../lib/store'
import type { RaceDetail, RaceSummary } from '../lib/types'
import { car, settingsResponse } from '../test/fixtures'
import { History, HistoryDetail } from './History'

vi.mock('../components/LazyLapChart', () => ({ LazyLapChart: () => null }))

const race = (id: number, over: Partial<RaceSummary> = {}): RaceSummary => ({
  id,
  started_at: '2026-01-01T10:00:00Z',
  finished_at: '2026-01-01T10:05:00Z',
  mode: 'laps',
  layout: 'Oval',
  track_mode: 'ble',
  outcome: 'finished',
  winner_name: 'Oma',
  laps: 20,
  best_lap_ms: 8000,
  ...over,
})

it('offers the race plot for a race, but not where the best lap decided', async () => {
  const laps = [8000, 16_000].map((ms, i) => ({ address: 0, lap_number: i + 1, lap_ms: 7800, race_time_ms: ms, valid: true }))
  const detail = { ...race(1), config: emptyRace.config, laps, results: [car({ address: 0, laps: 2, position: 1 })] } as RaceDetail
  const get = vi.spyOn(api, 'race').mockResolvedValue(detail)
  const { unmount } = render(<HistoryDetail id={1} />)
  fireEvent.click(await screen.findByTestId('hist-chart-race'))
  expect(await screen.findByTestId('race-plot-chart', {}, { timeout: 4000 })).toBeInTheDocument() // lazy chunk
  unmount()
  get.mockResolvedValue({ ...detail, by_best_lap: true })
  render(<HistoryDetail id={1} />)
  expect(await screen.findByTestId('hist-chart-times')).toBeInTheDocument()
  expect(screen.queryByTestId('hist-chart-race')).toBeNull()
})

beforeEach(() => {
  useStore.setState({ language: 'en', settings: settingsResponse(), race: emptyRace })
  vi.spyOn(api, 'bestLaps').mockResolvedValue({ layout: 'Oval', laps: [] })
  vi.spyOn(api, 'getRecords').mockResolvedValue({ records: [] })
})
afterEach(() => vi.restoreAllMocks())

describe('race list', () => {
  it('marks stopped and simulator races, and filters them', async () => {
    vi.spyOn(api, 'races').mockResolvedValue({
      races: [race(3, { outcome: 'stopped', winner_name: null }), race(2, { track_mode: 'simulator' }), race(1)],
    })
    render(<History />)
    const rows = await screen.findAllByTestId('history-row')
    expect(rows).toHaveLength(3)
    expect(within(rows[0]).getByTestId('badge-stopped')).toBeInTheDocument()
    expect(within(rows[1]).getByTestId('badge-simulator')).toBeInTheDocument()
    expect(rows[2]).toHaveTextContent('Race by laps · Oval')
    fireEvent.click(screen.getByTestId('filter-track'))
    expect(screen.getAllByTestId('history-row')).toHaveLength(2)
    fireEvent.click(screen.getByTestId('filter-simulator'))
    expect(screen.getAllByTestId('history-row')).toHaveLength(1)
  })

  it('deletes a race after asking, but never the one in progress', async () => {
    useStore.setState({ race: { ...emptyRace, race_id: 2, phase: 'running' } })
    vi.spyOn(api, 'races').mockResolvedValue({ races: [race(2, { finished_at: null, outcome: null }), race(1)] })
    const del = vi.spyOn(api, 'deleteRace').mockResolvedValue({ races: [race(2)] })
    render(<History />)
    const rows = await screen.findAllByTestId('history-row')
    expect(rows[0]).toHaveTextContent('Running')
    expect(within(rows[0]).queryByTestId('race-delete')).toBeNull()
    fireEvent.click(within(rows[1]).getByTestId('race-delete'))
    expect(del).not.toHaveBeenCalled()
    fireEvent.click(within(rows[1]).getByTestId('race-confirm-delete'))
    await waitFor(() => expect(screen.getAllByTestId('history-row')).toHaveLength(1))
    expect(del).toHaveBeenCalledWith(1)
  })
})

it('names no winner for a stopped race', async () => {
  vi.spyOn(api, 'races').mockResolvedValue({ races: [race(1, { outcome: 'stopped', winner_name: 'Papa' })] })
  render(<History />)
  expect(await screen.findByTestId('history-row')).not.toHaveTextContent('Papa')
})

describe('race detail', () => {
  const detail = (over: Partial<RaceDetail> = {}): RaceDetail => ({
    ...race(7),
    config: { ...emptyRace.config, mode: 'laps', target_laps: 10 },
    laps: [],
    results: [],
    ...over,
  })

  it('explains the result: time, gap and penalty, without empty columns or idle cars', async () => {
    vi.spyOn(api, 'race').mockResolvedValue(
      detail({
        results: [
          car({ address: 2, driver_name: 'Oma', position: 1, laps: 10, total_time_ms: 80_000, best_lap_ms: 7900 }),
          car({ address: 0, driver_name: 'Tom', position: 2, laps: 10, total_time_ms: 78_000, penalty_ms: 5000, gap_to_leader_ms: 3000, best_lap_ms: 7600 }),
          car({ address: 1, driver_name: 'Mia', position: 3, laps: 9, total_time_ms: 80_500, gap_to_leader_laps: 1, best_lap_ms: 8500 }),
          car({ address: 4 }),
        ],
      }),
    )
    render(<HistoryDetail id={7} />)
    const rows = await screen.findAllByTestId('result-row')
    expect(rows).toHaveLength(3)
    expect(screen.getByTestId('race-facts')).toHaveTextContent('Race by laps · 10 laps · Oval')
    expect(within(screen.getByTestId('podium')).getAllByRole('listitem')[0]).toHaveTextContent('Oma')
    expect(rows.map((r) => within(r).getByTestId('result-gap').textContent)).toEqual(['1:20.000', '+3.000', '+1 lap'])
    expect(within(rows[1]).getByTestId('result-penalty')).toHaveTextContent('+5 s')
    expect(screen.queryByText('Pit stops')).toBeNull()
    expect(screen.queryByTestId('result-incidents')).toBeNull()
  })

  it('names no winner and shows no podium when the best lap decided', async () => {
    vi.spyOn(api, 'race').mockResolvedValue(
      detail({ by_best_lap: true, results: [car({ address: 0, driver_name: 'Papa', position: 1, laps: 4, best_lap_ms: 7000 })] }),
    )
    render(<HistoryDetail id={7} />)
    expect(await screen.findByTestId('results-table')).toHaveTextContent('Papa')
    expect(screen.queryByTestId('podium')).toBeNull()
  })

  it('shows plain standings without a podium for a stopped race', async () => {
    vi.spyOn(api, 'race').mockResolvedValue(
      detail({ outcome: 'stopped', results: [car({ address: 0, driver_name: 'Papa', position: 1, laps: 4, total_time_ms: 30_000 })] }),
    )
    render(<HistoryDetail id={7} />)
    expect(await screen.findByTestId('results-table')).toHaveTextContent('Papa')
    expect(screen.queryByTestId('podium')).toBeNull()
    expect(screen.getByTestId('stopped-hint')).toHaveTextContent('No winner')
  })

  it('says so when a race has no result', async () => {
    vi.spyOn(api, 'race').mockResolvedValue(detail({ outcome: 'stopped' }))
    render(<HistoryDetail id={7} />)
    expect(await screen.findByText('No result was saved for this race.')).toBeInTheDocument()
    expect(screen.queryByTestId('results-table')).toBeNull()
  })
})
