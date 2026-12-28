import { useSyncExternalStore } from 'react'
import { detectLanguage, translate } from '../i18n'
import { saveSettings } from './settingsSave'
import type { Settings, SettingsResponse } from './types'

// First launch: the browser's language and the three-step guide.

/** Settings of a first launch in `lang`: UI and commentary, untouched car names, a race with a finish. */
export function firstRunSettings(s: Settings, lang = detectLanguage(), commentaryFixed = false): Settings {
  return {
    ...s,
    ui_language: lang,
    commentary: { ...s.commentary, language: commentaryFixed ? s.commentary.language : lang },
    cars: s.cars.map((c) =>
      c.name === `Car ${c.address + 1}` ? { ...c, name: translate(lang, 'rc.guide.car_name', { n: c.address + 1 }) } : c,
    ),
    race: s.race.mode === 'practice' ? { ...s.race, mode: 'laps' } : s.race,
  }
}

const GUIDE_KEY = 'carrera.guide' // 'on' from the first launch until dismissed or the first start
const listeners = new Set<() => void>()
let guide: boolean | null = null

function guideOn(): boolean {
  if (guide === null) {
    try {
      guide = localStorage.getItem(GUIDE_KEY) === 'on'
    } catch {
      guide = false
    }
  }
  return guide
}

export function setGuide(on: boolean): void {
  guide = on
  try {
    if (on) localStorage.setItem(GUIDE_KEY, 'on')
    else localStorage.removeItem(GUIDE_KEY)
  } catch {
    /* storage unavailable: the guide lives for this visit only */
  }
  listeners.forEach((l) => l())
}

export function useGuide(): boolean {
  return useSyncExternalStore((cb) => {
    listeners.add(cb)
    return () => listeners.delete(cb)
  }, guideOn)
}

let adopting = false

/** Call with freshly loaded settings; acts once, on a first launch only. */
export function adoptFirstRun(s: SettingsResponse): void {
  if (!s.first_run || adopting) return
  adopting = true
  setGuide(true)
  saveSettings((cur) => firstRunSettings(cur, detectLanguage(), s.commentary_language_fixed))
    .catch(() => undefined) // not saved: the next load is still a first launch
    .finally(() => {
      adopting = false
    })
}
