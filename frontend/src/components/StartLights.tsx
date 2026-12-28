import { useEffect, useState } from 'react'
import { useT } from '../i18n/useT'
import { api } from '../lib/api'
import { audioPlayer } from '../lib/audio'
import { guarded } from '../lib/errors'
import { startRace } from '../lib/raceActions'
import { useStore } from '../lib/store'
import { useCuWait } from '../lib/useCuWait'

/**
 * CU start sequence (Status.start): 1 = prepare, 2..6 = lights 1..5 on,
 * 7 = go (green), 8/9 = false start, 0 = lights off.
 */
export function StartLights({ light, falseStart = false }: { light: number; falseStart?: boolean }) {
  const lit = light >= 2 && light <= 6 ? light - 1 : 0
  const go = light === 7
  const bad = falseStart || light === 8 || light === 9
  return (
    <div
      className="flex gap-[3%] rounded-2xl border border-line bg-black px-[4%] py-3"
      data-testid="start-lights"
      data-light={light}
    >
      {[1, 2, 3, 4, 5].map((i) => {
        const color = go ? 'bg-go shadow-[0_0_40px_#30d158]' : 'bg-signal shadow-[0_0_40px_#ff3b30]'
        return (
          <span
            key={i}
            className={`aspect-square ${bad ? 'w-[clamp(2.5rem,7vmin,5rem)]' : 'w-[clamp(2.5rem,11vmin,8rem)]'} rounded-full ${
              go || bad || i <= lit ? color : 'bg-[#2a1210]'
            } ${bad ? 'animate-pulse' : ''}`}
          />
        )
      })}
    </div>
  )
}

const GO_MS = 1500

/** True for a moment after the lights went green. */
function useJustStarted(): boolean {
  const [go, setGo] = useState(false)
  useEffect(() => {
    let id: ReturnType<typeof setTimeout> | undefined
    const stop = useStore.subscribe((s, prev) => {
      if (prev.race.phase !== 'starting' || s.race.phase !== 'running') return
      setGo(true)
      clearTimeout(id)
      id = setTimeout(() => setGo(false), GO_MS)
    })
    return () => {
      stop()
      clearTimeout(id)
    }
  }, [])
  return go
}

const btn = 'primary-action rounded-lg px-8 text-2xl font-black uppercase tracking-wide disabled:opacity-40'

/** The start sequence as a large overlay: the dashboard below keeps its place. */
export function StartOverlay({ className }: { className: string }) {
  const t = useT()
  const race = useStore((s) => s.race)
  const go = useJustStarted()
  const cuWait = useCuWait(race)
  const [busy, setBusy] = useState(false)
  const starting = race.phase === 'starting'
  if (!starting && !(go && race.phase === 'running')) return null

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    void audioPlayer.unlock()
    await guarded(fn)
    setBusy(false)
  }
  const light = starting ? race.start_light : 7
  const jumped = starting && (race.start_aborted || light === 8 || light === 9)
  const who = race.cars.find((c) => c.address === race.jumped_address)
  const armed = light <= 1
  const word = jumped
    ? t('lights.false_start')
    : light === 7
      ? t('lights.go')
      : t(armed ? 'rc.lights.armed' : 'rc.lights.wait')
  return (
    <section
      role="status"
      data-testid="start-overlay"
      data-jumped={jumped}
      className={`flex flex-col items-center justify-center gap-4 rounded-lg bg-track/90 p-4 text-center backdrop-blur-sm ${className}`}
    >
      <StartLights light={light} falseStart={jumped} />
      <p
        className={`text-4xl font-black uppercase leading-none tracking-wide ${
          jumped ? 'text-signal min-[1200px]:text-5xl' : light === 7 ? 'text-go min-[1200px]:text-6xl' : 'min-[1200px]:text-6xl'
        }`}
      >
        {word}
      </p>
      {cuWait && (
        <p className="text-2xl font-bold text-amber" data-testid="press-start">
          {t('rc.lights.press_start')}
        </p>
      )}
      {jumped && (
        <div className="flex flex-col gap-1">
          <p className="text-2xl font-bold" data-testid="jumped-by">
            {who
              ? t('rc.lights.jumped', { name: who.driver_name || who.name })
              : t('rc.lights.jumped_unknown')}
          </p>
          <p className="text-dim">{t('rc.lights.jumped_hint')}</p>
        </div>
      )}
      {starting && (
        <div className="flex flex-wrap items-center justify-center gap-3">
          {jumped && (
            <button
              type="button"
              autoFocus
              data-testid="start-again"
              disabled={busy}
              className={`${btn} bg-go text-black`}
              onClick={() => void run(startRace)}
            >
              {t('rc.start_again')}
            </button>
          )}
          <button
            type="button"
            data-testid="start-cancel"
            disabled={busy}
            className="min-h-12 rounded-lg border border-line bg-panel-2 px-5 font-bold uppercase tracking-wide hover:border-signal disabled:opacity-40"
            onClick={() => void run(() => api.stopRace())}
          >
            {t('rc.start_cancel')}
          </button>
        </div>
      )}
    </section>
  )
}
