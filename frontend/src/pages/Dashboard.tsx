import { useState } from 'react'
import { Collapsible } from '../components/Collapsible'
import { PitWall } from '../components/PitWall'
import { CommentaryFeed } from '../components/CommentaryFeed'
import { ConnectCard, LinkLostBanner } from '../components/ConnectionBar'
import { EventLog } from '../components/EventLog'
import { FirstRunGuide } from '../components/FirstRunGuide'
import { ChartPanel } from '../components/ChartPanel'
import { Leaderboard } from '../components/Leaderboard'
import { MarshalPanel } from '../components/MarshalPanel'
import { TrackMap } from '../components/TrackMap'
import { TrackRecordPanel } from '../components/TrackRecordPanel'
import { RaceControls } from '../components/RaceControls'
import { RaceResult } from '../components/RaceResult'
import { SessionBar } from '../components/event/SessionBar'
import { StartOverlay } from '../components/StartLights'
import { useT } from '../i18n/useT'
import { isTouchLayout, useLayout } from '../lib/layout'
import { liveCars } from '../lib/liveCars'
import { useStore } from '../lib/store'
import { useTrackLayout } from '../lib/useTrackLayout'

/** A grid cell that may scroll inside itself at the full-viewport size, never the page. */
const CELL = 'min-h-0 min-w-0'

/**
 * Control panel. From 1200 px wide the whole dashboard is one full-viewport CSS grid (three
 * bands: race control / leaderboard and map / chart, commentary and logs) and the page
 * never scrolls; individual panels scroll inside themselves. Ultrawide screens spread the same
 * panels over four columns (see index.css), tablets get a stacked layout with collapsible
 * panels and phones the pit wall (lib/layout.ts).
 *
 * The middle band holds what matters at the moment: the connection steps without a track, the
 * result after the finish, the leaderboard otherwise. The start lights lie on top of it, so
 * nothing below race control ever moves.
 */
export function Dashboard() {
  const t = useT()
  const race = useStore((s) => s.race)
  const connected = useStore((s) => s.connection.status === 'connected')
  const resultOpen = useStore((s) => s.resultOpen)
  const layout = useLayout()
  const map = useTrackLayout(race.layout)
  const [fullOnPhone, setFullOnPhone] = useState(false)

  if (layout === 'phone' && !fullOnPhone) return <PitWall onFull={() => setFullOnPhone(true)} />

  const { shown, absent } = liveCars(race)
  const card = !connected && race.phase === 'idle'
  const result = resultOpen && race.phase === 'finished'
  // Without a drawing the leaderboard takes the room; a slim line under it invites to draw one.
  const showMap = map.kind !== 'missing' && !result

  return (
    <div
      data-testid="dashboard"
      className="dash relative flex flex-col gap-3 p-3 min-[1200px]:grid min-[1200px]:h-full min-[1200px]:grid-cols-[minmax(0,1fr)] min-[1200px]:grid-rows-[auto_minmax(0,1.45fr)_minmax(0,1fr)] min-[1200px]:overflow-hidden min-[1200px]:gap-2"
    >
      {/* band 1: what is special right now (guide, lost link, event session), then race control */}
      <div className="dash-band-top flex min-w-0 flex-col gap-2 min-[1200px]:col-start-1 min-[1200px]:row-start-1" data-testid="dashboard-top">
        <FirstRunGuide />
        <LinkLostBanner />
        <SessionBar />
        <RaceControls />
      </div>

      {/* band 2: leaderboard (with sectors) and the live map, or the result */}
      <div
        className={`dash-band grid gap-2 min-[1200px]:col-start-1 min-[1200px]:row-start-2 min-[1200px]:min-h-0 ${
          showMap
            ? 'min-[900px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] min-[1200px]:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]'
            : ''
        }`}
      >
        {result ? (
          <RaceResult className="dash-wide" />
        ) : card ? (
          <ConnectCard className={`${showMap ? 'dash-leader' : 'dash-wide'} ${CELL} overflow-auto`} />
        ) : (
          <section
            className={`${showMap ? 'dash-leader' : 'dash-wide'} ${CELL} flex flex-col gap-2 rounded-lg border border-line bg-panel-2/40 p-2`}
            aria-label={t('leaderboard.title')}
          >
            <div className="min-h-0 flex-1">
              <Leaderboard
                cars={shown}
                absent={absent}
                bestLap={race.best_lap}
                trackRecord={race.track_record}
                fuelMode={race.fuel_mode}
                editable
                reportable={race.phase === 'running' || race.phase === 'paused'}
                over={race.phase === 'finished'}
                fill={!isTouchLayout(layout)}
                numSectors={race.num_sectors}
                bestSectors={race.best_sectors}
              />
            </div>
            {!showMap && race.phase === 'idle' && (
              <p className="flex shrink-0 items-center gap-3 px-2 text-sm text-dim" data-testid="map-invite">
                {t('rc.map.invite')}
                <a href="#/track" className="flex items-center font-bold text-ink underline underline-offset-4 hover:text-amber touch:min-h-11">
                  {t('map.draw')}
                </a>
              </p>
            )}
          </section>
        )}
        {showMap && (
          <TrackMap className="dash-map flex min-h-72 min-[1200px]:h-full min-[1200px]:min-h-0 flex-col overflow-hidden !p-3 [&>svg]:min-h-0 [&>svg]:flex-1" />
        )}
      </div>

      {/* the start lights over band 2 (and over the screen where the page scrolls) */}
      <StartOverlay className="dash-lights z-20 max-[1199px]:fixed max-[1199px]:inset-0 max-[1199px]:z-40 max-[1199px]:rounded-none min-[1200px]:col-start-1 min-[1200px]:row-start-2" />

      {/* band 3: lap chart, commentary, record and event log */}
      <div className="dash-band grid gap-2 min-[900px]:grid-cols-2 min-[1200px]:col-start-1 min-[1200px]:row-start-3 min-[1200px]:min-h-0 min-[1200px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1.1fr)_minmax(0,0.8fr)]">
        <Collapsible title={t('chart.title')} testId="collapse-chart">
          <ChartPanel race={race} className="dash-chart h-72 min-[1200px]:h-auto" />
        </Collapsible>
        <Collapsible title={t('commentary.title')} testId="collapse-commentary">
          <div className={`dash-comm ${CELL} min-h-72 min-[1200px]:min-h-0`}>
            <CommentaryFeed fill />
          </div>
        </Collapsible>
        <Collapsible title={t('events.title')} testId="collapse-events">
          <div className={`dash-log ${CELL} flex flex-col gap-2`}>
            <TrackRecordPanel />
            <div className="min-h-60 flex-1 min-[1200px]:min-h-0">
              <EventLog fill />
            </div>
          </div>
        </Collapsible>
      </div>

      <MarshalPanel />
    </div>
  )
}
