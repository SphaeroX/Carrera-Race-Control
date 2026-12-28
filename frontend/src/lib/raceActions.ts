import { api } from './api'
import { guarded } from './errors'
import { saveSettings } from './settingsSave'
import { useStore } from './store'
import type { RaceConfig, RaceMode, RaceState } from './types'

// Race-control logic shared by the dashboard buttons (RaceControls) and the keyboard shortcuts.

/** 'free' is not a race mode: it is the `free_timing` setting, no START needed. */
export type RaceChoice = RaceMode | 'free'
export const RACE_CHOICES: RaceChoice[] = ['free', 'practice', 'laps', 'timed']
const DURATION_STEP_S = 30

/** A race is on. A free run (timing without START) is not one: it locks nothing. */
export function isRaceActive(race: RaceState): boolean {
  if (race.free_run) return false
  return race.phase === 'starting' || race.phase === 'running' || race.phase === 'paused'
}

/** The mode / laps / duration inputs are editable: no event session, no countdown or race. */
export function canEditRaceConfig(race: RaceState): boolean {
  if (race.session) return false
  // START pressed once on the CU only arms it (light 1); 8 and 9 are an aborted false start.
  const armed = race.phase === 'starting' && [0, 1, 8, 9].includes(race.start_light)
  return armed || !isRaceActive(race)
}

/**
 * The config a race would start with: the live one while racing or during an event session,
 * else the backend config with the saved defaults and the unsaved edits on top.
 */
export function effectiveRaceConfig(
  race: RaceState,
  defaults: RaceConfig | undefined,
  override: Partial<RaceConfig>,
): RaceConfig {
  return canEditRaceConfig(race) ? { ...race.config, ...defaults, ...override } : race.config
}

type Selection = Pick<ReturnType<typeof useStore.getState>, 'race' | 'settings' | 'raceOverride' | 'freeOverride'>

/** What the mode selector shows: free training times laps without START. */
export function selectedMode(s: Selection): RaceChoice {
  if (canEditRaceConfig(s.race) && (s.freeOverride ?? s.settings?.free_timing)) return 'free'
  return effectiveRaceConfig(s.race, s.settings?.race, s.raceOverride).mode
}

/** Start a race exactly like the Start button: no body during an event session. */
export function startRace(): Promise<RaceState> {
  const s = useStore.getState()
  if (s.race.session) return api.startRace()
  return api.startRace(effectiveRaceConfig(s.race, s.settings?.race, s.raceOverride))
}

/**
 * Change the next race. Shown at once and saved in the settings, so START pressed on the CU
 * runs it too. The local edit is dropped once saved, unless a newer one came in between.
 */
async function edit(patch: Partial<RaceConfig>, free?: boolean): Promise<boolean> {
  useStore.getState().setRaceOverride(patch)
  if (free !== undefined) useStore.setState({ freeOverride: free })
  const { raceOverride } = useStore.getState()
  const saved = await guarded(() =>
    saveSettings((cur) => ({
      ...cur,
      race: { ...cur.race, ...patch },
      free_timing: free ?? cur.free_timing,
    })),
  )
  const now = useStore.getState()
  if (now.raceOverride === raceOverride) {
    if (saved) useStore.setState({ raceOverride: {} })
    useStore.setState({ freeOverride: null })
  }
  return !!saved
}

export async function selectRaceMode(choice: RaceChoice): Promise<void> {
  if (!canEditRaceConfig(useStore.getState().race)) return
  if (choice !== 'free') {
    await edit({ mode: choice }, false)
    return
  }
  const saved = await edit({}, true)
  // A finished race stays on screen until a reset; choosing free training means "go".
  const s = useStore.getState()
  if (saved && s.race.phase === 'finished' && selectedMode(s) === 'free') {
    await guarded(() => api.resetRace())
  }
}

export function setRaceAmount(patch: Partial<Pick<RaceConfig, 'target_laps' | 'duration_s'>>): void {
  void edit(patch)
}

export function cycleRaceMode(): void {
  const s = useStore.getState()
  const next = RACE_CHOICES[(RACE_CHOICES.indexOf(selectedMode(s)) + 1) % RACE_CHOICES.length]
  void selectRaceMode(next)
}

/** Laps +/-1 in laps mode, duration +/-30 s in timed mode; nothing in practice. */
export function adjustRaceAmount(direction: 1 | -1): void {
  const s = useStore.getState()
  if (!canEditRaceConfig(s.race)) return
  const cfg = effectiveRaceConfig(s.race, s.settings?.race, s.raceOverride)
  const mode = selectedMode(s)
  if (mode === 'laps') {
    setRaceAmount({ target_laps: Math.min(999, Math.max(1, cfg.target_laps + direction)) })
  } else if (mode === 'timed') {
    setRaceAmount({ duration_s: Math.max(10, cfg.duration_s + direction * DURATION_STEP_S) })
  }
}
