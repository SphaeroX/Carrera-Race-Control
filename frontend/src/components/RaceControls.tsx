import { useState } from 'react'
import { useT } from '../i18n/useT'
import { api } from '../lib/api'
import { guarded } from '../lib/errors'
import { audioPlayer } from '../lib/audio'
import { formatClock } from '../lib/format'
import {
  canEditRaceConfig,
  effectiveRaceConfig,
  rematch,
  selectedMode,
  startRace,
  wasFreeRun,
} from '../lib/raceActions'
import { useStore } from '../lib/store'
import type { SessionInfo, RaceConfig } from '../lib/types'
import { ConfirmButton } from './ConfirmButton'
import { RaceClock } from './RaceClock'
import { RacePicker } from './RacePicker'
import { WhoButton } from './WhoButton'

const primary =
  'primary-action rounded-lg px-6 text-2xl font-black uppercase leading-tight tracking-wide disabled:cursor-not-allowed disabled:opacity-40 max-[1199px]:flex-1 min-[1200px]:min-w-44'
const secondary =
  'min-h-12 rounded-lg border border-line bg-panel-2 px-4 font-bold uppercase leading-tight tracking-wide hover:border-amber disabled:cursor-not-allowed disabled:opacity-40'

function SessionSpec({ session, cfg }: { session: SessionInfo; cfg: RaceConfig }) {
  const t = useT()
  const amount =
    cfg.mode === 'laps' ? t('ev.laps_count', { count: cfg.target_laps }) : cfg.mode === 'timed' ? formatClock(cfg.duration_s * 1000) : null
  return (
    <div className="flex min-w-0 flex-1 flex-col justify-center" data-testid="session-spec">
      <span className="text-sm text-dim">{t('ev.runner')}</span>
      <span className="truncate text-2xl font-black">{session.name || t(`ev.kind.${session.kind}`)}</span>
      <span>
        {t(`rc.choice.${cfg.mode}`)}
        {amount && `, ${amount}`}
      </span>
    </div>
  )
}

/**
 * Race control: one strip that shows what the moment needs, with one large action. Before the
 * start: what to drive, who drives, START. Racing: clock, pace car and, set apart, STOP.
 * Afterwards: the same race again or a new one. Events only show their session.
 */
export function RaceControls() {
  const t = useT()
  const race = useStore((s) => s.race)
  const settings = useStore((s) => s.settings)
  const override = useStore((s) => s.raceOverride)
  const resultOpen = useStore((s) => s.resultOpen)
  const connected = useStore((s) => s.connection.status === 'connected')
  const mode = useStore(selectedMode)
  const [busy, setBusy] = useState(false)
  // While an event runs, the backend already holds the current session's spec as the race
  // config (also used by a START pressed on the CU): show it read-only, start without a body.
  const session = race.session ?? null
  const cfg = effectiveRaceConfig(race, settings?.race, override)

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    void audioPlayer.unlock()
    await guarded(fn)
    setBusy(false)
  }

  let body
  if ((race.phase === 'running' || race.phase === 'paused') && !race.free_run) {
    const paused = race.phase === 'paused'
    const reason = race.pause_reason ?? 'pace_car'
    const pace = race.pace_car_out || (paused && reason === 'pace_car')
    const swap = (
      <button
        type="button"
        data-testid="pace-swap"
        title={t('rc.pace_swap_title')}
        disabled={busy}
        className="text-sm text-dim underline decoration-dotted underline-offset-4 hover:text-ink"
        onClick={() => void run(api.swapPaceCar)}
      >
        {t('rc.pace_swap')}
      </button>
    )
    body = (
      <>
        <RaceClock race={race} />
        <div className={`flex min-w-0 flex-1 flex-col justify-center ${paused ? 'basis-48' : 'basis-0'}`} role="status">
          {paused && (
            <>
              <span className="text-2xl font-black leading-tight text-amber" data-testid="pause-reason">
                {t(`rc.paused.${reason}`)}
              </span>
              <span className="text-dim">{t(`rc.paused.${reason}_hint`)}</span>
            </>
          )}
        </div>
        <div className="ml-auto flex max-[599px]:w-full max-[599px]:gap-3">
          {(!paused || reason === 'pace_car') && (
            <div className="flex flex-col items-center gap-1 max-[599px]:flex-1 min-[600px]:justify-center">
              {paused ? (
                <button
                  type="button"
                  data-testid="resume"
                  className={`${primary} w-full bg-go text-black`}
                  disabled={busy}
                  onClick={() => void run(api.paceCar)}
                >
                  {t('rc.resume')}
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="pace-car"
                  className="big-action rounded-lg bg-amber px-6 text-xl font-black uppercase leading-tight tracking-wide text-black disabled:opacity-40 max-[599px]:w-full max-[599px]:px-2"
                  disabled={busy}
                  onClick={() => void run(api.paceCar)}
                >
                  {t(pace ? 'rc.pace_car_in' : 'rc.pace_car')}
                </button>
              )}
              {swap}
            </div>
          )}
          <div className="flex max-[599px]:flex-1 min-[600px]:items-center min-[600px]:ml-4 min-[600px]:border-l min-[600px]:border-line min-[600px]:pl-6">
            <ConfirmButton
              testId="stop"
              label={t('rc.stop')}
              confirmLabel={t('rc.stop_confirm')}
              className="big-action w-40 rounded-lg border-2 border-signal px-3 text-xl font-black uppercase leading-tight tracking-wide text-signal disabled:opacity-40 max-[599px]:w-full"
              armedClass="bg-signal !text-base text-white"
              disabled={busy}
              onConfirm={() => void run(api.stopRace)}
            />
          </div>
        </div>
      </>
    )
  } else if (race.phase === 'finished') {
    const free = wasFreeRun({ race, settings })
    body = (
      <>
        <RaceClock race={race} />
        <p className="min-w-0 flex-1 basis-48 self-center text-dim" data-testid="still-drive">
          {t('rc.still_drive')}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {!resultOpen && race.cars.some((c) => c.position !== null) && (
            <button
              type="button"
              data-testid="show-result"
              className={secondary}
              onClick={() => useStore.getState().setResultOpen(true)}
            >
              {t('rc.show_result')}
            </button>
          )}
          <WhoButton className={secondary} />
          <button type="button" data-testid="new-race" className={secondary} disabled={busy} onClick={() => void run(api.resetRace)}>
            {t('rc.new_race')}
          </button>
        </div>
        <button
          type="button"
          data-testid="rematch"
          className={`${primary} self-center bg-go text-black`}
          disabled={busy || !connected}
          onClick={() => void run(rematch)}
        >
          {t(free ? 'rc.free.again' : 'rc.rematch')}
        </button>
      </>
    )
  } else {
    const starting = race.phase === 'starting'
    const free = !session && mode === 'free'
    body = (
      <>
        {session ? (
          <SessionSpec session={session} cfg={cfg} />
        ) : (
          <RacePicker mode={mode} cfg={cfg} disabled={!canEditRaceConfig(race)} />
        )}
        <WhoButton className={`${secondary} max-[599px]:w-full min-[1200px]:w-28 min-[600px]:max-[1199px]:flex-1`} />
        {free || race.free_run ? (
          <div className="flex flex-1 basis-44 flex-col items-start justify-center gap-1">
            {race.free_run ? (
              <span className="flex items-baseline gap-3" role="status">
                <span className="font-black text-go">{t('rc.free.running')}</span>
                <span className="num text-xl">{formatClock(race.race_time_ms)}</span>
              </span>
            ) : (
              <span role="status" className="leading-snug">
                <span className="block text-lg font-black text-go">{t('rc.free.ready')}</span>
                <span className="text-sm text-dim">{t('rc.free.ready_hint')}</span>
              </span>
            )}
            {race.free_run && (
              <button type="button" data-testid="end-free" className={secondary} disabled={busy} onClick={() => void run(api.stopRace)}>
                {t('rc.free.end')}
              </button>
            )}
          </div>
        ) : null}
        {!free && (
          <button
            type="button"
            data-testid="start"
            className={`${primary} bg-go text-black min-[1200px]:w-44 ${starting ? '!text-xl' : '!text-3xl'}`}
            disabled={busy || !connected || (starting && !race.start_aborted)}
            onClick={() => void run(startRace)}
          >
            {t(starting ? (race.start_aborted ? 'rc.start_again' : 'rc.starting') : 'rc.start')}
          </button>
        )}
      </>
    )
  }

  return (
    <section
      data-phase={race.phase}
      className={`flex flex-wrap items-stretch gap-x-4 gap-y-3 rounded-lg border bg-panel p-3 min-[1200px]:min-h-[7.25rem] min-[1200px]:flex-nowrap ${
        race.phase === 'starting' ? 'border-signal' : race.phase === 'paused' ? 'border-amber' : 'border-line'
      }`}
      aria-label={t('controls.title')}
    >
      {body}
    </section>
  )
}
