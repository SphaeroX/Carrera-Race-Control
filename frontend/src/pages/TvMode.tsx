import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { TrackMap } from '../components/TrackMap'
import { TvAlerts } from '../components/tv/TvAlerts'
import { TvBannerStage } from '../components/tv/TvBannerStage'
import { TvCaption, TvStandby, TvStartLights, useCaption } from '../components/tv/TvOverlays'
import { Roll, TvTower } from '../components/tv/TvTower'
import { useBanners } from '../components/tv/useBanners'
import { useT } from '../i18n/useT'
import { api } from '../lib/api'
import { audioPlayer } from '../lib/audio'
import { deriveDriverCodes } from '../lib/driverCodes'
import { formatClock } from '../lib/format'
import { loadEffects, saveEffects, useReducedMotion } from '../lib/motion'
import { soundWindow } from '../lib/soundWindow'
import { useStore } from '../lib/store'
import { shortcutFor } from '../lib/useShortcuts'
import { clockTone, isFinalLap, useGapMode } from '../lib/tvTiming'
import type { RaceState } from '../lib/types'
import './tv.css'

/** Lap the race is in; null where the cars are not racing for laps (practice, qualifying). */
function raceLap(race: RaceState): number | null {
  if (race.config.mode === 'practice' || race.session?.kind === 'qualifying') return null
  const lap = Math.max(0, ...race.cars.map((c) => c.laps)) + 1
  return race.config.mode === 'laps' ? Math.min(lap, race.config.target_laps) : lap
}

/** Centre of the top bar: lap counter and the race / countdown clock, or what replaces them. */
function TopCentre({ race }: { race: RaceState }) {
  const t = useT()
  if (race.phase === 'idle') return <div className="tv-centre" />
  const finished = race.phase === 'finished'
  const timed = race.config.mode === 'timed' && race.remaining_ms !== null && !finished
  const lap = finished ? null : raceLap(race)
  const flag = race.finishing && !finished
  const lapText =
    lap === null
      ? null
      : race.config.mode === 'laps'
        ? t('tv.lap', { lap, total: race.config.target_laps })
        : t('tv.lap_free', { lap })
  const last = isFinalLap(race)
  return (
    <div className="tv-centre">
      {flag ? (
        <div className="tv-lap" data-state="flag" data-testid="tv-lap">{t(timed ? 'tv.time_up' : 'tv.finish_line')}</div>
      ) : (
        lapText !== null && (
          <div className="tv-lap" data-state={last ? 'last' : 'normal'} data-testid="tv-lap">
            <Roll text={last ? t('tv.banner.final_lap') : lapText} />
          </div>
        )
      )}
      {!(flag && timed) && (
        <div className="tv-clock" data-testid="tv-clock" data-tone={clockTone(race)}>
          <small>{t(timed ? 'tv.timed_left' : finished ? 'tv.final_time' : 'tv.elapsed')}</small>
          {formatClock(timed ? race.remaining_ms : race.race_time_ms)}
        </div>
      )}
    </div>
  )
}

/** Label of the phase chip: says why the screen is not simply "running". */
function PhaseChip({ race }: { race: RaceState }) {
  const t = useT()
  const key =
    race.phase === 'paused'
      ? 'tv.phase.paused'
      : race.phase === 'finished' && race.aborted
        ? 'tv.phase.aborted'
        : race.phase === 'running' && race.finishing
          ? 'tv.phase.finishing'
          : (`phase.${race.phase}` as const)
  return <span className="tv-phase" data-phase={race.phase} data-testid="tv-phase">{t(key)}</span>
}

/** True when a map of the current layout is saved. Asked again for every race: it may be drawn meanwhile. */
function useHasMap(layout: string, raceId: number | null): boolean {
  const [known, setKnown] = useState<{ layout: string; found: boolean } | null>(null)
  useEffect(() => {
    let open = true
    api.findLayout(layout).then(
      (l) => open && setKnown({ layout, found: l !== null }),
      () => open && setKnown({ layout, found: false }),
    )
    return () => {
      open = false
    }
  }, [layout, raceId])
  return known?.layout === layout && known.found
}

/** Unlocks audio on the first input and makes this the window that plays. True while the browser blocks audio. */
function useTvSound(): boolean {
  const suspended = useSyncExternalStore(
    (cb) => audioPlayer.subscribe(cb),
    () => audioPlayer.suspended,
  )
  useEffect(() => {
    soundWindow.setTv(true)
    audioPlayer.context() // created now, so a blocked state is known before the first sound
    const unlock = () => void audioPlayer.unlock()
    // The hint asks for any key: that press must not also start a race or leave this page. Only
    // the first one, or the shortcuts would be dead where the sound stays blocked.
    let asked = false
    const key = (e: KeyboardEvent) => {
      const silent = audioPlayer.suspended && soundWindow.on && !useStore.getState().muted
      if (silent && !asked && !e.ctrlKey && !e.altKey && !e.metaKey && shortcutFor(e)) {
        asked = true
        e.preventDefault() // the shortcuts skip a key that is already used
      }
      unlock()
    }
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', key, true)
    return () => {
      soundWindow.setTv(false)
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', key, true)
    }
  }, [])
  return suspended
}

/** Time without input after which the on-screen controls fade out. */
export const CONTROLS_HIDE_MS = 3000

/** True after mouse / key / focus activity; false after CONTROLS_HIDE_MS of calm, never while focus is inside `guard`. */
function useActivity(guard: RefObject<HTMLElement | null>): boolean {
  const [active, setActive] = useState(true)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const arm = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (guard.current?.contains(document.activeElement)) arm()
        else setActive(false)
      }, CONTROLS_HIDE_MS)
    }
    const wake = () => {
      setActive(true)
      arm()
    }
    const events = ['mousemove', 'pointerdown', 'keydown', 'focusin'] as const
    events.forEach((e) => window.addEventListener(e, wake))
    arm()
    return () => {
      events.forEach((e) => window.removeEventListener(e, wake))
      clearTimeout(timer)
    }
  }, [guard])
  return active
}

export function TvMode() {
  const t = useT()
  const race = useStore((s) => s.race)
  const muted = useStore((s) => s.muted)
  const settingsCars = useStore((s) => s.settings?.cars)
  const caption = useCaption()
  const hasMap = useHasMap(race.layout, race.race_id)
  const blocked = useTvSound()
  const soundHere = useSyncExternalStore(
    (cb) => soundWindow.subscribe(cb),
    () => soundWindow.on,
  )
  const reduced = useReducedMotion()
  const [effects, setEffects] = useState(loadEffects)
  const mode = useGapMode()
  const controlsRef = useRef<HTMLDivElement>(null)
  const active = useActivity(controlsRef)

  // Codes depend on names only, so they stay stable for the whole race.
  const codes = useMemo(
    () =>
      deriveDriverCodes(
        race.cars.map((c) => ({
          address: c.address,
          name: c.driver_name || c.name,
          nickname: c.driver_name ? null : (settingsCars?.find((s) => s.address === c.address)?.nickname ?? null),
        })),
      ),
    [race.cars, settingsCars],
  )
  const banner = useBanners()

  const fullscreen = () => {
    void document.documentElement.requestFullscreen?.().catch(() => undefined)
  }
  const toggleEffects = () => {
    saveEffects(!effects)
    setEffects(!effects)
  }
  const idle = race.phase === 'idle'
  const silent = blocked && soundHere && !muted

  return (
    <div className="tv-root" data-testid="tv-mode" data-motion={reduced ? 'reduced' : 'full'} data-phase={race.phase} data-active={active}>
      <header className="tv-top">
        <div className="tv-top-left">
          {/* The hint needs the room of the LIVE chip and the mode while it shows. */}
          {!(silent && !idle) && <span className="tv-live"><i />{t('tv.live')}</span>}
          {silent && !idle && <span className="tv-silent" data-testid="tv-sound-hint">{t('tv.sound.hint')}</span>}
          <div className="tv-what">
            {!(silent && !idle) && <span className="tv-mode">{t(race.free_run ? 'phase.free_run' : `mode.${race.config.mode}`)}</span>}
            {race.session && (
              <span className="tv-session" data-testid="tv-session">
                <span>{race.session.name.trim() || t(`ev.kind.${race.session.kind}`)}</span>
                <b>{race.session.index + 1}/{race.session.total}</b>
              </span>
            )}
          </div>
        </div>
        <TopCentre race={race} />
        <div className="tv-top-right">
          <div className="tv-controls" ref={controlsRef} data-active={active} data-testid="tv-controls">
            <button className="tv-btn" aria-pressed={effects} onClick={toggleEffects} data-testid="tv-effects">
              {t('tv.effects')}
            </button>
            <button
              className="tv-btn"
              aria-pressed={soundHere}
              title={t('tv.sound.here_title')}
              onClick={() => soundWindow.setOn(!soundHere)}
              data-testid="tv-sound-here"
            >
              {t('tv.sound.here')}
            </button>
            <button className="tv-btn" onClick={fullscreen}>{t('tv.fullscreen')}</button>
            <a className="tv-btn" href="#/">{t('tv.exit')}</a>
          </div>
          <PhaseChip race={race} />
        </div>
      </header>

      <TvAlerts race={race} />

      <main className="tv-main" data-map={hasMap}>
        <TvTower race={race} codes={codes} mode={mode} reduced={reduced} wide={!hasMap} />
        {hasMap && (
          <div className="tv-map" aria-label={t('tv.map')} data-testid="tv-map">
            <TrackMap />
          </div>
        )}
      </main>

      {idle && <TvStandby race={race} silent={silent} />}
      <TvBannerStage view={banner} reduced={reduced} />
      <TvCaption line={idle ? null : caption} muted={muted} reduced={reduced} covered={banner !== null} />
      <TvStartLights race={race} />
      {effects && <div className="tv-fx" data-testid="tv-fx" aria-hidden />}
    </div>
  )
}
