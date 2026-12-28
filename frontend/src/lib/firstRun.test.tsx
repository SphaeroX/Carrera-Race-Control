import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FirstRunGuide } from '../components/FirstRunGuide'
import { raceState, settingsResponse } from '../test/fixtures'
import { api } from './api'
import { adoptFirstRun, firstRunSettings, setGuide } from './firstRun'
import { resetWithConfirm } from './raceActions'
import { useStore } from './store'

beforeEach(() => {
  vi.restoreAllMocks()
  setGuide(false)
  useStore.setState({ language: 'en', settings: settingsResponse(), assignments: {}, race: raceState(), toasts: [] })
})
afterEach(() => setGuide(false))

describe('first run', () => {
  it('takes the language and renames only untouched cars', () => {
    const s = settingsResponse()
    s.cars = [0, 1].map((address) => ({ ...s.cars[0], address, name: address ? 'Ferrari' : 'Car 1' }))
    const out = firstRunSettings(s, 'de')
    expect(out.ui_language).toBe('de')
    expect(out.commentary.language).toBe('de')
    expect(out.cars.map((c) => c.name)).toEqual(['Auto 1', 'Ferrari'])
    expect(firstRunSettings(s, 'de', true).commentary.language).toBe(s.commentary.language)
  })

  it('does nothing once settings were saved', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(settingsResponse())
    const put = vi.spyOn(api, 'putSettings').mockResolvedValue(settingsResponse())
    adoptFirstRun(settingsResponse({ first_run: false }))
    await Promise.resolve()
    expect(put).not.toHaveBeenCalled()
    adoptFirstRun(settingsResponse({ first_run: true }))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
  })

  it('guides through three steps until dismissed or the first start', () => {
    setGuide(true)
    useStore.setState({ connection: { ...useStore.getState().connection, status: 'connected' } })
    render(<FirstRunGuide />)
    const done = () => screen.getAllByRole('listitem').map((x) => x.dataset.done)
    expect(done()).toEqual(['true', 'false', 'false'])
    act(() => useStore.setState({ assignments: { '0': 'a' } }))
    expect(done()).toEqual(['true', 'true', 'false'])
    act(() => useStore.setState({ race: raceState({ phase: 'starting' }) }))
    expect(screen.queryByTestId('first-run-guide')).toBeNull()
    act(() => setGuide(true))
    act(() => useStore.setState({ race: raceState() }))
    act(() => setGuide(true))
    fireEvent.click(screen.getByTestId('guide-dismiss'))
    expect(screen.queryByTestId('first-run-guide')).toBeNull()
  })
})

describe('reset shortcut', () => {
  it('asks twice during a race, once otherwise', async () => {
    const reset = vi.spyOn(api, 'resetRace').mockResolvedValue(raceState())
    useStore.setState({ race: raceState({ phase: 'running' }) })
    await resetWithConfirm(1000)
    expect(reset).not.toHaveBeenCalled()
    expect(useStore.getState().toasts).toHaveLength(1)
    await resetWithConfirm(2000)
    expect(reset).toHaveBeenCalledTimes(1)
    await resetWithConfirm(3000)
    expect(reset).toHaveBeenCalledTimes(1)
    useStore.setState({ race: raceState({ phase: 'finished' }) })
    await resetWithConfirm(4000)
    expect(reset).toHaveBeenCalledTimes(2)
  })
})
