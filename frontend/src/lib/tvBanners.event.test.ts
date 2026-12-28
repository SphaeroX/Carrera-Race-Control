import { describe, expect, it } from 'vitest'
import { bannerForEvent, chequeredBanner, resumeBanner, sessionResultBanner, type BannerContext } from './tvBanners'
import { translate } from '../i18n'
import { car, raceState } from '../test/fixtures'
import type { RaceEvent, SessionResult } from './types'

const ctx: BannerContext = {
  cars: [car({ address: 0, name: 'Fulmine', color: '#e53935' })],
  t: (k, p) => translate('en', k, p),
  lap: (ms) => (ms === null || ms === undefined ? '–' : `${ms}`),
  gap: (ms) => `+${ms}`,
}
const fs = (action: string, penalty_ms = 0) =>
  ({ type: 'false_start', at: 'a', race_time_ms: 0, address: 0, action, penalty_ms }) as RaceEvent

describe('event banners', () => {
  it('shows false starts by action, never for ignore', () => {
    expect(bannerForEvent(fs('ignore'), ctx)).toBeNull()
    expect(bannerForEvent(fs('warn'), ctx)).toMatchObject({ kind: 'false_start', subtitle: 'Fulmine' })
    expect(bannerForEvent(fs('penalty', 5000), ctx)?.subtitle).toBe('Fulmine  +5 s penalty')
    expect(bannerForEvent(fs('restart'), ctx)?.subtitle).toContain('restarting')
  })

  it('builds the session classification card with penalties', () => {
    const result: SessionResult = {
      session_id: 'q',
      kind: 'qualifying',
      race_id: 1,
      finished_at: 't',
      classification: [
        { position: 1, address: 0, driver_id: null, name: 'Anna', laps: 3, best_lap_ms: 7000, total_time_ms: null, penalty_ms: 5000 },
      ],
    }
    const race = raceState({ race_id: 1, cars: ctx.cars })
    const b = sessionResultBanner(result, 'Qualifying', race, ctx)
    expect(b.layout).toBe('center')
    expect(b.durationMs).toBe(Infinity)
    expect(b.rows?.[0]).toMatchObject({ pos: 1, name: 'Anna', best: '7000', note: '+5 s penalty', color: '#e53935' })
    expect(b.winner).toBe(false)
    expect(sessionResultBanner({ ...result, kind: 'race' }, 'Race', race, ctx)).toMatchObject({ winner: true, subtitle: 'Anna wins!' })
  })
})

describe('final classification', () => {
  const cars = [
    car({ address: 0, name: 'Anna', position: 1, laps: 5, best_lap_ms: 7000 }),
    car({ address: 1, name: 'Ben', position: 2, laps: 5, best_lap_ms: 7100, gap_to_leader_ms: 900, penalty_ms: 5000 }),
    car({ address: 2, name: 'Cem', position: 3, laps: 4, best_lap_ms: 8000, gap_to_leader_laps: 1 }),
    car({ address: 3, name: 'Dana', position: 4, laps: 3, best_lap_ms: 9000, gap_to_leader_laps: 2 }),
    car({ address: 4, name: 'Nobody' }),
  ]
  const race = raceState({ race_id: 7, phase: 'finished', cars, config: { ...raceState().config, mode: 'laps' } })

  it('lists every car that took part with gap and penalty', () => {
    const b = chequeredBanner(race, ctx)
    expect(b).toMatchObject({ winner: true, title: 'CHEQUERED FLAG', subtitle: 'Anna wins!' })
    expect(b.rows?.map((r) => [r.name, r.gap, r.note])).toEqual([
      ['Anna', '', undefined],
      ['Ben', '+900', '+5 s penalty'],
      ['Cem', '+1 lap', undefined],
      ['Dana', '+2 laps', undefined],
    ])
  })

  it('has no winner in practice, after a stop or without a lap', () => {
    const practice = { ...race, config: { ...race.config, mode: 'practice' as const } }
    expect(chequeredBanner(practice, ctx)).toMatchObject({ winner: false, title: 'PRACTICE OVER' })
    expect(chequeredBanner({ ...race, aborted: true }, ctx)).toMatchObject({ winner: false, title: 'RACE STOPPED' })
    expect(chequeredBanner({ ...race, aborted: true, cars: [cars[4]] }, ctx)).toMatchObject({
      winner: false,
      subtitle: 'Nobody completed a lap',
      rows: [],
    })
  })
})

describe('resumeBanner', () => {
  it('announces only the end of a pause of the same race', () => {
    const paused = raceState({ race_id: 1, phase: 'paused' })
    const running = raceState({ race_id: 1, phase: 'running' })
    expect(resumeBanner(paused, running, ctx.t)?.kind).toBe('control')
    expect(resumeBanner(running, paused, ctx.t)).toBeNull()
    expect(resumeBanner(paused, { ...running, race_id: 2 }, ctx.t)).toBeNull()
  })
})
