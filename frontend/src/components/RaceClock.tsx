import { useT } from '../i18n/useT'
import { formatClock } from '../lib/format'
import type { RaceState } from '../lib/types'

const PHASE_COLOR: Record<RaceState['phase'], string> = {
  idle: 'bg-line text-dim',
  starting: 'bg-signal text-white',
  running: 'bg-go text-black',
  paused: 'bg-amber text-black',
  finished: 'bg-ink text-black',
}

function phaseLabel(race: RaceState, t: ReturnType<typeof useT>): string {
  if (race.free_run && race.phase === 'running') return t('phase.free_run')
  if (race.phase === 'paused') return t('rc.phase.paused')
  if (race.phase === 'finished' && race.aborted) return t('rc.phase.stopped')
  if (race.phase === 'running' && race.finishing) return t('rc.phase.finishing')
  return t(`phase.${race.phase}`)
}

const label = 'flex min-h-6 items-center gap-2 text-xs uppercase tracking-widest text-dim'
const digits = 'num text-5xl font-bold leading-none min-[1500px]:text-6xl'

export function RaceClock({ race }: { race: RaceState }) {
  const t = useT()
  const timed = race.config.mode === 'timed' && race.remaining_ms !== null
  const badge = (
    <span
      className={`rounded px-2 py-0.5 font-bold ${PHASE_COLOR[race.phase]}`}
      data-testid="phase-badge"
      data-phase={race.phase}
    >
      {phaseLabel(race, t)}
    </span>
  )
  // The run to the flag: a clock at zero would say nothing about what to do now.
  if (race.finishing && (race.phase === 'running' || race.phase === 'paused')) {
    const left = race.finishing_ends_ms === null ? null : Math.max(0, race.finishing_ends_ms - race.race_time_ms)
    return (
      <div className="flex min-w-0 items-stretch gap-3" data-testid="finish-lap" role="status">
        <span aria-hidden className="chequered w-8 shrink-0 rounded" />
        <div className="flex min-w-0 flex-col justify-center gap-1">
          <span className="text-3xl font-black uppercase leading-none">{t('rc.finish_lap')}</span>
          <span className={label}>
            {badge}
            {left !== null && race.phase === 'running' && (
              <span className="num normal-case tracking-normal" data-testid="finish-left">
                {t('rc.finish_left', { time: formatClock(left + 999) })}
              </span>
            )}
          </span>
        </div>
      </div>
    )
  }
  return (
    <div className="flex items-end gap-x-6 gap-y-1">
      <div className="flex flex-col gap-1.5">
        <div className={label}>
          {badge}
          {timed && race.phase !== 'finished' ? t('clock.remaining') : t('clock.elapsed')}
        </div>
        <div className={digits} data-testid="race-clock">
          {formatClock(timed && race.phase !== 'finished' ? race.remaining_ms : race.race_time_ms)}
        </div>
      </div>
      {race.config.mode === 'laps' && race.remaining_laps !== null && race.phase !== 'finished' && (
        <div className="flex flex-col gap-1.5">
          <div className={label}>{t('clock.laps_to_go')}</div>
          <div className={digits}>{race.remaining_laps}</div>
        </div>
      )}
    </div>
  )
}
