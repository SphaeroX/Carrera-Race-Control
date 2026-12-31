import { lazy, Suspense, useEffect, useState } from 'react'
import { useFormat, useT } from '../i18n/useT'
import { FIXED_MAX_MS, FIXED_MIN_MS, loadChartPrefs, saveChartPrefs } from '../lib/chartPrefs'
import { averageLapMs, REFERENCES, type Trace } from '../lib/raceTrace'
import { NumField } from './NumField'

const RacePlotChart = lazy(() => import('./RacePlotChart'))

/** Race plot with the choice of its reference: average lap, a fixed lap time or the leader. */
export function RacePlot({ traces, height = '100%', endLabels }: { traces: Trace[]; height?: number | string; endLabels?: boolean }) {
  const t = useT()
  const f = useFormat()
  const [prefs, setPrefs] = useState(loadChartPrefs)
  const { reference } = prefs
  const average = averageLapMs(traces)
  const roundAverage = average === null ? null : Math.min(FIXED_MAX_MS, Math.max(FIXED_MIN_MS, Math.round(average / 100) * 100))
  const { fixedMs } = prefs
  // The first time, the fixed lap takes the average of that moment and stays there.
  if (reference === 'fixed' && fixedMs === null && roundAverage !== null) {
    setPrefs({ ...prefs, fixedMs: roundAverage })
  }
  useEffect(() => saveChartPrefs({ reference, fixedMs }), [reference, fixedMs])

  return (
    <div className="flex flex-col" style={{ height }} data-testid="race-plot">
      <div className="flex shrink-0 flex-wrap items-center gap-1 text-sm">
        <div role="group" aria-label={t('race_plot.ref')} className="flex flex-wrap gap-1">
          {REFERENCES.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={reference === r}
              data-testid={`race-plot-ref-${r}`}
              className={`rounded-md border px-2 py-0.5 ${reference === r ? 'border-amber text-ink' : 'border-line text-dim'}`}
              onClick={() => setPrefs((p) => ({ ...p, reference: r }))}
            >
              {t(`race_plot.ref.${r}`)}
            </button>
          ))}
        </div>
        {reference === 'average' && average !== null && (
          <span className="num text-dim" data-testid="race-plot-average">{f.lap(average)} s</span>
        )}
        {reference === 'fixed' && fixedMs !== null && (
          <NumField
            inline
            label={t('race_plot.fixed_s')}
            testId="race-plot-fixed"
            value={fixedMs / 1000}
            min={FIXED_MIN_MS / 1000}
            max={FIXED_MAX_MS / 1000}
            step={0.1}
            integer={false}
            onChange={(s) => setPrefs((p) => ({ ...p, fixedMs: Math.round(s * 1000) }))}
          />
        )}
      </div>
      <div className="min-h-0 flex-1">
        {average === null ? (
          <p className="p-6 text-dim">{t('race_plot.empty')}</p>
        ) : (
          <Suspense fallback={<p className="p-6 text-dim">{t('common.loading')}</p>}>
            <RacePlotChart traces={traces} reference={reference} lapMs={(reference === 'fixed' ? fixedMs : null) ?? average} endLabels={endLabels} />
          </Suspense>
        )}
      </div>
    </div>
  )
}
