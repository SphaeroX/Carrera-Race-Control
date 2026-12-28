import { useState } from 'react'
import { useT } from '../i18n/useT'
import { liveCars } from '../lib/liveCars'
import { seriesFromCars } from '../lib/series'
import type { RaceState } from '../lib/types'
import { BestLapsPanel } from './BestLaps'
import { FuelStrategyPanel } from './FuelStrategyPanel'
import { LazyFuelChart } from './LazyFuelChart'
import { LazyLapChart } from './LazyLapChart'

type View = 'times' | 'best' | 'strategy' | 'chart'
const VIEWS: View[] = ['times', 'best']
const FUEL_VIEWS: View[] = [...VIEWS, 'strategy', 'chart']

/**
 * Bottom-left dashboard panel with a small tab strip as its title: lap times / best laps and,
 * in CU fuel mode, fuel strategy / fuel chart. Tabs keep the 16:9 layout free of more panels.
 */
export function ChartPanel({ race, className = '' }: { race: RaceState; className?: string }) {
  const t = useT()
  const [tab, setTab] = useState<View>('times')
  const views = race.fuel_mode ? FUEL_VIEWS : VIEWS
  const view: View = views.includes(tab) ? tab : 'times'
  return (
    <section
      aria-label={t('chart.title')}
      className={`flex min-h-0 min-w-0 flex-col rounded-lg border border-line bg-panel p-3 ${className}`}
    >
      <div role="tablist" aria-label={t('fuel.tabs')} className="mb-1 flex shrink-0 flex-wrap gap-1">
        {views.map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            id={`chart-tab-${v}`}
            aria-selected={view === v}
            aria-controls="chart-tabpanel"
            data-testid={`chart-tab-${v}`}
            className={`rounded-md border px-2 py-0.5 font-bold ${
              view === v ? 'border-amber text-ink' : 'border-transparent text-dim hover:border-line'
            }`}
            onClick={() => setTab(v)}
          >
            {v === 'best' ? t('bestlaps.title') : t(`fuel.tab.${v}`)}
          </button>
        ))}
      </div>
      <div
        className="min-h-0 flex-1"
        id="chart-tabpanel"
        role="tabpanel"
        aria-labelledby={`chart-tab-${view}`}
      >
        {view === 'times' && (
          <LazyLapChart series={seriesFromCars(liveCars(race).shown, race.config.max_lap_ms)} height="100%" endLabels />
        )}
        {view === 'best' && <BestLapsPanel />}
        {view === 'strategy' && <FuelStrategyPanel cars={race.cars} minStops={race.config.pits.min_stops} />}
        {view === 'chart' && <LazyFuelChart cars={race.cars} height="100%" />}
      </div>
    </section>
  )
}
