import type { CommentarySettings, IncidentRules, Language, PitRules, Settings, TrackSettings } from './types'

/** Edits of the Settings page that are not saved yet: only the fields the user touched. */
export interface SettingsPatch {
  ui_language?: Language
  commentary?: Partial<CommentarySettings>
  track?: Partial<TrackSettings>
  incidents?: Partial<IncidentRules>
  pits?: Partial<PitRules>
}

const GROUPS = ['commentary', 'track', 'incidents', 'pits'] as const

export function mergePatch(a: SettingsPatch, b: SettingsPatch): SettingsPatch {
  const next: SettingsPatch = { ...a, ...b }
  for (const g of GROUPS) if (a[g] || b[g]) Object.assign(next, { [g]: { ...a[g], ...b[g] } })
  return next
}

export function applyPatch<T extends Settings>(s: T, p: SettingsPatch): T {
  return {
    ...s,
    ui_language: p.ui_language ?? s.ui_language,
    commentary: { ...s.commentary, ...p.commentary },
    track: { ...s.track, ...p.track },
    race: {
      ...s.race,
      incidents: { ...s.race.incidents, ...p.incidents },
      pits: { ...s.race.pits, ...p.pits },
    },
  }
}

/** The patch without the fields whose value was just saved (newer keystrokes stay pending). */
export function dropSaved(p: SettingsPatch, sent: SettingsPatch): SettingsPatch {
  const next: SettingsPatch = {}
  if (p.ui_language !== undefined && p.ui_language !== sent.ui_language) next.ui_language = p.ui_language
  for (const g of GROUPS) {
    const was = (sent[g] ?? {}) as Record<string, unknown>
    const rest = Object.entries(p[g] ?? {}).filter(([k, v]) => !(k in was && was[k] === v))
    if (rest.length > 0) Object.assign(next, { [g]: Object.fromEntries(rest) })
  }
  return next
}

/** The fields of `next` that differ from `prev`. */
export function changedFields<T extends object>(prev: T, next: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(next).filter(([k, v]) => prev[k as keyof T] !== v),
  ) as Partial<T>
}

export function isEmptyPatch(p: SettingsPatch): boolean {
  return Object.keys(p).length === 0
}
