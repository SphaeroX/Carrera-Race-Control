import { REFERENCES, type Reference } from './raceTrace'

const KEY = 'carrera.charts'

export type ChartView = 'times' | 'race' | 'best' | 'strategy' | 'chart'
const VIEWS: ChartView[] = ['times', 'race', 'best', 'strategy', 'chart']

export interface ChartPrefs {
  view: ChartView
  reference: Reference
  fixedMs: number | null // reference lap set by hand, null = never set
}

export const FIXED_MIN_MS = 500
export const FIXED_MAX_MS = 600_000

/** The chart choice of this browser; anything unreadable falls back to the defaults. */
export function loadChartPrefs(): ChartPrefs {
  let p: Partial<Record<keyof ChartPrefs, unknown>> = {}
  try {
    p = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}
  } catch {
    // unavailable or broken storage: defaults
  }
  const fixed = p.fixedMs
  return {
    view: VIEWS.find((v) => v === p.view) ?? 'times',
    reference: REFERENCES.find((r) => r === p.reference) ?? 'average',
    fixedMs: typeof fixed === 'number' && fixed >= FIXED_MIN_MS && fixed <= FIXED_MAX_MS ? fixed : null,
  }
}

export function saveChartPrefs(patch: Partial<ChartPrefs>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...loadChartPrefs(), ...patch }))
  } catch {
    // unavailable storage: the choice lasts until the page is left
  }
}
