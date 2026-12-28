import { useEffect, useState } from 'react'
import type { RaceState } from './types'

/** The app presses START a second time 2.5 s after the first; light 1 for longer means it had no effect. */
export const CU_WAIT_MS = 4000

/**
 * The Control Unit stays at light 1: the countdown only begins when somebody presses START on it
 * (docs/PROTOCOL.md "Start"). For the dashboard overlay and the TV gantry.
 */
export function useCuWait(race: Pick<RaceState, 'phase' | 'start_light' | 'start_aborted'>): boolean {
  const armed = race.phase === 'starting' && race.start_light === 1 && !race.start_aborted
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!armed) return
    const id = setTimeout(() => setLate(true), CU_WAIT_MS)
    return () => {
      clearTimeout(id)
      setLate(false)
    }
  }, [armed])
  return armed && late
}
