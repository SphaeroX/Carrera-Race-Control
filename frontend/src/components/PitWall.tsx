import { useState } from 'react'
import { useT } from '../i18n/useT'
import { openIncidents } from '../lib/incidents'
import { liveCars } from '../lib/liveCars'
import { useStore } from '../lib/store'
import { ConnectCard, LinkLostBanner } from './ConnectionBar'
import { SessionBar } from './event/SessionBar'
import { FirstRunGuide } from './FirstRunGuide'
import { Leaderboard } from './Leaderboard'
import { MarshalPanel } from './MarshalPanel'
import { Modal } from './Modal'
import { RaceControls } from './RaceControls'
import { RaceResult } from './RaceResult'
import { StartOverlay } from './StartLights'
import { TrackMap } from './TrackMap'

/** Number of commentary lines shown on the pit wall. */
export const PIT_COMMENTARY_LINES = 3

/**
 * Phone layout: race control, leaderboard (or the result) and the latest commentary in one
 * column; the live map opens on tap. `onFull` switches to the full dashboard for this visit.
 */
export function PitWall({ onFull }: { onFull: () => void }) {
  const t = useT()
  const race = useStore((s) => s.race)
  const connected = useStore((s) => s.connection.status === 'connected')
  const resultOpen = useStore((s) => s.resultOpen)
  const lines = useStore((s) => s.commentary)
  const [map, setMap] = useState(false)
  const latest = lines.slice(-PIT_COMMENTARY_LINES).reverse()
  const { shown, absent } = liveCars(race)
  // The marshal panel sits at the bottom of the screen: leave room to scroll past it.
  const off = openIncidents(race.cars).length > 0

  return (
    <div data-testid="pit-wall" className={`flex flex-col gap-3 p-3 ${off ? 'pb-48' : ''}`}>
      <FirstRunGuide />
      <LinkLostBanner />
      <SessionBar />
      {!connected && race.phase === 'idle' && <ConnectCard />}
      <RaceControls />

      {resultOpen && race.phase === 'finished' ? (
        <RaceResult />
      ) : (
        <section
          className="min-w-0 rounded-lg border border-line bg-panel-2/40 p-2"
          aria-label={t('leaderboard.title')}
        >
          <Leaderboard
            cars={shown}
            absent={absent}
            bestLap={race.best_lap}
            trackRecord={race.track_record}
            fuelMode={race.fuel_mode}
            reportable={race.phase === 'running' || race.phase === 'paused'}
            over={race.phase === 'finished'}
            compact
          />
        </section>
      )}

      <section className="rounded-lg border border-line bg-panel p-3" aria-label={t('pit.latest')}>
        <h2 className="mb-2 font-bold text-dim">{t('pit.latest')}</h2>
        {latest.length === 0 ? (
          <p className="text-dim">{t('commentary.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {latest.map((l) => (
              <li
                key={l.id}
                data-testid="pit-commentary-line"
                className={`rounded border-l-4 bg-panel-2 px-3 py-2 ${l.priority === 'high' ? 'border-l-signal' : l.priority === 'normal' ? 'border-l-amber' : 'border-l-line'}`}
              >
                {l.text}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          data-testid="pit-map"
          className="min-h-11 rounded-md border border-line bg-panel-2 px-4 font-bold hover:border-amber"
          onClick={() => setMap(true)}
        >
          {t('pit.show_map')}
        </button>
        <button
          type="button"
          data-testid="pit-full"
          className="min-h-11 rounded-md border border-line bg-panel-2 px-4 text-sm font-bold leading-tight text-dim hover:text-ink"
          onClick={onFull}
        >
          {t('pit.full_dashboard')}
        </button>
      </div>

      <StartOverlay className="fixed inset-0 z-40 rounded-none" />
      <MarshalPanel />

      {map && (
        <Modal label={t('map.title')} onClose={() => setMap(false)} width="max-w-xl">
          <TrackMap className="flex min-h-64 flex-col" />
          <button
            type="button"
            className="mt-3 min-h-11 self-end rounded-md border border-line px-5 font-bold uppercase"
            onClick={() => setMap(false)}
          >
            {t('pit.close_map')}
          </button>
        </Modal>
      )}
    </div>
  )
}
