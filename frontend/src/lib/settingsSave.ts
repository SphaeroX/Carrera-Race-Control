import { api } from './api'
import { useStore } from './store'
import type { CarConfig, Settings, SettingsResponse } from './types'

export const MAX_CAR_NAME = 40
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

/** Client-side mirror of the backend CarConfig rules; a message key means "invalid". */
export function validateCarPatch(patch: Partial<CarConfig>): Partial<Record<'name' | 'color', true>> {
  const bad: Partial<Record<'name' | 'color', true>> = {}
  if (patch.name !== undefined && (patch.name.trim().length < 1 || patch.name.length > MAX_CAR_NAME)) {
    bad.name = true
  }
  if (patch.color !== undefined && !HEX_COLOR.test(patch.color)) bad.color = true
  return bad
}

let queue: Promise<unknown> = Promise.resolve()

/** The part of the response that is PUT back: the server-only fields are dropped. */
function editable(res: SettingsResponse): Settings {
  const { keys: _keys, first_run: _first, commentary_language_fixed: _fixed, ...settings } = res
  void [_keys, _first, _fixed]
  return settings
}

/**
 * Apply `mutate` to the settings as they are on the server right now and PUT the result,
 * updating the store from the response. Reading first keeps the changes another device made
 * since this page loaded. Calls are serialised: each one reads only after the previous PUT has
 * landed, so fast successive edits (autosave, rename, language switch) never overwrite each
 * other. When the read fails, the store's copy is used and the PUT reports the problem.
 * Rejects with the ApiError on failure.
 */
export function saveSettings(mutate: (s: Settings) => Settings): Promise<Settings | null> {
  const run = async (): Promise<Settings | null> => {
    if (!useStore.getState().settings) return null
    const current = await api.getSettings().catch(() => useStore.getState().settings)
    if (!current) return null
    const res = await api.putSettings(mutate(editable(current)))
    useStore.getState().setSettings(res)
    return res
  }
  const next = queue.then(run, run)
  queue = next.catch(() => undefined)
  return next
}

/** Merge per-car patches (keyed by address) into a settings object. */
export function applyCarPatches(s: Settings, patches: Record<number, Partial<CarConfig>>): Settings {
  return { ...s, cars: s.cars.map((c) => (patches[c.address] ? { ...c, ...patches[c.address] } : c)) }
}

/** Best-effort synchronous save for page unload: a keepalive fetch of the merged state. */
export function saveSettingsKeepalive(mutate: (s: Settings) => Settings): void {
  const current = useStore.getState().settings
  if (!current) return
  void fetch('/api/settings', {
    method: 'PUT',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(mutate(editable(current))),
  }).catch(() => undefined)
}

/** Rename one car through the safe merge-and-PUT path. */
export function renameCar(address: number, name: string): Promise<Settings | null> {
  return saveSettings((s) => applyCarPatches(s, { [address]: { name } }))
}
