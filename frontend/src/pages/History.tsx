import { useCallback, useEffect, useState } from 'react'
import { useFormat, useT } from '../i18n/useT'
import { api } from '../lib/api'
import { apiErrorMessage, guarded } from '../lib/errors'
import { formatDateTime } from '../lib/format'
import { BestLapsTable, useBestLaps } from '../components/BestLaps'
import { CarLogo } from '../components/CarLogo'
import { LazyLapChart } from '../components/LazyLapChart'
import { seriesFromLaps } from '../lib/series'
import { tracesFromLaps } from '../lib/raceTrace'
import { RacePlot } from '../components/RacePlot'
import { TabStrip } from '../components/TabStrip'
import { useStore } from '../lib/store'
import type { CarState, Language, RaceDetail, RaceMode, RacePhase, RaceSummary, TrackRecordInfo } from '../lib/types'

type Loaded<T> = { data: T | null; error: string | null; loading: boolean }

function useLoad<T>(fn: () => Promise<T>, key: string | number): Loaded<T> {
  const t = useT()
  const [state, setState] = useState<Loaded<T>>({ data: null, error: null, loading: true })
  useEffect(() => {
    let live = true
    fn().then(
      (data) => live && setState({ data, error: null, loading: false }),
      (e) => live && setState({ data: null, error: apiErrorMessage(e, t), loading: false }),
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, t])
  return state
}

function TrackRecords() {
  const t = useT()
  const f = useFormat()
  const [records, setRecords] = useState<TrackRecordInfo[]>([])
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)

  const load = useCallback(
    () =>
      api.getRecords().then(
        (r) => {
          setRecords(r.records)
          setError(null)
        },
        (e) => setError(apiErrorMessage(e, t)),
      ),
    [t],
  )
  useEffect(() => {
    void load()
  }, [load])

  const reset = async (layout: string) => {
    setConfirming(null)
    const res = await guarded(() => api.deleteRecord(layout))
    if (res) {
      setRecords(res.records)
      useStore.getState().pushToast(t('records.deleted'), 'info')
    } else {
      void load() // e.g. already gone: show the real list
    }
  }

  return (
    <section className="mt-8 overflow-x-auto" aria-label={t('records.title')} data-testid="track-records">
      <h3 className="mb-2 text-sm font-bold uppercase tracking-widest text-dim">{t('records.title')}</h3>
      {error && <p role="alert" className="text-signal">{error}</p>}
      {!error && records.length === 0 && <p className="text-dim">{t('records.empty')}</p>}
      {records.length > 0 && (
        <table className="w-full text-left">
          <thead className="text-xs uppercase tracking-widest text-dim">
            <tr>
              <th className="p-2">{t('records.layout')}</th>
              <th className="p-2 text-right">{t('records.time')}</th>
              <th className="p-2">{t('records.holder')}</th>
              <th className="p-2">{t('records.date')}</th>
              <th className="p-2" />
            </tr>
          </thead>
          <tbody>
            {records.map((r) => (
              <tr key={r.layout} className="border-t border-line" data-testid="record-row">
                <td className="p-2 font-semibold">{r.layout}</td>
                <td className="num p-2 text-right text-gold">{f.lap(r.lap_ms)}</td>
                <td className="p-2">{r.holder_name}</td>
                <td className="p-2">{formatDateTime(r.set_at, f.lang)}</td>
                <td className="p-2 text-right">
                  {confirming === r.layout ? (
                    <span className="inline-flex items-center gap-2">
                      <span className="text-sm text-dim">{t('records.confirm_question', { layout: r.layout })}</span>
                      <button
                        className="rounded-md bg-signal px-3 py-1 text-sm font-bold uppercase text-white"
                        onClick={() => void reset(r.layout)}
                      >
                        {t('records.confirm')}
                      </button>
                      <button
                        className="rounded-md bg-panel-2 px-3 py-1 text-sm font-bold uppercase"
                        onClick={() => setConfirming(null)}
                      >
                        {t('common.cancel')}
                      </button>
                    </span>
                  ) : (
                    <button
                      className="rounded-md bg-panel-2 px-3 py-1 text-sm font-bold uppercase"
                      onClick={() => setConfirming(r.layout)}
                    >
                      {t('records.reset')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

/** Every driver's best lap, per track layout. */
function BestLaps() {
  const t = useT()
  const current = useStore((s) => s.settings?.track.layout)
  const [others, setOthers] = useState<string[]>([])
  const [picked, setPicked] = useState<string | null>(null)
  const layout = picked ?? current
  const { laps, error } = useBestLaps(layout)
  useEffect(() => {
    // Every layout with a real lap has a record, unless it was reset.
    api.getRecords().then(
      (r) => setOthers(r.records.map((x) => x.layout)),
      () => undefined, // the track records section below reports the error
    )
  }, [])
  const layouts = [...new Set([...(current ? [current] : []), ...others])]
  return (
    <section className="mt-8 overflow-x-auto" aria-label={t('bestlaps.title')} data-testid="best-laps">
      <div className="mb-2 flex flex-wrap items-center gap-4">
        <h3 className="text-sm font-bold uppercase tracking-widest text-dim">{t('bestlaps.title')}</h3>
        {layouts.length > 1 && (
          <select
            aria-label={t('records.layout')}
            className="rounded-md border border-line bg-panel-2 px-2 py-1"
            value={layout}
            onChange={(e) => setPicked(e.target.value)}
          >
            {layouts.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        )}
      </div>
      {error ? <p role="alert" className="text-signal">{error}</p> : <BestLapsTable laps={laps} full />}
    </section>
  )
}

const live = (phase: RacePhase) => phase === 'starting' || phase === 'running' || phase === 'paused'

/** Is this row the race that is on right now (it cannot be deleted)? */
function useInProgress(id: number): boolean {
  return useStore((s) => s.race.race_id === id && live(s.race.phase))
}

/** Ended by Stop: no winner. A row without an end is from before stopped races were marked. */
const wasStopped = (r: Pick<RaceSummary, 'outcome' | 'finished_at'>) => r.outcome === 'stopped' || r.finished_at === null

function RaceBadges({ race }: { race: Pick<RaceSummary, 'id' | 'outcome' | 'finished_at' | 'track_mode'> }) {
  const t = useT()
  const inProgress = useInProgress(race.id)
  const badge = 'rounded-full border px-2 py-0.5 text-xs font-bold'
  return (
    <>
      {inProgress ? (
        <span className={`${badge} border-go text-go`}>{t('hist.in_progress')}</span>
      ) : (
        wasStopped(race) && (
          <span className={`${badge} border-amber text-amber`} data-testid="badge-stopped">
            {t('hist.stopped')}
          </span>
        )
      )}
      {race.track_mode === 'simulator' && (
        <span className={`${badge} border-line text-dim`} data-testid="badge-simulator">
          {t('hist.simulator')}
        </span>
      )}
    </>
  )
}

/** "Delete" that asks once more in place. */
function DeleteRace({ id, onDeleted }: { id: number; onDeleted: (races: RaceSummary[]) => void }) {
  const t = useT()
  const [confirming, setConfirming] = useState(false)
  const inProgress = useInProgress(id)
  const btn = 'min-h-9 rounded-md px-3 py-1 text-sm font-bold'
  if (inProgress) return null
  const remove = async () => {
    setConfirming(false)
    const res = await guarded(() => api.deleteRace(id))
    if (res) onDeleted(res.races)
  }
  return confirming ? (
    <span className="inline-flex flex-wrap items-center justify-end gap-2">
      <button type="button" data-testid="race-confirm-delete" className={`${btn} bg-signal text-white`} onClick={() => void remove()}>
        {t('hist.delete_confirm')}
      </button>
      <button type="button" className={`${btn} bg-panel-2`} onClick={() => setConfirming(false)}>
        {t('common.cancel')}
      </button>
    </span>
  ) : (
    <button
      type="button"
      data-testid="race-delete"
      aria-label={t('hist.delete_named', { id })}
      className={`${btn} bg-panel-2`}
      onClick={() => setConfirming(true)}
    >
      {t('hist.delete')}
    </button>
  )
}

type Filter = 'all' | 'track' | 'simulator'
const FILTERS: Filter[] = ['all', 'track', 'simulator']

export function History() {
  const t = useT()
  const f = useFormat()
  const { data, error, loading } = useLoad(async () => (await api.races()).races, 'list')
  const [changed, setChanged] = useState<RaceSummary[] | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const all: RaceSummary[] = changed ?? data ?? []
  const sims = all.filter((r) => r.track_mode === 'simulator').length
  const mixed = sims > 0 && sims < all.length
  const rows = !mixed || filter === 'all' ? all : all.filter((r) => (r.track_mode === 'simulator') === (filter === 'simulator'))
  return (
    <div className="mx-auto max-w-[1100px] p-4">
      <h2 className="mb-4 text-2xl font-black uppercase tracking-widest">{t('hist.title')}</h2>
      {loading && <p className="text-dim">{t('common.loading')}</p>}
      {error && <p role="alert" className="text-signal">{error}</p>}
      {!loading && !error && rows.length === 0 && <p className="text-dim">{t('history.empty')}</p>}
      {mixed && (
        <div role="group" aria-label={t('hist.filter')} className="mb-3 flex flex-wrap gap-2">
          {FILTERS.map((x) => (
            <button
              key={x}
              type="button"
              aria-pressed={filter === x}
              data-testid={`filter-${x}`}
              className={`min-h-9 rounded-md border px-3 text-sm font-bold ${filter === x ? 'border-amber bg-panel-2' : 'border-line text-dim'}`}
              onClick={() => setFilter(x)}
            >
              {t(`hist.filter.${x}`)}
            </button>
          ))}
        </div>
      )}
      {rows.length > 0 && (
        <table className="w-full text-left" data-testid="history-table">
          <thead className="text-xs uppercase tracking-widest text-dim">
            <tr>
              <th className="p-2">{t('hist.race')}</th>
              <th className="p-2">{t('history.winner')}</th>
              <th className="p-2 text-right max-sm:hidden">{t('hist.total_laps')}</th>
              <th className="p-2 text-right">{t('hist.best')}</th>
              <th className="p-2 max-sm:hidden" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-line hover:bg-panel" data-testid="history-row">
                <td className="p-2">
                  <a className="font-semibold underline" href={`#/history/${r.id}`}>
                    {formatDateTime(r.started_at, f.lang)}
                  </a>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-dim">
                    {t(`hist.mode.${r.mode}`)}
                    {r.layout && ` · ${r.layout}`}
                    <RaceBadges race={r} />
                  </span>
                </td>
                <td className="p-2 font-bold">{(!wasStopped(r) && !r.by_best_lap && r.winner_name) || '–'}</td>
                <td className="num p-2 text-right max-sm:hidden">{r.laps}</td>
                <td className="num p-2 text-right">{f.lap(r.best_lap_ms)}</td>
                <td className="p-2 text-right max-sm:hidden">
                  <DeleteRace id={r.id} onDeleted={setChanged} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <BestLaps />
      <TrackRecords />
    </div>
  )
}

const name = (c: CarState) => c.driver_name || c.name
const PODIUM = ['border-gold', 'border-line', 'border-line']

/** Did the best lap decide (practice, qualifying)? Then the gaps are best lap differences. */
export function rankedByBestLap(mode: RaceMode, cars: CarState[]): boolean {
  if (mode === 'practice') return true
  const [leader, ...rest] = cars
  const timed = rest.filter((c) => c.best_lap_ms !== null)
  return (
    leader?.best_lap_ms != null &&
    timed.length > 0 &&
    timed.every((c) => c.gap_to_leader_laps === 0 && c.gap_to_leader_ms === c.best_lap_ms! - leader.best_lap_ms!)
  )
}

function Results({ data }: { data: RaceDetail }) {
  const t = useT()
  const f = useFormat()
  // Cars that never drove say nothing about the race.
  const cars = data.results.filter((c) => c.laps > 0)
  if (cars.length === 0) return <p className="mt-4 text-dim">{t('hist.no_result')}</p>
  const byBest = data.by_best_lap || rankedByBestLap(data.mode, cars)
  // Races saved before the incident feature lack these fields.
  const show = {
    penalty: cars.some((c) => (c.penalty_ms ?? 0) > 0),
    pits: cars.some((c) => c.pit_stops > 0),
    incidents: cars.some((c) => (c.incidents ?? 0) > 0),
    lost: cars.some((c) => (c.incident_lost_ms ?? 0) > 0),
  }
  const gap = (c: CarState, first: boolean): string => {
    if (first) return byBest ? '–' : f.lap(c.total_time_ms === null ? null : c.total_time_ms + (c.penalty_ms ?? 0))
    if (c.gap_to_leader_laps > 0) return t('gap.laps', { count: c.gap_to_leader_laps })
    // 0 behind the leader: a time penalty was turned into laps, there is no gap to show.
    return !c.gap_to_leader_ms ? '–' : f.gap(c.gap_to_leader_ms)
  }
  return (
    <>
      {wasStopped(data) ? (
        <p className="mt-4 text-dim" data-testid="stopped-hint">{t('rc.result.stopped_hint')}</p>
      ) : byBest ? null : (
        <ol className="mt-4 grid gap-3 sm:grid-cols-3" data-testid="podium">
          {cars.slice(0, 3).map((c, i) => (
            <li
              key={c.address}
              className={`flex min-w-0 items-center gap-3 rounded-lg border-2 bg-panel p-3 ${PODIUM[i]}`}
              style={{ borderLeftColor: c.color, borderLeftWidth: 8 }}
            >
              <span className={`text-4xl font-black ${i === 0 ? 'text-gold' : 'text-dim'}`}>{i + 1}</span>
              <span className="flex min-w-0 flex-col">
                <strong className={`truncate ${i === 0 ? 'text-2xl' : 'text-xl'}`}>{name(c)}</strong>
                <span className="num text-sm text-dim">{gap(c, i === 0)}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full whitespace-nowrap text-left" data-testid="results-table">
          <thead className="text-xs uppercase tracking-widest text-dim">
            <tr>
              <th className="p-2">{t('leaderboard.pos')}</th>
              <th className="p-2">{t('leaderboard.driver')}</th>
              <th className="p-2 text-right">{t('leaderboard.laps')}</th>
              <th className="p-2 text-right">{byBest ? t('bestlaps.gap') : t('hist.time_gap')}</th>
              {show.penalty && <th className="p-2 text-right">{t('ev.penalty')}</th>}
              <th className="p-2 text-right">{t('hist.best')}</th>
              <th className="p-2 text-right">{t('history.avg')}</th>
              {show.pits && <th className="p-2 text-right">{t('history.pit_stops')}</th>}
              {show.incidents && <th className="p-2 text-right">{t('history.incidents')}</th>}
              {show.lost && <th className="p-2 text-right">{t('history.incident_lost')}</th>}
            </tr>
          </thead>
          <tbody>
            {cars.map((c, i) => (
              <tr key={c.address} className="border-t border-line" data-testid="result-row">
                <td className="num p-2">{c.position ?? '–'}</td>
                <td className="p-2 font-semibold">
                  <span className="mr-2 inline-block h-3 w-3 rounded-full" style={{ background: c.color }} />
                  <CarLogo logoId={c.logo_id} size={20} className="mr-2 inline-block align-middle" />
                  {name(c)}
                </td>
                <td className="num p-2 text-right">{c.laps}</td>
                <td className="num p-2 text-right" data-testid="result-gap">{gap(c, i === 0)}</td>
                {show.penalty && (
                  <td className="num p-2 text-right text-signal" data-testid="result-penalty">
                    {(c.penalty_ms ?? 0) > 0 ? `+${(c.penalty_ms / 1000).toLocaleString(f.lang)} s` : ''}
                  </td>
                )}
                <td className="num p-2 text-right">{f.lap(c.best_lap_ms)}</td>
                <td className="num p-2 text-right">{f.lap(c.avg_lap_ms)}</td>
                {show.pits && <td className="num p-2 text-right">{c.pit_stops}</td>}
                {show.incidents && <td className="num p-2 text-right" data-testid="result-incidents">{c.incidents ?? 0}</td>}
                {show.lost && (
                  <td className="num p-2 text-right" data-testid="result-incident-lost">
                    {(c.incident_lost_ms ?? 0) > 0 ? f.lap(c.incident_lost_ms) : '–'}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {show.penalty && !byBest && <p className="mt-2 text-sm text-dim">{t('hist.penalty_note')}</p>}
      <Charts data={data} cars={cars} byBest={byBest} />
    </>
  )
}

/** Lap times and, for a race, the race plot. */
function Charts({ data, cars, byBest }: { data: RaceDetail; cars: CarState[]; byBest: boolean }) {
  const t = useT()
  const [tab, setTab] = useState<'times' | 'race'>('times')
  const views = byBest ? (['times'] as const) : (['times', 'race'] as const)
  const view = byBest ? 'times' : tab
  return (
    <section className="mt-6">
      <TabStrip
        id="hist-chart"
        label={t('fuel.tabs')}
        tabs={views.map((v) => ({ key: v, title: t(`fuel.tab.${v}`) }))}
        active={view}
        onSelect={setTab}
      />
      <div id="hist-chartpanel" role="tabpanel" aria-labelledby={`hist-chart-${view}`}>
        {view === 'times' ? (
          <LazyLapChart series={seriesFromLaps(data.laps, cars)} />
        ) : (
          <RacePlot traces={tracesFromLaps(data.laps, cars)} height={400} />
        )}
      </div>
    </section>
  )
}

/** "10 laps", "5 min" or nothing for practice. */
function raceLength(t: ReturnType<typeof useT>, lang: Language, d: RaceDetail): string | null {
  if (d.mode === 'laps') return t('ev.laps_count', { count: d.config.target_laps })
  if (d.mode === 'timed') return t('evt.min', { n: (Math.round((d.config.duration_s / 60) * 10) / 10).toLocaleString(lang) })
  return null
}

export function HistoryDetail({ id }: { id: number }) {
  const t = useT()
  const language = useStore((s) => s.language)
  const { data, error, loading } = useLoad<RaceDetail>(() => api.race(id), id)
  const facts = data
    ? [formatDateTime(data.started_at, language), t(`hist.mode.${data.mode}`), raceLength(t, language, data), data.layout]
    : []
  return (
    <div className="mx-auto max-w-[1100px] p-4">
      <a href="#/history" className="text-sm text-dim underline">← {t('hist.back')}</a>
      {loading && <p className="mt-4 text-dim">{t('common.loading')}</p>}
      {error && <p role="alert" className="mt-4 text-signal">{error}</p>}
      {data && (
        <>
          <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-2xl font-black uppercase tracking-widest">
                {t('history.race_title', { id: data.id })}
              </h2>
              <p className="flex flex-wrap items-center gap-2 text-dim" data-testid="race-facts">
                {facts.filter(Boolean).join(' · ')}
                <RaceBadges race={data} />
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a className="rounded-md bg-panel-2 px-3 py-2 text-sm font-bold" href={api.exportUrl(data.id, 'csv')} download>
                {t('history.export_csv')}
              </a>
              <a className="rounded-md bg-panel-2 px-3 py-2 text-sm font-bold" href={api.exportUrl(data.id, 'json')} download>
                {t('history.export_json')}
              </a>
              <DeleteRace
                id={data.id}
                onDeleted={() => {
                  window.location.hash = '#/history'
                }}
              />
            </div>
          </div>
          <Results data={data} />
        </>
      )}
    </div>
  )
}
