import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SessionBar as Bar } from './SessionBar'
import { SessionResultModal } from './SessionResultModal'
import { api } from '../../lib/api'
import { useEventUi } from '../../lib/eventStore'
import { newProgram, newSession } from '../../lib/program'
import { useStore } from '../../lib/store'
import { useEventSync } from '../../lib/useEventSync'
import type { EventProgram, EventState, RaceEvent } from '../../lib/types'
import { car, raceState } from '../../test/fixtures'

/** The bar with what App mounts around it. */
function SessionBar() {
  useEventSync()
  return (
    <>
      <Bar />
      <SessionResultModal />
    </>
  )
}

const program = (): EventProgram => {
  const q = { ...newSession('qualifying', []), duration_s: 300 }
  const r = { ...newSession('race', [q]), target_laps: 8, grid_from: q.id }
  return { ...newProgram('Open day', []), sessions: [q, r] }
}
const ev = (over: Partial<EventState> = {}): EventState => ({
  program_id: null,
  current_index: 0,
  assignments: {},
  results: [],
  armed_driver_id: null,
  armed_until: null,
  ...over,
})
const push = (e: Record<string, unknown>) =>
  act(() => useStore.getState().applyMessage({ type: 'event', data: { at: 'x', race_time_ms: 0, ...e } as RaceEvent }))

describe('SessionBar', () => {
  beforeEach(() => {
    useStore.setState({ language: 'en', ws: 'offline', race: raceState(), events: [], toasts: [] })
    useEventUi.setState({ event: ev(), programs: [], finished: null })
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('renders nothing without programs or an active event', () => {
    render(<SessionBar />)
    expect(screen.queryByTestId('session-bar')).toBeNull()
  })

  it('starts an event from the picked program', async () => {
    const p = program()
    useEventUi.setState({ programs: [p] })
    const start = vi.spyOn(api, 'startEvent').mockResolvedValue(ev({ program_id: p.id }))
    render(<SessionBar />)
    fireEvent.click(screen.getByTestId('start-event'))
    await waitFor(() => expect(start).toHaveBeenCalledWith(p.id))
    expect(await screen.findByTestId('session-label')).toHaveTextContent('Session 1/2 · Qualifying · 5:00')
  })

  it('shows the running session, the grid from the earlier one, and moves on', async () => {
    const p = program()
    const q = p.sessions[0]
    useEventUi.setState({
      programs: [p],
      event: ev({
        program_id: p.id,
        current_index: 1,
        results: [
          {
            session_id: q.id,
            kind: 'qualifying',
            race_id: 1,
            finished_at: 'x',
            classification: [
              { position: 1, address: 1, driver_id: null, name: 'Bea', laps: 3, best_lap_ms: 7000, total_time_ms: null, penalty_ms: 0 },
              { position: 2, address: 0, driver_id: null, name: 'Ale', laps: 3, best_lap_ms: 7100, total_time_ms: null, penalty_ms: 0 },
            ],
          },
        ],
      }),
    })
    const next = vi.spyOn(api, 'nextSession').mockResolvedValue(ev({ program_id: p.id, current_index: 1 }))
    render(<SessionBar />)
    expect(screen.getByTestId('session-label')).toHaveTextContent('Session 2/2 · Race · 8 laps')
    expect(screen.getByTestId('session-grid')).toHaveTextContent('1. Bea · 2. Ale')
    // last session: no next
    expect(screen.getByTestId('next-session')).toBeDisabled()
    expect(next).not.toHaveBeenCalled()
  })

  it('opens the classification modal on session_finished, then Next session advances', async () => {
    const p = program()
    const result = {
      session_id: p.sessions[0].id,
      kind: 'qualifying' as const,
      race_id: 1,
      finished_at: 'x',
      classification: [
        { position: 1, address: 0, driver_id: null, name: 'Ale', laps: 3, best_lap_ms: 7100, total_time_ms: null, penalty_ms: 0 },
        { position: 2, address: 1, driver_id: null, name: 'Bea', laps: 2, best_lap_ms: null, total_time_ms: null, penalty_ms: 5000 },
      ],
    }
    useEventUi.setState({ programs: [p], event: ev({ program_id: p.id }) })
    vi.spyOn(api, 'event').mockResolvedValue(ev({ program_id: p.id, results: [result] }))
    const next = vi.spyOn(api, 'nextSession').mockResolvedValue(ev({ program_id: p.id, current_index: 1 }))
    render(<SessionBar />)
    push({ type: 'session_finished', session_id: p.sessions[0].id, kind: 'qualifying', order: [0, 1] })
    expect(await screen.findByTestId('session-result')).toBeInTheDocument()
    expect(screen.getByTestId('classification')).toHaveTextContent('+5s')
    fireEvent.click(screen.getByTestId('result-next'))
    await waitFor(() => expect(next).toHaveBeenCalledWith(p.sessions[0].id))
    await waitFor(() => expect(screen.queryByTestId('session-result')).toBeNull())
    expect(useEventUi.getState().event?.current_index).toBe(1)
  })

  const practice = () => {
    const p = program()
    p.sessions[0] = { ...p.sessions[0], kind: 'practice' }
    const result = {
      session_id: p.sessions[0].id,
      kind: 'practice' as const,
      race_id: 1,
      finished_at: 'x',
      classification: [
        { position: 1, address: 0, driver_id: null, name: 'Ale', laps: 3, best_lap_ms: 7100, total_time_ms: null, penalty_ms: 0 },
      ],
    }
    const at = (i: number, phase: 'idle' | 'starting' | 'finished') =>
      act(() => useStore.setState({ race: raceState({ phase, session: { session_id: p.sessions[i].id, kind: p.sessions[i].kind } as never }) }))
    useEventUi.setState({ programs: [p], event: ev({ program_id: p.id, results: [result] }) })
    vi.spyOn(api, 'event').mockResolvedValue(ev({ program_id: p.id, results: [result] }))
    at(0, 'finished')
    return { p, at, end: () => push({ type: 'session_finished', session_id: p.sessions[0].id, kind: 'practice', order: [0] }) }
  }

  it('says that practice is ordered by the best lap', async () => {
    const { end } = practice()
    render(<SessionBar />)
    end()
    expect(await screen.findByTestId('session-result')).toHaveTextContent('Ordered by best valid lap.')
  })

  it('closes the result when another device moves on or starts again', async () => {
    const { at, end } = practice()
    render(<SessionBar />)
    end()
    await screen.findByTestId('session-result')
    at(0, 'finished')
    expect(screen.getByTestId('session-result')).toBeInTheDocument()
    at(1, 'idle')
    expect(screen.queryByTestId('session-result')).toBeNull()
    at(0, 'finished')
    end()
    await screen.findByTestId('session-result')
    at(0, 'starting')
    expect(screen.queryByTestId('session-result')).toBeNull()
  })

  it('does not open the result of a session that was already left', async () => {
    const { at, end } = practice()
    render(<SessionBar />)
    end()
    at(1, 'idle')
    await act(async () => undefined)
    expect(screen.queryByTestId('session-result')).toBeNull()
  })

  it('loads the roster when somebody unknown takes a seat', async () => {
    const anna = { id: 'anna', name: 'Anna' } as never
    const drivers = vi.spyOn(api, 'drivers').mockResolvedValue({ drivers: [anna] })
    render(<SessionBar />)
    act(() => useStore.getState().applyMessage({ type: 'assignments_changed', data: { assignments: { '0': 'anna' } } }))
    await waitFor(() => expect(useStore.getState().drivers).toEqual([anna]))
    act(() => useStore.getState().applyMessage({ type: 'assignments_changed', data: { assignments: { '4': 'anna' } } }))
    expect(drivers).toHaveBeenCalledTimes(1)
  })

  it('toasts a false start with the driver name and the action', () => {
    useStore.setState({ race: raceState({ cars: [car({ address: 0, driver_name: 'Anna' })] }) })
    render(<SessionBar />)
    push({ type: 'false_start', address: 0, action: 'penalty', penalty_ms: 5000 })
    expect(useStore.getState().toasts.at(-1)?.message).toBe('False start by Anna: +5 s penalty')
    push({ type: 'false_start', address: 0, action: 'warn', penalty_ms: 0, at: 'y' })
    expect(useStore.getState().toasts.at(-1)?.message).toBe('False start by Anna!')
    expect(useStore.getState().toasts.every((x) => x.kind === 'info')).toBe(true) // off the TV
  })
})
