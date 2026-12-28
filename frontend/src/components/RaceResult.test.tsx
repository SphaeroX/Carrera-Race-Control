import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { useStore } from '../lib/store'
import { useResultView } from '../lib/useRaceNotices'
import { car, raceState, settingsResponse } from '../test/fixtures'
import { RaceResult } from './RaceResult'

const cars = [
  car({ address: 0, name: 'Car 1', driver_name: 'Ale', position: 2, laps: 9, best_lap_ms: 7100, gap_to_leader_laps: 1 }),
  car({ address: 1, name: 'Car 2', driver_name: 'Bea', position: 1, laps: 10, best_lap_ms: 7000 }),
  car({ address: 2, name: 'Car 3', driver_name: 'Cid', position: 3, laps: 8, best_lap_ms: 6900, gap_to_leader_laps: 2 }),
  car({ address: 3, name: 'Car 4', driver_name: 'Dan', position: 4, laps: 7, best_lap_ms: 8000, gap_to_leader_laps: 3 }),
  car({ address: 4, name: 'Car 5' }), // never on the track
]
const finished = (over = {}) => {
  const r = raceState({
    phase: 'finished',
    race_id: 12,
    cars,
    best_lap: { address: 2, lap: 3, lap_ms: 6900 } as never,
    ...over,
  })
  r.config = { ...r.config, mode: 'laps' }
  return r
}

beforeEach(() => {
  vi.restoreAllMocks()
  useStore.setState({ language: 'en', settings: settingsResponse(), resultOpen: true, race: finished() })
})

describe('RaceResult', () => {
  it('puts the top 3 on the podium and lists everybody who was classified', () => {
    render(<RaceResult />)
    expect(screen.getByTestId('result-title')).toHaveTextContent('Bea wins!')
    expect(within(screen.getByTestId('podium')).getAllByRole('listitem')).toHaveLength(3)
    const rows = screen.getAllByTestId('result-row').map((r) => r.textContent)
    expect(rows).toHaveLength(4)
    expect(rows[0]).toContain('Bea')
    expect(rows[3]).toContain('Dan')
    expect(screen.getByTestId('result-fastest')).toHaveTextContent('Cid')
    expect(screen.getAllByTestId('result-details')[0]).toHaveAttribute('href', '#/history/12')
  })

  it('names no winner for a stopped race and for practice', () => {
    useStore.setState({ race: finished({ aborted: true }) })
    const { unmount } = render(<RaceResult />)
    expect(screen.getByTestId('result-title')).toHaveTextContent('Race stopped')
    expect(screen.queryByTestId('podium')).toBeNull()
    unmount()
    const race = finished()
    race.config = { ...race.config, mode: 'practice' }
    useStore.setState({ race })
    render(<RaceResult />)
    expect(screen.getByTestId('result-title')).toHaveTextContent('Practice: fastest laps')
    expect(screen.queryByTestId('podium')).toBeNull()
  })

  it('starts the same race again', async () => {
    const start = vi.spyOn(api, 'startRace').mockResolvedValue(raceState())
    render(<RaceResult />)
    fireEvent.click(screen.getByTestId('result-rematch'))
    await waitFor(() => expect(start).toHaveBeenCalledWith(expect.objectContaining({ mode: 'laps' })))
  })
})

describe('useResultView', () => {
  const open = () => useStore.getState().resultOpen
  beforeEach(() => useStore.setState({ resultOpen: false }))

  it('opens at the finish, stays closed once closed, and goes away with the next race', () => {
    useStore.setState({ race: raceState({ phase: 'running', cars }) })
    renderHook(() => useResultView())
    act(() => useStore.setState({ race: finished() }))
    expect(open()).toBe(true)
    act(() => useStore.getState().setResultOpen(false))
    act(() => useStore.setState({ race: finished() }))
    expect(open()).toBe(false)
    act(() => useStore.getState().setResultOpen(true))
    act(() => useStore.setState({ race: raceState({ phase: 'starting' }) }))
    expect(open()).toBe(false)
  })

  it('does not open for an old result after a reload, nor during an event', () => {
    useStore.setState({ race: raceState() })
    renderHook(() => useResultView())
    act(() => useStore.setState({ race: finished() }))
    expect(open()).toBe(false)
    act(() => useStore.setState({ race: raceState({ phase: 'running', cars }) }))
    act(() => useStore.setState({ race: finished({ session: { kind: 'race' } }) }))
    expect(open()).toBe(false)
  })
})
