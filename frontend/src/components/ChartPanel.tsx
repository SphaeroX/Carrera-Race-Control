import { useState } from 'react'
import { useT } from '../i18n/useT'
import { loadChartPrefs, saveChartPrefs, type ChartView } from '../lib/chartPrefs'
import { liveCars, ranksByBestLap } from '../lib/liveCars'
import { tracesFromCars } from '../lib/raceTrace'
import { seriesFromCars } from '../lib/series'
import type { RaceState } from '../lib/types'
import { BestLapsPanel } from './BestLaps'
import { FuelStrategyPanel } from './FuelStrategyPanel'
import { LazyFuelChart } from './LazyFuelChart'
import { LazyLapChart } from './LazyLapChart'
import { RacePlot } from './RacePlot'
import { TabStrip } from './TabStrip'

/**
 * Bottom-left dashboard panel with a small tab strip as its title: lap times / race plot / best
 * laps and, in CU fuel mode, fuel strategy / fuel chart. Tabs keep the 16:9 layout free of more
 * panels. Where the best lap ranks (practice, qualifying) there is no race to plot.
 */
export function ChartPanel({ race, className = '' }: { race: RaceState; className?: string }) {
  const t = useT()
  const [tab, setTab] = useState<ChartView>(() => loadChartPrefs().view)
  const views: ChartView[] = [
    'times',
    ...(ranksByBestLap(race) ? [] : (['race'] as const)),
    'best',
    ...(race.fuel_mode ? (['strategy', 'chart'] as const) : []),
  ]
  const view: ChartView = views.includes(tab) ? tab : 'times'
  return (
    <section
      aria-label={t('chart.title')}
      className={`flex min-h-0 min-w-0 flex-col rounded-lg border border-line bg-panel p-3 ${className}`}
    >
      <TabStrip
        id="chart-tab"
        label={t('fuel.tabs')}
        tabs={views.map((v) => ({ key: v, title: v === 'best' ? t('bestlaps.title') : t(`fuel.tab.${v}`) }))}
        active={view}
        onSelect={(v) => {
          setTab(v)
          saveChartPrefs({ view: v })
        }}
      />
      <div
        className="min-h-0 flex-1"
        id="chart-tabpanel"
        role="tabpanel"
        aria-labelledby={`chart-tab-${view}`}
      >
        {view === 'times' && (
          <LazyLapChart series={seriesFromCars(liveCars(race).shown, race.config.max_lap_ms)} height="100%" endLabels />
        )}
        {view === 'race' && <RacePlot traces={tracesFromCars(liveCars(race).shown)} endLabels />}
        {view === 'best' && <BestLapsPanel />}
        {view === 'strategy' && <FuelStrategyPanel cars={race.cars} minStops={race.config.pits.min_stops} />}
        {view === 'chart' && <LazyFuelChart cars={race.cars} height="100%" />}
      </div>
    </section>
  )
}
