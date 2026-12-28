import { beforeEach, describe, expect, it } from 'vitest'
import { dispatchMessage } from './ws'
import { emptyConnection, emptyRace, reduceMessage, useStore, type LiveState } from './store'
import { car, raceState, settingsResponse } from '../test/fixtures'
import { describeEvent } from '../components/EventLog'
import { translate } from '../i18n'
import type { CommentaryLine, SettingsResponse } from './types'

const line = (id: string): CommentaryLine => ({
  id,
  text: `line ${id}`,
  priority: 'normal',
  event_type: 'lap_completed',
  at: '2026-01-01T00:00:00Z',
  source: 'template',
  audio_url: null,
})

const base = (): LiveState => ({
  connection: emptyConnection,
  race: emptyRace,
  commentary: [],
  events: [],
  muted: false,
  stoppedLineId: null,
  assignments: {},
  armedDriverId: null,
  armedUntil: null,
  lastAssignment: null,
})

describe('reduceMessage', () => {
  it('moves a driver between cars on a manual assignment too', () => {
    const out = reduceMessage({ ...base(), assignments: { '0': 'anna', '1': 'luca' } }, {
      type: 'event',
      data: { type: 'driver_assigned', at: 't', race_time_ms: 0, address: 4, driver_id: 'anna', driver_name: 'Anna', method: 'manual' },
    })
    expect(out.assignments).toEqual({ '1': 'luca', '4': 'anna' })
  })

  it('replaces the seats with the map of assignments_changed', () => {
    const s = { ...base(), assignments: { '0': 'anna', '1': 'luca' } }
    expect(reduceMessage(s, { type: 'assignments_changed', data: { assignments: { '1': 'luca' } } }).assignments).toEqual({ '1': 'luca' })
  })

  it('names no winner when the best lap decides', () => {
    const end = { type: 'event' as const, data: { type: 'race_finished' as const, at: 't', race_time_ms: 0, winner: 2, order: [2] } }
    const config = { ...emptyRace.config, mode: 'timed' as const }
    const t = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate('en', k, p)
    const text = (race: LiveState['race']) =>
      describeEvent(reduceMessage({ ...base(), race }, end).events![0], [car({ address: 2, name: 'Car 3' })], t, String)
    expect(text(raceState({ config }))).toBe('Race finished. Winner: Car 3')
    expect(text(raceState({ config, by_best_lap: true }))).toBe('Race finished')
  })

  it('moves a driver between cars on a crossing assignment', () => {
    const s = { ...base(), assignments: { '0': 'anna', '1': 'luca' } }
    const out = reduceMessage(s, {
      type: 'event',
      data: { type: 'driver_assigned', at: 't', race_time_ms: 0, address: 3, driver_id: 'anna', driver_name: 'Anna', method: 'crossing' },
    })
    expect(out.assignments).toEqual({ '1': 'luca', '3': 'anna' })
  })

  it('tracks driver_assigned events: assignment, disarm on crossing, last assignment', () => {
    const armed = { ...base(), armedDriverId: 'anna', armedUntil: '2026-01-01T00:01:00Z' }
    const out = reduceMessage(armed, {
      type: 'event',
      data: {
        type: 'driver_assigned',
        at: '2026-01-01T00:00:10Z',
        race_time_ms: 0,
        address: 2,
        driver_id: 'anna',
        driver_name: 'Anna',
        method: 'crossing',
      },
    })
    expect(out.assignments).toEqual({ '2': 'anna' })
    expect(out.armedDriverId).toBeNull()
    expect(out.lastAssignment?.address).toBe(2)
  })

  it('names in the log the driver who was at the wheel, even after a swap', () => {
    const lap = (address: number) => ({
      type: 'event' as const,
      data: { type: 'lap_completed' as const, at: 't', race_time_ms: 0, address, lap_number: 1, lap_ms: 5000, position: null, valid: true },
    })
    const cars = (who: string | null) => [car({ address: 2, name: 'Car 3', driver_name: who }), car({ address: 0, name: 'Car 1' })]
    let s: LiveState = { ...base(), race: raceState({ cars: cars('Anna') }) }
    s = { ...s, ...reduceMessage(s, lap(2)) }
    s = { ...s, ...reduceMessage(s, lap(0)) }
    s = { ...s, race: raceState({ cars: cars('Luca') }) } // Luca takes car 3 over
    s = { ...s, ...reduceMessage(s, lap(2)) }
    const t = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate('en', k, p)
    const text = s.events.map((e) => describeEvent(e, s.race.cars, t, (ms) => String(ms)))
    expect(text[0]).toContain('Anna')
    expect(text[0]).not.toContain('Car 3')
    expect(text[1]).toContain('Car 1') // no driver: the car's name
    expect(text[2]).toContain('Luca')
  })

  it('keeps the car name in a driver_assigned line', () => {
    const s: LiveState = { ...base(), race: raceState({ cars: [car({ address: 2, name: 'Car 3' })] }) }
    const out = reduceMessage(s, {
      type: 'event',
      data: { type: 'driver_assigned', at: 't', race_time_ms: 0, address: 2, driver_id: 'anna', driver_name: 'Anna', method: 'manual' },
    })
    const e = out.events![0]
    const text = describeEvent(e, s.race.cars, (k, p) => translate('en', k, p), String)
    expect(text).toBe('Anna is driving Car 3')
  })

  it('applies a snapshot', () => {
    const race = raceState({ phase: 'running' })
    const out = reduceMessage(base(), {
      type: 'snapshot',
      data: {
        connection: { ...emptyConnection, status: 'connected' },
        race,
        commentary: [line('a'), line('b')],
        muted: true,
      },
    })
    expect(out.race?.phase).toBe('running')
    expect(out.connection?.status).toBe('connected')
    expect(out.commentary?.map((l) => l.id)).toEqual(['a', 'b'])
    expect(out.muted).toBe(true)
  })

  it('replaces race on state and connection on connection', () => {
    expect(reduceMessage(base(), { type: 'state', data: raceState({ race_time_ms: 5 }) }).race?.race_time_ms).toBe(5)
    const c = { ...emptyConnection, status: 'error' as const, error_code: 'busy' as const }
    expect(reduceMessage(base(), { type: 'connection', data: c }).connection?.error_code).toBe('busy')
  })

  it('appends commentary without duplicates and caps at 50', () => {
    let s = base()
    s = { ...s, ...reduceMessage(s, { type: 'commentary', data: line('1') }) }
    s = { ...s, ...reduceMessage(s, { type: 'commentary', data: line('1') }) }
    expect(s.commentary).toHaveLength(1)
    for (let i = 2; i < 80; i++) s = { ...s, ...reduceMessage(s, { type: 'commentary', data: line(String(i)) }) }
    expect(s.commentary).toHaveLength(50)
    expect(s.commentary[49].id).toBe('79')
  })

  it('records stop and muted messages', () => {
    expect(reduceMessage(base(), { type: 'commentary_stop', data: { id: 'x' } }).stoppedLineId).toBe('x')
    expect(reduceMessage(base(), { type: 'muted', data: { muted: true } }).muted).toBe(true)
  })

  it('collects events', () => {
    const out = reduceMessage(base(), {
      type: 'event',
      data: { type: 'pit_entry', address: 1, at: 'x', race_time_ms: 1 },
    })
    expect(out.events).toHaveLength(1)
  })
})

describe('store via dispatchMessage', () => {
  beforeEach(() => {
    useStore.setState({ ...base(), settings: null })
  })

  it('updates the store from a commentary message', () => {
    dispatchMessage({ type: 'commentary', data: line('z') })
    expect(useStore.getState().commentary.map((l) => l.id)).toEqual(['z'])
  })

  it('takes over the race another device chose, but never undoes a save of its own', () => {
    const cfg = (laps: number) => ({ ...emptyRace.config, mode: 'laps' as const, target_laps: laps })
    const state = (laps: number, over = {}) => dispatchMessage({ type: 'state', data: raceState({ config: cfg(laps), ...over }) })
    const saved = () => useStore.getState().settings?.race.target_laps
    useStore.setState({ settings: { ...settingsResponse(), race: cfg(10) }, race: raceState({ config: cfg(10) }) })
    state(20)
    expect(saved()).toBe(20)
    useStore.getState().setSettings({ ...settingsResponse(), race: cfg(30) }) // saved here, not broadcast yet
    state(20)
    expect(saved()).toBe(30)
    state(7, { phase: 'finished' }) // a race, a session and a free run have their own config
    state(8, { session: { kind: 'race' } as never })
    state(9, { free_run: true, phase: 'running' })
    expect(saved()).toBe(30)
    state(12)
    expect(saved()).toBe(12)
    const free = () => useStore.getState().settings?.free_timing
    state(12, { free_timing: true })
    expect(free()).toBe(true)
    useStore.setState((s) => ({ settings: { ...s.settings!, free_timing: false } })) // saved here
    state(12, { free_timing: true })
    expect(free()).toBe(false)
  })

  it('setSettings switches the UI language', () => {
    const settings = { ui_language: 'it', keys: { elevenlabs: false, anthropic: false, openai: false } } as SettingsResponse
    useStore.getState().setSettings(settings)
    expect(useStore.getState().language).toBe('it')
  })
})
