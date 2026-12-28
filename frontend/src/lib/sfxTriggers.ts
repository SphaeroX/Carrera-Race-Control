import { CLOCK_CRITICAL_MS, CLOCK_WARN_MS, isFinalLap } from './tvTiming'
import type { RaceState, WsMessage } from './types'

export type SfxName =
  | 'light'
  | 'go'
  | 'best_lap'
  | 'track_record'
  | 'finish'
  | 'pit'
  | 'fuel_low'
  | 'yellow'
  | 'resume'
  | 'false_start'
  | 'final_lap'
  | 'time_warning'

/** Sounds of a change of the race state while the same race goes on. */
function sfxForRace(prev: RaceState, next: RaceState): SfxName[] {
  if (prev.race_id !== next.race_id) return []
  const out: SfxName[] = []
  if (prev.phase === 'running' && next.phase === 'paused') out.push('yellow')
  if (prev.phase === 'paused' && next.phase === 'running') out.push('resume')
  if (isFinalLap(next) && !isFinalLap(prev)) out.push('final_lap')
  const before = prev.remaining_ms
  const left = next.remaining_ms
  const running = prev.phase === 'running' && next.phase === 'running' && !next.finishing
  if (running && before !== null && left !== null) {
    if ([CLOCK_WARN_MS, CLOCK_CRITICAL_MS].some((at) => before > at && left <= at)) out.push('time_warning')
  }
  return out
}

/**
 * Sound effects to play for a server message, given the race state held *before* the message
 * was applied. Pure, so it can be tested without audio.
 *
 * A `snapshot` (initial load or reconnect resync) never plays anything: it only replaces the
 * state, and since the caller passes the stored race as `prev`, the next `state` message is
 * compared against the snapshot rather than against stale pre-disconnect state. Events are
 * only ever delivered live, never replayed inside a snapshot.
 */
export function sfxForMessage(prev: RaceState, msg: WsMessage): SfxName[] {
  switch (msg.type) {
    case 'event': {
      const e = msg.data
      switch (e.type) {
        case 'best_lap':
          return e.overall ? ['best_lap'] : []
        case 'track_record':
          return ['track_record']
        case 'race_finished':
          return e.aborted ? [] : ['finish']
        case 'pit_entry':
          return ['pit']
        case 'low_fuel':
          return ['fuel_low']
        case 'incident_started':
          return ['yellow']
        case 'finishing_started':
          return ['final_lap']
        default:
          return []
      }
    }
    case 'state': {
      const next = msg.data
      const goNow =
        (next.start_light === 7 && prev.start_light !== 7) ||
        (prev.phase === 'starting' && next.phase === 'running' && prev.start_light !== 7)
      if (goNow) return ['go']
      if (next.start_light !== prev.start_light && next.start_light >= 2 && next.start_light <= 6) {
        return ['light']
      }
      if (next.start_aborted && !prev.start_aborted) return ['false_start']
      return sfxForRace(prev, next)
    }
    default:
      return []
  }
}
