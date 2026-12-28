import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { detectLanguage, dictionaries, en, translate } from './index'
import { StartOverlay } from '../components/StartLights'
import { RaceClock } from '../components/RaceClock'
import { useStore } from '../lib/store'
import { raceState } from '../test/fixtures'

describe.each(['it', 'de'] as const)('dictionary %s', (lang) => {
  const dict = dictionaries[lang]
  it('has the same keys as en', () => {
    expect(Object.keys(dict).sort()).toEqual(Object.keys(en).sort())
  })

  it('has no empty values and matching {placeholders}', () => {
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',')
    for (const k of Object.keys(en) as (keyof typeof en)[]) {
      expect(dict[k], k).not.toBe('')
      expect(ph(dict[k]), k).toBe(ph(en[k]))
    }
  })
})

describe('translate', () => {
  it('interpolates params', () => {
    expect(translate('en', 'history.race_title', { id: 7 })).toBe('Race #7')
    expect(translate('it', 'history.race_title', { id: 7 })).toBe('Gara n. 7')
  })
  it('handles plurals', () => {
    expect(translate('en', 'gap.laps', { count: 1 })).toBe('+1 lap')
    expect(translate('en', 'gap.laps', { count: 3 })).toBe('+3 laps')
    expect(translate('it', 'gap.laps', { count: 1 })).toBe('+1 giro')
    expect(translate('it', 'gap.laps', { count: 2 })).toBe('+2 giri')
    expect(translate('de', 'gap.laps', { count: 1 })).toBe('+1 Rd.')
    expect(translate('de', 'gap.laps', { count: 2 })).toBe('+2 Rd.')
  })
  it('detects the browser language', () => {
    expect(detectLanguage('it-IT')).toBe('it')
    expect(detectLanguage('en-US')).toBe('en')
    expect(detectLanguage('de')).toBe('de')
    expect(detectLanguage('de-AT')).toBe('de')
    expect(detectLanguage('fr-FR')).toBe('en')
    expect(detectLanguage(undefined)).toBe('en')
  })
})

describe('components follow the UI language', () => {
  beforeEach(() => useStore.setState({ language: 'en' }))

  it('renders in Italian', () => {
    useStore.setState({ language: 'it' })
    useStore.setState({ race: raceState({ phase: 'starting', start_light: 8 }) })
    const { unmount } = render(<StartOverlay className="" />)
    expect(screen.getByText('Falsa partenza')).toBeInTheDocument()
    unmount()
    render(<RaceClock race={raceState({ phase: 'paused' })} />)
    expect(screen.getByTestId('phase-badge')).toHaveTextContent('In pausa')
    expect(screen.getByText('Tempo gara')).toBeInTheDocument()
  })

  it('renders in German', () => {
    useStore.setState({ language: 'de' })
    useStore.setState({ race: raceState({ phase: 'starting', start_light: 8 }) })
    render(<StartOverlay className="" />)
    expect(screen.getByText('Fehlstart')).toBeInTheDocument()
  })

  it('renders in English', () => {
    useStore.setState({ race: raceState({ phase: 'starting', start_light: 8 }) })
    render(<StartOverlay className="" />)
    expect(screen.getByText('False start')).toBeInTheDocument()
  })
})
