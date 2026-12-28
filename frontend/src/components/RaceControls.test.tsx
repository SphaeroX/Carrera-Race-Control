import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../lib/store'
import { raceState, settingsResponse } from '../test/fixtures'
import { RaceControls } from './RaceControls'

const mocks = vi.hoisted(() => ({ startRace: vi.fn(), putSettings: vi.fn(), resetRace: vi.fn(), stopRace: vi.fn(), paceCar: vi.fn(), swapPaceCar: vi.fn(), getSettings: vi.fn() }))

vi.mock('../lib/api', async (orig) => {
  const real = await orig<typeof import('../lib/api')>()
  return { ...real, api: { ...real.api, ...mocks } }
})

beforeEach(() => {
  mocks.startRace.mockReset()
  mocks.startRace.mockResolvedValue(raceState())
  mocks.resetRace.mockReset().mockResolvedValue(raceState())
  mocks.putSettings.mockReset().mockImplementation(async (s) => ({ ...settingsResponse(), ...s }))
  mocks.stopRace.mockReset().mockResolvedValue(raceState())
  mocks.paceCar.mockReset().mockResolvedValue(raceState())
  mocks.swapPaceCar.mockReset().mockResolvedValue(raceState())
  mocks.getSettings.mockReset().mockImplementation(async () => useStore.getState().settings)
  useStore.setState({
    language: 'en',
    raceOverride: {},
    freeOverride: null,
    resultOpen: false,
    connection: { ...useStore.getState().connection, status: 'connected' },
  })
})

describe('RaceControls', () => {
  it('starts with the edited config when no event is running', async () => {
    useStore.setState({ settings: settingsResponse(), race: raceState({ phase: 'idle' }) })
    render(<RaceControls />)
    expect(screen.getByRole('radio', { name: 'Race by laps' })).toBeEnabled()
    expect(screen.queryByTestId('session-spec')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /^start$/i }))
    await waitFor(() => expect(mocks.startRace).toHaveBeenCalledTimes(1))
    expect(mocks.startRace.mock.calls[0][0]).toMatchObject({ mode: expect.any(String) })
  })

  it('shows the session spec read-only and starts without a body during an event', async () => {
    const race = raceState({ phase: 'idle' })
    race.config = { ...race.config, mode: 'laps', target_laps: 7 }
    race.session = {
      program_id: 'cup',
      program_name: 'Cup',
      session_id: 'final',
      kind: 'race',
      name: 'Final',
      index: 1,
      total: 2,
    }
    useStore.setState({ settings: settingsResponse(), race })
    render(<RaceControls />)
    const spec = screen.getByTestId('session-spec')
    expect(spec).toHaveTextContent('Final')
    expect(spec).toHaveTextContent('7')
    expect(screen.queryByRole('radiogroup')).toBeNull()
    expect(screen.queryByRole('spinbutton')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /^start$/i }))
    await waitFor(() => expect(mocks.startRace).toHaveBeenCalledTimes(1))
    expect(mocks.startRace.mock.calls[0]).toEqual([])
  })

  it('keeps the choice and start available during a free run, and ends it', async () => {
    useStore.setState({
      settings: settingsResponse(),
      race: raceState({ phase: 'running', free_run: true }),
    })
    render(<RaceControls />)
    expect(screen.getByRole('radio', { name: 'Race by laps' })).toBeEnabled()
    expect(screen.queryByTestId('stop')).toBeNull()
    expect(screen.getByTestId('end-free')).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: /^start$/i }))
    await waitFor(() => expect(mocks.startRace).toHaveBeenCalledTimes(1))
  })

  it('saves the picked mode, so START on the control unit uses it', async () => {
    useStore.setState({ settings: settingsResponse({ free_timing: true }), race: raceState({ phase: 'idle' }) })
    render(<RaceControls />)
    expect(screen.getByRole('radio', { name: 'Free practice' })).toBeChecked()
    expect(screen.queryByTestId('start')).toBeNull()
    await userEvent.click(screen.getByRole('radio', { name: 'Race by laps' }))
    expect(screen.getByRole('radio', { name: 'Race by laps' })).toBeChecked()
    expect(screen.getByRole('button', { name: /^start$/i })).toBeEnabled()
    await waitFor(() => expect(mocks.putSettings).toHaveBeenCalledTimes(1))
    expect(mocks.putSettings.mock.calls[0][0]).toMatchObject({ free_timing: false, race: { mode: 'laps' } })
  })

  it('sets laps and minutes with chips and steppers', async () => {
    const settings = settingsResponse()
    settings.race = { ...settings.race, mode: 'laps', target_laps: 10 }
    useStore.setState({ settings, race: raceState({ phase: 'idle' }) })
    render(<RaceControls />)
    await userEvent.click(screen.getByRole('button', { name: /^20/ }))
    await waitFor(() => expect(mocks.putSettings.mock.lastCall?.[0]).toMatchObject({ race: { target_laps: 20 } }))
    await userEvent.click(screen.getByRole('radio', { name: 'Race by time' }))
    await userEvent.click(screen.getByRole('button', { name: /^5/ }))
    await waitFor(() => expect(mocks.putSettings.mock.lastCall?.[0]).toMatchObject({ race: { mode: 'timed', duration_s: 300 } }))
    expect(screen.getByTestId('race-amount')).toHaveTextContent('5:00')
  })

  it('offers practice with a start only while it is the stored mode', () => {
    const settings = settingsResponse()
    settings.race = { ...settings.race, mode: 'practice' }
    useStore.setState({ settings, race: raceState({ phase: 'idle' }) })
    const { unmount } = render(<RaceControls />)
    expect(screen.getAllByRole('radio')).toHaveLength(4)
    unmount()
    useStore.setState({ settings: { ...settings, race: { ...settings.race, mode: 'laps' } } })
    render(<RaceControls />)
    expect(screen.getAllByRole('radio')).toHaveLength(3)
  })

  it('stops a race only on the second tap', async () => {
    useStore.setState({ settings: settingsResponse(), race: raceState({ phase: 'running' }) })
    render(<RaceControls />)
    await userEvent.click(screen.getByTestId('stop'))
    expect(mocks.stopRace).not.toHaveBeenCalled()
    await userEvent.click(screen.getByTestId('stop'))
    await waitFor(() => expect(mocks.stopRace).toHaveBeenCalledTimes(1))
  })

  it('names the pace car action after its state and can correct it', async () => {
    useStore.setState({ settings: settingsResponse(), race: raceState({ phase: 'running' }) })
    render(<RaceControls />)
    const out = screen.getByTestId('pace-car').textContent
    act(() => useStore.setState({ race: raceState({ phase: 'running', pace_car_out: true }) }))
    expect(screen.getByTestId('pace-car').textContent).not.toBe(out)
    await userEvent.click(screen.getByTestId('pace-swap'))
    await waitFor(() => expect(mocks.swapPaceCar).toHaveBeenCalledTimes(1))
    expect(mocks.paceCar).not.toHaveBeenCalled()
  })

  it('says why a race is paused and resumes only what the app can resume', () => {
    useStore.setState({ settings: settingsResponse(), race: raceState({ phase: 'paused', pause_reason: 'pace_car' }) })
    render(<RaceControls />)
    expect(screen.getByTestId('resume')).toBeEnabled()
    act(() => useStore.setState({ race: raceState({ phase: 'paused', pause_reason: 'cu_halt' }) }))
    expect(screen.queryByTestId('resume')).toBeNull()
    expect(screen.getByTestId('pause-reason')).toBeInTheDocument()
  })

  it('shows the last lap while cars finish', () => {
    useStore.setState({ settings: settingsResponse(), race: raceState({ phase: 'running', finishing: true, race_time_ms: 60_000, finishing_ends_ms: 71_500 }) })
    render(<RaceControls />)
    expect(screen.getByTestId('finish-lap')).toHaveTextContent(/finish your lap/i)
    expect(screen.getByTestId('finish-left')).toHaveTextContent('0:12')
  })

  it('offers the same race again and a new one after the finish', async () => {
    const race = raceState({ phase: 'finished' })
    race.config = { ...race.config, mode: 'laps', target_laps: 7 }
    useStore.setState({ settings: settingsResponse(), race })
    render(<RaceControls />)
    await userEvent.click(screen.getByTestId('rematch'))
    await waitFor(() => expect(mocks.startRace).toHaveBeenCalledWith(expect.objectContaining({ mode: 'laps', target_laps: 7 })))
    await userEvent.click(screen.getByTestId('new-race'))
    await waitFor(() => expect(mocks.resetRace).toHaveBeenCalledTimes(1))
  })

  it('needs a connected track to start', () => {
    useStore.setState({
      settings: settingsResponse(),
      race: raceState({ phase: 'idle' }),
      connection: { ...useStore.getState().connection, status: 'disconnected' },
    })
    render(<RaceControls />)
    expect(screen.getByTestId('start')).toBeDisabled()
  })

  it('locks the mode from the countdown on, not while the control unit is only armed', () => {
    useStore.setState({ settings: settingsResponse(), race: raceState({ phase: 'starting', start_light: 1 }) })
    const { unmount } = render(<RaceControls />)
    expect(screen.getByRole('radio', { name: 'Race by laps' })).toBeEnabled()
    unmount()
    useStore.setState({ race: raceState({ phase: 'starting', start_light: 3 }) })
    render(<RaceControls />)
    expect(screen.getByRole('radio', { name: 'Race by laps' })).toBeDisabled()
  })
})
