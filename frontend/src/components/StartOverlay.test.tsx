import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { useStore } from '../lib/store'
import { car, raceState, settingsResponse } from '../test/fixtures'
import { StartOverlay } from './StartLights'

beforeEach(() => {
  vi.restoreAllMocks()
  useStore.setState({ language: 'en', settings: settingsResponse(), race: raceState(), raceOverride: {} })
})

describe('StartOverlay', () => {
  it('is only there for the start and can cancel it', async () => {
    const { rerender } = render(<StartOverlay className="" />)
    expect(screen.queryByTestId('start-overlay')).toBeNull()
    useStore.setState({ race: raceState({ phase: 'starting', start_light: 3 }) })
    rerender(<StartOverlay className="" />)
    expect(screen.getByTestId('start-lights')).toHaveAttribute('data-light', '3')
    expect(screen.queryByTestId('start-again')).toBeNull()
    const stop = vi.spyOn(api, 'stopRace').mockResolvedValue(raceState())
    fireEvent.click(screen.getByTestId('start-cancel'))
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1))
  })

  it('says who jumped the start and starts again', async () => {
    useStore.setState({
      race: raceState({
        phase: 'starting',
        start_light: 8,
        start_aborted: true,
        jumped_address: 1,
        cars: [car({ address: 0, driver_name: 'Ale' }), car({ address: 1, driver_name: 'Bea' })],
      }),
    })
    const start = vi.spyOn(api, 'startRace').mockResolvedValue(raceState())
    render(<StartOverlay className="" />)
    expect(screen.getByTestId('jumped-by')).toHaveTextContent('Bea jumped the start')
    fireEvent.click(screen.getByTestId('start-again'))
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  })
})
