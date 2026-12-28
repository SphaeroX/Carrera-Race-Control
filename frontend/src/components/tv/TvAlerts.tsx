import type { ReactNode } from 'react'
import { useT } from '../../i18n/useT'
import { incidentPlace, incidentSector, openIncidents } from '../../lib/incidents'
import { flagTaker } from '../../lib/tvTiming'
import type { RaceState } from '../../lib/types'

function Bar({ kind, title, children }: { kind: 'pause' | 'incident' | 'finishing'; title: string; children?: ReactNode }) {
  return (
    <div className="tv-alert" data-testid="tv-alert" data-kind={kind} role="status">
      <span className="tv-alert-title">{title}</span>
      {children && <span className="tv-alert-sub">{children}</span>}
    </div>
  )
}

/**
 * Full-width bars under the header for what everybody at the track must know right now. They
 * stay as long as the state lasts, unlike the banners.
 */
export function TvAlerts({ race }: { race: RaceState }) {
  const t = useT()
  if (race.phase !== 'running' && race.phase !== 'paused') return null
  const off = openIncidents(race.cars)
  const reason = race.pause_reason
  const first = flagTaker(race)
  return (
    <div className="tv-alerts">
      {race.phase === 'paused' && (
        <Bar
          kind="pause"
          title={reason === 'pace_car' ? t('tv.banner.pace_car') : t(reason ? `tv.alert.${reason}` : 'tv.alert.paused')}
        >
          {reason && t(`tv.alert.${reason}_sub`)}
        </Bar>
      )}
      {off.length > 0 && (
        <div className="tv-alert" data-testid="tv-alert" data-kind="incident" role="status">
          {off.map((c) => (
            <span key={c.address} className="tv-alert-title" style={{ ['--car' as string]: c.color }}>
              <i className="tv-alert-car" aria-hidden />
              {t('tv.alert.off', { name: c.driver_name || c.name })}
              {c.incident && incidentSector(c.incident, race.num_sectors) !== null && (
                <small>{incidentPlace(c.incident, race.num_sectors, t)}</small>
              )}
            </span>
          ))}
          {off.length === 1 && <span className="tv-alert-sub">{t('tv.alert.off_sub')}</span>}
        </div>
      )}
      {race.finishing && (
        <Bar
          kind="finishing"
          title={
            race.config.mode !== 'laps'
              ? t('tv.finishing.timed')
              : first
                ? t('tv.finishing.laps', { name: first.driver_name || first.name })
                : t('tv.banner.chequered')
          }
        >
          {t('tv.finishing.sub')}
        </Bar>
      )}
    </div>
  )
}
