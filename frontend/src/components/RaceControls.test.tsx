import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../lib/store'
import { raceState, settingsResponse } from '../test/fixtures'
import { RaceControls } from './RaceControls'

const mocks = vi.hoisted(() => ({ startRace: vi.fn(), putSettings: vi.fn(), resetRace: vi.fn() }))

vi.mock('../lib/api', async (orig) => {
  const real = await orig<typeof import('../lib/api')>()
  return { ...real, api: { ...real.api, ...mocks } }
})

beforeEach(() => {
  mocks.startRace.mockReset()
  mocks.startRace.mockResolvedValue(raceState())
  mocks.resetRace.mockReset().mockResolvedValue(raceState())
  mocks.putSettings.mockReset().mockImplementation(async (s) => ({ ...settingsResponse(), ...s }))
  useStore.setState({ raceOverride: {}, freeOverride: null })
})

describe('RaceControls', () => {
  it('starts with the edited config when no event is running', async () => {
    useStore.setState({ settings: settingsResponse(), race: raceState({ phase: 'idle' }) })
    render(<RaceControls />)
    expect(screen.getByRole('radio', { name: 'Laps' })).toBeEnabled()
    expect(screen.queryByTestId('session-spec')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Start' }))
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
    await userEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(mocks.startRace).toHaveBeenCalledTimes(1))
    expect(mocks.startRace.mock.calls[0]).toEqual([])
  })

  it('keeps mode, start and stop available during a free run', async () => {
    useStore.setState({
      settings: settingsResponse(),
      race: raceState({ phase: 'running', free_run: true }),
    })
    render(<RaceControls />)
    expect(screen.getByRole('radio', { name: 'Laps' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(mocks.startRace).toHaveBeenCalledTimes(1))
  })

  it('saves the picked mode, so START on the control unit uses it', async () => {
    useStore.setState({ settings: settingsResponse({ free_timing: true }), race: raceState({ phase: 'idle' }) })
    render(<RaceControls />)
    expect(screen.getByRole('radio', { name: 'Free' })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled()
    await userEvent.click(screen.getByRole('radio', { name: 'Laps' }))
    expect(screen.getByRole('radio', { name: 'Laps' })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled()
    await waitFor(() => expect(mocks.putSettings).toHaveBeenCalledTimes(1))
    expect(mocks.putSettings.mock.calls[0][0]).toMatchObject({ free_timing: false, race: { mode: 'laps' } })
  })

  it('goes straight to free training from a finished race', async () => {
    useStore.setState({ settings: settingsResponse(), race: raceState({ phase: 'finished' }) })
    render(<RaceControls />)
    await userEvent.click(screen.getByRole('radio', { name: 'Free' }))
    await waitFor(() => expect(mocks.resetRace).toHaveBeenCalledTimes(1))
    expect(mocks.putSettings.mock.calls[0][0]).toMatchObject({ free_timing: true })
  })

  it('locks the mode from the countdown on, not while the control unit is only armed', () => {
    useStore.setState({ settings: settingsResponse(), race: raceState({ phase: 'starting', start_light: 1 }) })
    const { unmount } = render(<RaceControls />)
    expect(screen.getByRole('radio', { name: 'Laps' })).toBeEnabled()
    unmount()
    useStore.setState({ race: raceState({ phase: 'starting', start_light: 3 }) })
    render(<RaceControls />)
    expect(screen.getByRole('radio', { name: 'Laps' })).toBeDisabled()
  })
})
