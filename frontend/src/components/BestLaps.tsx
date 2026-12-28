import { useEffect, useState } from 'react'
import { useFormat, useT } from '../i18n/useT'
import { api } from '../lib/api'
import { apiErrorMessage } from '../lib/errors'
import { formatDateTime } from '../lib/format'
import { useStore } from '../lib/store'
import type { BestLapEntry } from '../lib/types'

/** The best laps of a layout; loaded again whenever a car sets a new best lap in the race. */
export function useBestLaps(layout: string | undefined) {
  const t = useT()
  const [laps, setLaps] = useState<BestLapEntry[]>([])
  const [error, setError] = useState<string | null>(null)
  // A driver change matters too: a slower lap can still be the new driver's best.
  const bests = useStore((s) =>
    s.race.cars.map((c) => `${c.address}:${c.driver_id ?? ''}:${c.driver_id ? c.laps : c.best_lap_ms}`).join(),
  )
  useEffect(() => {
    if (!layout) return
    let live = true
    api.bestLaps(layout).then(
      (r) => {
        if (!live) return
        setLaps(r.laps)
        setError(null)
      },
      (e) => live && setError(apiErrorMessage(e, t)),
    )
    return () => {
      live = false
    }
  }, [layout, bests, t])
  return { laps, error }
}

/** Ranking of the drivers by their best lap; `full` adds the gap and the date. */
export function BestLapsTable({ laps, full = false }: { laps: BestLapEntry[]; full?: boolean }) {
  const t = useT()
  const f = useFormat()
  if (laps.length === 0) return <p className="text-dim">{t('bestlaps.empty')}</p>
  const pad = full ? 'p-2' : 'px-1 py-0.5'
  return (
    <table className="w-full text-left">
      <thead className={full ? 'text-xs uppercase tracking-widest text-dim' : 'sr-only'}>
        <tr>
          <th className={pad}>{t('leaderboard.pos')}</th>
          <th className={pad}>{t('bestlaps.driver')}</th>
          <th className={`${pad} text-right`}>{t('records.time')}</th>
          <th className={`${pad} text-right`}>{t('bestlaps.gap')}</th>
          {full && <th className={pad}>{t('records.date')}</th>}
        </tr>
      </thead>
      <tbody>
        {laps.map((l, i) => (
          <tr key={l.driver_id ?? `car-${l.address}`} className="border-t border-line" data-testid="best-lap-row">
            <td className={`num w-8 ${pad} text-dim`}>{i + 1}</td>
            <td className={`${pad} font-semibold`}>{l.name}</td>
            <td className={`num ${pad} text-right ${i === 0 ? 'text-gold' : ''}`}>{f.lap(l.lap_ms)}</td>
            <td className={`num ${pad} text-right text-dim`}>
              {i === 0 ? '–' : `+${f.lap(l.lap_ms - laps[0].lap_ms)}`}
            </td>
            {full && <td className={pad}>{formatDateTime(l.raced_at, f.lang)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Dashboard tab: all drivers' best laps on the current layout, across races. */
export function BestLapsPanel() {
  const layout = useStore((s) => s.settings?.track.layout)
  const { laps, error } = useBestLaps(layout)
  return (
    <div data-testid="best-laps-panel" className="h-full overflow-auto">
      {error ? <p role="alert" className="text-signal">{error}</p> : <BestLapsTable laps={laps} />}
    </div>
  )
}
