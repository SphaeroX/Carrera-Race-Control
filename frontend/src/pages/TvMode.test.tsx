import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { CONTROLS_HIDE_MS, TvMode } from './TvMode'
import { api, ApiError } from '../lib/api'
import { audioPlayer } from '../lib/audio'
import { useShortcuts } from '../lib/useShortcuts'
import { CAPTION_MS } from '../components/tv/TvOverlays'
import { EXIT_MS } from '../lib/bannerQueue'
import { GAP_CYCLE_MS } from '../lib/tvTiming'
import { emptyRace, useStore } from '../lib/store'
import type { CommentaryLine, RaceEvent, RaceState } from '../lib/types'
import { car, raceState, settingsResponse } from '../test/fixtures'

const at = '2026-01-01T00:00:00Z'
const cars = [
  car({ address: 0, name: 'Fulmine', color: '#e53935', position: 1, laps: 3, best_lap_ms: 6900, gap_to_leader_ms: null }),
  car({ address: 1, name: 'Verde', color: '#30d158', position: 2, laps: 3, best_lap_ms: 7000, gap_to_leader_ms: 2500, gap_to_ahead_ms: 2500, in_pit: true }),
  car({ address: 2, name: 'Blu', color: '#1e88e5', position: 3, laps: 3, best_lap_ms: 7300, gap_to_leader_ms: 4000, gap_to_ahead_ms: 1500 }),
]
const running = () =>
  raceState({
    phase: 'running',
    race_id: 1,
    cars,
    best_lap: { address: 0, lap_ms: 6900, lap_number: 2 },
    config: { ...emptyRace.config, mode: 'laps', target_laps: 5 },
  })

const ev = (e: Partial<RaceEvent> & { type: RaceEvent['type'] }, n = 0) =>
  ({ at: `${at}#${n}`, race_time_ms: 1000, ...e }) as RaceEvent
const push = (e: RaceEvent) => act(() => useStore.getState().applyMessage({ type: 'event', data: e }))
const line = (text: string): CommentaryLine => ({
  id: text,
  text,
  priority: 'normal',
  event_type: 'lap_completed',
  at,
  source: 'template',
  audio_url: null,
})

/** Advance fake time in small steps so chained effect-scheduled timers get to run between renders. */
function tick(ms: number) {
  for (let t = 0; t < ms; t += 50) act(() => void vi.advanceTimersByTime(50))
}

function mockMatchMedia(reduce: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation(() => ({
      matches: reduce,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
}

describe('TvMode', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(api, 'layout').mockRejectedValue(new ApiError(404, null, 'layout_not_found'))
    vi.spyOn(api, 'findLayout').mockResolvedValue(null)
    mockMatchMedia(false)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    useStore.setState({
      language: 'en',
      race: running(),
      events: [],
      commentary: [],
      muted: false,
      settings: settingsResponse(),
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const show = (over: Partial<RaceState>) => act(() => useStore.setState({ race: { ...running(), ...over } }))

  it('renders the timing tower with full names, unique driver codes and markers', () => {
    render(<TvMode />)
    const rows = screen.getAllByTestId('tv-row')
    expect(rows).toHaveLength(3)
    expect(screen.getAllByTestId('tv-code').map((e) => e.textContent)).toEqual(['FUL', 'VER', 'BLU'])
    expect(screen.getAllByTestId('tv-name').map((e) => e.textContent)).toEqual(['Fulmine', 'Verde', 'Blu'])
    expect(within(rows[0]).getByTestId('tv-laps')).toHaveTextContent('3/5')
    expect(within(rows[0]).getByTestId('tv-best')).toHaveAttribute('data-tone', 'purple')
    expect(within(rows[1]).getByTestId('tv-pit')).toBeInTheDocument()
    expect(within(rows[0]).getByTestId('tv-fastest')).toBeInTheDocument()
    expect(within(rows[0]).getByTestId('tv-gap')).toHaveTextContent('LEADER')
    expect(screen.getByTestId('tv-lap')).toHaveTextContent('LAP 4/5')
  })

  it('marks the track record holder gold instead of purple', () => {
    act(() =>
      useStore.setState({
        race: {
          ...running(),
          track_record: { layout: 'Default', lap_ms: 6900, address: 0, holder_name: 'Fulmine', race_id: 1, set_at: at },
        },
      }),
    )
    render(<TvMode />)
    const first = screen.getAllByTestId('tv-row')[0]
    expect(within(first).getByTestId('tv-record')).toBeInTheDocument()
    expect(within(first).queryByTestId('tv-fastest')).toBeNull()
  })

  it('cycles the gap column between gap to leader and interval every 10 s', () => {
    render(<TvMode />)
    const third = () => within(screen.getAllByTestId('tv-row')[2]).getByTestId('tv-gap')
    expect(third()).toHaveTextContent('+4.000')
    expect(screen.getByTestId('tv-gap-mode')).toHaveTextContent('GAP')
    tick(GAP_CYCLE_MS)
    expect(third()).toHaveTextContent('+1.500')
    expect(screen.getByTestId('tv-gap-mode')).toHaveTextContent('INT')
  })

  it('shows one banner at a time, queued by priority, and does not replay history', () => {
    push(ev({ type: 'best_lap', address: 1, lap_ms: 6500, previous_ms: null, overall: false }, 99)) // before mount
    render(<TvMode />)
    expect(screen.queryByTestId('tv-banner')).toBeNull()

    push(ev({ type: 'pit_entry', address: 1 }, 1))
    push(ev({ type: 'best_lap', address: 0, lap_ms: 6900, previous_ms: null, overall: true }, 2))
    expect(screen.getAllByTestId('tv-banner')).toHaveLength(1)
    expect(screen.getByTestId('tv-banner')).toHaveTextContent('Verde IN THE PITS')

    // the active banner finishes (visible time + exit), then the highest priority waiting one follows
    tick(3000 + EXIT_MS + 5)
    expect(screen.getAllByTestId('tv-banner')).toHaveLength(1)
    expect(screen.getByTestId('tv-banner')).toHaveAttribute('data-kind', 'fastest_lap')
    expect(screen.getByTestId('tv-banner')).toHaveTextContent('Fulmine')
  })

  it('shows an overtake that waited only while the car still holds the place', () => {
    render(<TvMode />)
    const overtake = (n: number) =>
      push(ev({ type: 'position_change', address: 2, old_position: 3, new_position: 2, passed_address: 1, approximate: false }, n))
    overtake(1)
    expect(screen.getByTestId('tv-banner')).toHaveTextContent('Blu ▲ P2passes Verde')
    tick(1000)
    overtake(2) // the state still has Blu on P3
    tick(2500 + EXIT_MS)
    expect(screen.queryByTestId('tv-banner')).toBeNull()
  })

  it('shows laps, last lap, fuel, pit and penalty tags', () => {
    const [a, b, c] = cars
    show({
      race_time_ms: 20_000,
      fuel_mode: true,
      config: { ...running().config, pits: { min_stops: 1, missed_penalty_s: 30 } },
      cars: [
        { ...a, last_lap_ms: 7100, fuel: 2, pit_stops: 1, fuel_strategy: { per_lap: 1, laps_left: 1, laps_to_go: 2, must_pit: true, pit_by_lap: 4 } },
        { ...b, in_pit: false, last_lap_ms: 7000, fuel: 14, penalty_ms: 5000 },
        { ...c, fuel: 14, pit_stops: 1 },
        car({ address: 5, name: 'Nobody' }),
      ],
    })
    render(<TvMode />)
    const rows = screen.getAllByTestId('tv-row')
    expect(rows).toHaveLength(3) // the car nobody drives is left out
    expect(within(rows[0]).getByTestId('tv-must-pit')).toHaveTextContent('REFUEL BY L4')
    expect(within(rows[0]).getByTestId('tv-fuel')).toHaveAttribute('data-tone', 'critical')
    expect(within(rows[0]).getByTestId('tv-last')).toHaveAttribute('data-tone', 'plain')
    expect(within(rows[1]).getByTestId('tv-last')).toHaveAttribute('data-tone', 'green')
    expect(within(rows[1]).getByTestId('tv-penalty')).toHaveTextContent('+5 s')
    expect(within(rows[1]).getByTestId('tv-stops')).toHaveTextContent('STOP 0/1')
    expect(within(rows[2]).queryByTestId('tv-stops')).toBeNull()
  })

  it('uses the whole width without a drawn map and never shows setup buttons', async () => {
    render(<TvMode />)
    await act(async () => undefined)
    expect(screen.getByTestId('tv-tower')).toHaveAttribute('data-wide', 'true')
    expect(screen.queryByTestId('tv-map')).toBeNull()
    expect(screen.queryByTestId('map-empty')).toBeNull()
  })

  it('puts the map beside the tower when there is one', async () => {
    const points = Array.from({ length: 8 }, (_, i) => [0.5 + 0.4 * Math.cos(i), 0.5 + 0.4 * Math.sin(i)] as [number, number])
    vi.mocked(api.findLayout).mockResolvedValue({ name: 'default', points, aspect: 1.5, sensors: [], pit_s: null, source: 'drawn', updated_at: at })
    render(<TvMode />)
    await act(async () => undefined)
    expect(screen.getByTestId('tv-tower')).toHaveAttribute('data-wide', 'false')
    expect(screen.getByTestId('tv-map')).toBeInTheDocument()
  })

  it('keeps a bar up for the whole pause and announces the restart', () => {
    render(<TvMode />)
    show({ phase: 'paused', pause_reason: 'pace_car' })
    tick(20000)
    expect(screen.getByTestId('tv-alert')).toHaveTextContent('PACE CAR')
    show({ phase: 'paused', pause_reason: 'link' })
    expect(screen.getByTestId('tv-alert')).toHaveTextContent('TRACK DISCONNECTED')
    show({ phase: 'running' })
    expect(screen.queryByTestId('tv-alert')).toBeNull()
    expect(screen.getByTestId('tv-banner')).toHaveAttribute('data-kind', 'control')
  })

  it('shows the last lap in the header and then the run to the flag', () => {
    render(<TvMode />)
    show({ cars: cars.map((c) => ({ ...c, laps: 4 })) })
    expect(screen.getByTestId('tv-lap')).toHaveTextContent('FINAL LAP')
    expect(screen.queryByTestId('tv-card')).toBeNull()
    show({ cars: cars.map((c, i) => ({ ...c, laps: i ? 4 : 5, finished: i === 0 })), finishing: true })
    expect(screen.getByTestId('tv-lap')).toHaveTextContent('FINISH')
    expect(screen.getByTestId('tv-alert')).toHaveTextContent('Fulmine HAS FINISHEDFinish your lap!')
  })

  it('colours the clock of a timed race and replaces it when the time is up', () => {
    const config = { ...running().config, mode: 'timed' as const }
    show({ config, remaining_ms: 59_000 })
    render(<TvMode />)
    expect(screen.getByTestId('tv-clock')).toHaveAttribute('data-tone', 'warn')
    show({ config, remaining_ms: 9_000 })
    expect(screen.getByTestId('tv-clock')).toHaveAttribute('data-tone', 'critical')
    show({ config, remaining_ms: 0, finishing: true })
    expect(screen.queryByTestId('tv-clock')).toBeNull()
    expect(screen.getByTestId('tv-lap')).toHaveTextContent('TIME UP')
    expect(screen.getByTestId('tv-alert')).toHaveTextContent('Finish your lap!')
  })

  it('names who jumped the start until the lights begin again', () => {
    render(<TvMode />)
    show({ phase: 'starting', start_light: 0, start_aborted: true, jumped_address: 1 })
    expect(screen.getByTestId('tv-lights')).toHaveAttribute('data-false', 'true')
    expect(screen.getByTestId('tv-lights-sub')).toHaveTextContent('Verde went too early')
    show({ phase: 'starting', start_light: 1 })
    expect(screen.queryByTestId('tv-lights-sub')).toBeNull()
  })

  it('says that a race was stopped instead of waving the flag', () => {
    render(<TvMode />)
    show({ phase: 'finished', aborted: true })
    expect(screen.getByTestId('tv-card')).toHaveTextContent('RACE STOPPED')
    expect(screen.queryByTestId('tv-confetti')).toBeNull()
    expect(screen.getByTestId('tv-phase')).toHaveTextContent('Stopped')
    show({ phase: 'starting', race_id: 2 })
    tick(EXIT_MS + 5)
    expect(screen.queryByTestId('tv-card')).toBeNull()
  })

  it('lets the results take the screen at once', () => {
    render(<TvMode />)
    push(ev({ type: 'best_lap', address: 0, lap_ms: 6900, previous_ms: null, overall: true }, 1))
    show({ phase: 'finished' })
    tick(EXIT_MS + 50)
    expect(screen.getByTestId('tv-card')).toHaveAttribute('data-kind', 'chequered')
  })

  it('announces a track record in the strip at the bottom, never over the timing', () => {
    render(<TvMode />)
    push(ev({ type: 'track_record', address: 0, lap_ms: 6800, layout: 'Default', previous_ms: 7000, previous_holder: null }, 1))
    expect(screen.getByTestId('tv-banner')).toHaveAttribute('data-kind', 'track_record')
    expect(screen.getByTestId('tv-banner')).toHaveTextContent('NEW TRACK RECORD')
    expect(screen.queryByTestId('tv-card')).toBeNull()
  })

  it('shows the results card with every car, best laps and gaps when the race finishes', () => {
    render(<TvMode />)
    act(() =>
      useStore.setState({
        race: {
          ...running(),
          phase: 'finished',
          cars: cars.map((c) => ({ ...c, finished: true })),
        },
      }),
    )
    const card = screen.getByTestId('tv-card')
    expect(card).toHaveAttribute('data-kind', 'chequered')
    expect(card).toHaveTextContent('CHEQUERED FLAG')
    const results = within(screen.getByTestId('tv-results'))
    expect(results.getByText('Fulmine')).toBeInTheDocument()
    expect(results.getByText('Blu')).toBeInTheDocument()
    expect(results.getByText('6.900')).toBeInTheDocument()
    expect(results.getAllByTestId('tv-result-gap').map((e) => e.textContent)).toEqual(['', '+2.500', '+4.000'])
    expect(screen.getByTestId('tv-wipe')).toBeInTheDocument()
    expect(screen.getByTestId('tv-confetti')).toBeInTheDocument()

    // it stays until the race state moves on, then leaves
    tick(120000)
    expect(screen.getByTestId('tv-card')).toBeInTheDocument()
    act(() => useStore.setState({ race: { ...raceState(), race_id: 1, phase: 'idle' } }))
    tick(EXIT_MS + 5)
    expect(screen.queryByTestId('tv-card')).toBeNull()
  })

  it('takes the reduced-motion path: flagged root, no wipe or particles', () => {
    mockMatchMedia(true)
    render(<TvMode />)
    expect(screen.getByTestId('tv-mode')).toHaveAttribute('data-motion', 'reduced')
    act(() => useStore.setState({ race: { ...running(), phase: 'finished' } }))
    expect(screen.getByTestId('tv-card')).toHaveAttribute('data-kind', 'chequered')
    expect(screen.queryByTestId('tv-wipe')).toBeNull()
    expect(screen.queryByTestId('tv-confetti')).toBeNull()
  })

  it('hides the controls after 3 s of calm and brings them back on mouse or key activity', () => {
    render(<TvMode />)
    const controls = screen.getByTestId('tv-controls')
    expect(controls).toHaveAttribute('data-active', 'true')
    tick(CONTROLS_HIDE_MS + 100)
    expect(controls).toHaveAttribute('data-active', 'false')
    expect(screen.getByTestId('tv-mode')).toHaveAttribute('data-active', 'false')
    // still in the DOM and focusable: no display/visibility hiding
    expect(within(controls).getByRole('link')).toBeInTheDocument()
    act(() => void fireEvent.mouseMove(window))
    expect(controls).toHaveAttribute('data-active', 'true')
    tick(CONTROLS_HIDE_MS + 100)
    expect(controls).toHaveAttribute('data-active', 'false')
    act(() => void fireEvent.keyDown(window, { key: 'Tab' }))
    expect(controls).toHaveAttribute('data-active', 'true')
  })

  it('keeps the controls while focus is inside them', () => {
    render(<TvMode />)
    const btn = screen.getByTestId('tv-effects')
    act(() => btn.focus())
    tick(CONTROLS_HIDE_MS * 2)
    expect(screen.getByTestId('tv-controls')).toHaveAttribute('data-active', 'true')
    act(() => btn.blur())
    tick(CONTROLS_HIDE_MS + 100)
    expect(screen.getByTestId('tv-controls')).toHaveAttribute('data-active', 'false')
  })

  it('uses full motion by default', () => {
    render(<TvMode />)
    expect(screen.getByTestId('tv-mode')).toHaveAttribute('data-motion', 'full')
  })

  it('shows the standby screen when idle and the start lights while starting', () => {
    act(() => useStore.setState({ race: raceState({ phase: 'idle' }) }))
    const { rerender } = render(<TvMode />)
    expect(screen.getByTestId('tv-standby')).toBeInTheDocument()
    act(() => useStore.setState({ race: { ...running(), phase: 'starting', start_light: 4 } }))
    rerender(<TvMode />)
    expect(screen.queryByTestId('tv-standby')).toBeNull()
    const lights = screen.getByTestId('tv-lights')
    expect(lights.querySelectorAll('[data-on="true"]')).toHaveLength(3)
    act(() => useStore.setState({ race: { ...running(), phase: 'starting', start_light: 8 } }))
    expect(screen.getByTestId('tv-lights')).toHaveAttribute('data-false', 'true')
  })

  it('holds a GO wipe after the lights go out', () => {
    act(() => useStore.setState({ race: { ...running(), phase: 'starting', start_light: 6 } }))
    render(<TvMode />)
    act(() => useStore.setState({ race: { ...running(), phase: 'running', start_light: 7 } }))
    expect(screen.getByTestId('tv-lights-label')).toHaveTextContent('GO')
    tick(1900)
    expect(screen.getByTestId('tv-lights')).toBeInTheDocument()
  })

  it('shows the latest commentary line as a caption, hidden when muted', () => {
    render(<TvMode />)
    expect(screen.queryByTestId('tv-commentary')).toBeNull()
    act(() => useStore.setState({ commentary: [line('Fulmine takes the lead')] }))
    tick(2000) // typewriter
    expect(screen.getByTestId('tv-commentary')).toHaveTextContent('Fulmine takes the lead')
    tick(CAPTION_MS) // it leaves on its own
    expect(screen.queryByTestId('tv-commentary')).toBeNull()
    act(() => useStore.setState({ commentary: [line('Verde pits')] }))
    expect(screen.getByTestId('tv-commentary')).toBeInTheDocument()
    show({ race_id: 2, phase: 'starting' }) // and never enters the next race
    expect(screen.queryByTestId('tv-commentary')).toBeNull()
    act(() => useStore.setState({ commentary: [line('Off they go')] }))
    expect(screen.getByTestId('tv-commentary')).toBeInTheDocument()
    act(() => useStore.setState({ muted: true }))
    expect(screen.queryByTestId('tv-commentary')).toBeNull()
  })
  it('asks for a key press while the browser blocks audio, and unlocks on it', async () => {
    const resume = vi.fn(async () => undefined)
    const suspended = vi.spyOn(audioPlayer, 'suspended', 'get').mockReturnValue(true)
    const unlock = vi.spyOn(audioPlayer, 'unlock').mockImplementation(resume)
    show({ phase: 'idle' })
    render(<TvMode />)
    expect(screen.getByTestId('tv-sound-hint')).toHaveTextContent('Press any key for sound')
    suspended.mockReturnValue(false)
    act(() => void fireEvent.keyDown(window, { key: 'Enter' }))
    expect(unlock).toHaveBeenCalled()
  })

  it('names the car that took the flag, not the leader after penalties', () => {
    render(<TvMode />)
    show({
      finishing: true,
      cars: [
        { ...cars[0], laps: 4, total_time_ms: 30_000 },
        { ...cars[1], laps: 5, finished: true, total_time_ms: 33_000, penalty_ms: 5000 },
        { ...cars[2], laps: 5, finished: true, total_time_ms: 34_000 },
      ],
    })
    expect(screen.getByTestId('tv-alert')).toHaveTextContent('Verde HAS FINISHED')
    show({ finishing: true })
    expect(screen.getByTestId('tv-alert')).toHaveTextContent('CHEQUERED FLAGFinish your lap!')
  })

  it('writes the results card in the language and with the photos that load after it', () => {
    const driven = cars.map((c, i) => (i === 0 ? { ...c, driver_id: 'd1', driver_name: 'Jonas' } : c))
    act(() => useStore.setState({ race: { ...running(), phase: 'finished', cars: driven }, drivers: [] }))
    render(<TvMode />)
    const card = screen.getByTestId('tv-card')
    expect(card).toHaveTextContent('CHEQUERED FLAG')
    expect(card.querySelector('img')).toBeNull()
    act(() =>
      useStore.setState({
        language: 'de',
        drivers: [{ id: 'd1', name: 'Jonas', has_photo: true }] as never,
      }),
    )
    expect(card).toHaveTextContent('ZIELFLAGGE')
    expect(card).toHaveTextContent('Jonas gewinnt!')
    expect(card).toHaveTextContent('6,900')
    expect(card.querySelector('img')).toHaveAttribute('src', expect.stringContaining('d1'))
    act(() => useStore.setState({ drivers: [] }))
  })

  it('replaces the results card when the next race ran while the socket was down', () => {
    show({ phase: 'finished', race_id: 1 })
    render(<TvMode />)
    expect(screen.getByTestId('tv-card')).toHaveTextContent('Fulmine wins!')
    const swapped = [{ ...cars[0], position: 2 }, { ...cars[1], position: 1 }, cars[2]]
    show({ phase: 'finished', race_id: 2, cars: swapped })
    tick(EXIT_MS + 50)
    expect(screen.getAllByTestId('tv-card')).toHaveLength(1)
    expect(screen.getByTestId('tv-card')).toHaveTextContent('Verde wins!')
    // the race of the card was deleted from the history: the card stays
    show({ phase: 'finished', race_id: null, cars: swapped })
    tick(EXIT_MS + 50)
    expect(screen.getByTestId('tv-card')).toHaveTextContent('Verde wins!')
  })

  it('uses the first key press only for the sound while the browser blocks it', () => {
    function WithShortcuts() {
      useShortcuts()
      return <TvMode />
    }
    const start = vi.spyOn(api, 'startRace').mockResolvedValue(raceState())
    const suspended = vi.spyOn(audioPlayer, 'suspended', 'get').mockReturnValue(true)
    const unlock = vi.spyOn(audioPlayer, 'unlock').mockResolvedValue()
    show({ phase: 'idle' })
    render(<WithShortcuts />)
    const press = (key: string) => act(() => void fireEvent.keyDown(document.body, { key }))
    press(' ')
    expect(unlock).toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
    // Still no sound (no speakers): the keys must work again.
    press(' ')
    expect(start).toHaveBeenCalledTimes(1)
    suspended.mockReturnValue(false)
  })

  it('does not take a key press when it did not ask for one', () => {
    function WithShortcuts() {
      useShortcuts()
      return <TvMode />
    }
    const pace = vi.spyOn(api, 'paceCar').mockResolvedValue(raceState())
    vi.spyOn(audioPlayer, 'suspended', 'get').mockReturnValue(true)
    vi.spyOn(audioPlayer, 'unlock').mockResolvedValue()
    act(() => useStore.setState({ muted: true }))
    render(<WithShortcuts />)
    act(() => void fireEvent.keyDown(document.body, { key: 'p' }))
    expect(pace).toHaveBeenCalledTimes(1)
  })
})
