import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Header } from '../components/Header'
import { Dashboard } from './Dashboard'
import { api } from '../lib/api'
import { useStore } from '../lib/store'
import { car, raceState } from '../test/fixtures'

describe('Dashboard 16:9 layout', () => {
  beforeEach(() => {
    vi.spyOn(api, 'findLayout').mockResolvedValue(null)
    useStore.setState({ language: 'en', race: raceState(), connection: { ...useStore.getState().connection, status: 'connected' }, resultOpen: false })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    delete window.carreraDesktop
  })

  it('uses a full-viewport, non-scrolling grid from 1200 px wide', () => {
    render(<Dashboard />)
    const root = screen.getByTestId('dashboard')
    for (const cls of [
      'min-[1200px]:grid',
      'min-[1200px]:h-full',
      'min-[1200px]:overflow-hidden',
      'min-[1200px]:grid-rows-[auto_minmax(0,1.45fr)_minmax(0,1fr)]',
    ]) {
      expect(root.className).toContain(cls)
    }
    // stacked (no grid) below 1200 px: the base classes are a plain column
    expect(root.className).toContain('flex-col')
  })

  it('contains every panel: controls, leaderboard, map, chart, commentary, record, events', () => {
    vi.spyOn(api, 'findLayout').mockReturnValue(new Promise(() => undefined))
    render(<Dashboard />)
    for (const name of [
      'Race controls',
      'Leaderboard',
      'Live track map',
      'Lap times',
      'Commentary',
      'Track record',
      'Event log',
    ]) {
      expect(screen.getByRole('region', { name })).toBeInTheDocument()
    }
  })

  it('invites to draw a track instead of an empty map, and only before a race', async () => {
    render(<Dashboard />)
    expect(await screen.findByTestId('map-invite')).toHaveTextContent('Draw')
    expect(screen.queryByRole('region', { name: 'Live track map' })).toBeNull()
    act(() => useStore.setState({ race: raceState({ phase: 'running' }) }))
    expect(screen.queryByTestId('map-invite')).toBeNull()
  })

  it('shows the connection steps instead of an empty leaderboard, but never over a race', () => {
    useStore.setState({ connection: { ...useStore.getState().connection, status: 'disconnected' } })
    render(<Dashboard />)
    expect(screen.getByTestId('connect-card')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Leaderboard' })).toBeNull()
    act(() => useStore.setState({ race: raceState({ phase: 'running' }) }))
    expect(screen.queryByTestId('connect-card')).toBeNull()
    expect(screen.getByRole('region', { name: 'Leaderboard' })).toBeInTheDocument()
    expect(screen.getByTestId('link-lost')).toBeInTheDocument()
  })

  it('shows the result in place of the leaderboard until it is closed', () => {
    const cars = [car({ address: 0, name: 'Ale', position: 1, laps: 5 }), car({ address: 1, name: 'Bea', position: 2, laps: 4 })]
    useStore.setState({ race: raceState({ phase: 'finished', cars }), resultOpen: true })
    render(<Dashboard />)
    expect(screen.getByTestId('race-result')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Leaderboard' })).toBeNull()
    fireEvent.click(screen.getByTestId('result-close'))
    expect(screen.queryByTestId('race-result')).toBeNull()
    fireEvent.click(screen.getByTestId('show-result'))
    expect(screen.getByTestId('race-result')).toBeInTheDocument()
  })

  it('opens the TV view in a named browser window outside the desktop app', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    render(<Header route={{ name: 'dashboard' }} />)
    fireEvent.click(screen.getByTestId('open-tv'))
    expect(open).toHaveBeenCalledWith('#/tv', 'carrera-tv')
  })

  it('asks the desktop shell for the TV window when running inside it', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const openTvWindow = vi.fn().mockResolvedValue({ ok: true, displayId: 2 })
    window.carreraDesktop = { isDesktop: true, openTvWindow } as unknown as typeof window.carreraDesktop
    render(<Header route={{ name: 'dashboard' }} />)
    fireEvent.click(screen.getByTestId('open-tv'))
    await Promise.resolve()
    expect(openTvWindow).toHaveBeenCalledOnce()
    expect(open).not.toHaveBeenCalled()
  })

  it.each([
    ['ok:false', () => vi.fn().mockResolvedValue({ ok: false, error: 'no_such_display' })],
    ['rejection', () => vi.fn().mockRejectedValue(new Error('boom'))],
    ['throw', () => vi.fn(() => { throw new Error('boom') })],
  ])('falls back to a browser window when the desktop call fails (%s)', async (_n, make) => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    window.carreraDesktop = { isDesktop: true, openTvWindow: make() } as unknown as typeof window.carreraDesktop
    render(<Header route={{ name: 'dashboard' }} />)
    fireEvent.click(screen.getByTestId('open-tv'))
    await waitFor(() => expect(open).toHaveBeenCalledWith('#/tv', 'carrera-tv'))
  })
})
