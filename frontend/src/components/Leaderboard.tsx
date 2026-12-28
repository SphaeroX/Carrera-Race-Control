import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { useFormat, useT } from '../i18n/useT'
import { api } from '../lib/api'
import { CarLogo } from './CarLogo'
import { guarded } from '../lib/errors'
import { sortCars } from '../lib/liveCars'
import { MAX_CAR_NAME, renameCar } from '../lib/settingsSave'
import { useStore } from '../lib/store'
import type { BestLapRecord, CarState, TrackRecordInfo } from '../lib/types'
import { PenaltyBadge } from './RaceResult'

export { sortCars }

interface Props {
  cars: CarState[]
  bestLap: BestLapRecord | null
  trackRecord?: TrackRecordInfo | null
  fuelMode: boolean
  large?: boolean
  /** The rows share the height of the parent and the text grows with them. */
  fill?: boolean
  /** Number of sectors (1 = no Check Lanes: no sector columns). */
  numSectors?: number
  /** Overall best time of each sector (purple). */
  bestSectors?: (number | null)[]
  /** Allow renaming cars inline (click, Enter or F2). Off in TV mode. */
  editable?: boolean
  /** Show the marshal "report off" action (race running or paused). */
  reportable?: boolean
  /** Phone pit wall: two lines per car, no sectors / fuel / best. */
  compact?: boolean
  /** Cars that take no part (lib/liveCars): named in one quiet line under the table. */
  absent?: CarState[]
  /** The race is over: who has finished goes without saying. */
  over?: boolean
}

/** FLIP animation: when rows change order, slide them from their old position. */
function useFlip(deps: string) {
  const ref = useRef<HTMLDivElement>(null)
  const prev = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    const next = new Map<string, number>()
    root.querySelectorAll<HTMLElement>('[data-addr]').forEach((el) => {
      const key = el.dataset.addr as string
      const top = el.getBoundingClientRect().top
      next.set(key, top)
      const old = prev.current.get(key)
      if (old !== undefined && Math.abs(old - top) > 1 && typeof el.animate === 'function') {
        el.animate(
          [{ transform: `translateY(${old - top}px)` }, { transform: 'translateY(0)' }],
          { duration: 450, easing: 'cubic-bezier(.2,.8,.2,1)' },
        )
      }
    })
    prev.current = next
  }, [deps])
  return ref
}

function CarName({ address, name, editable }: { address: number; name: string; editable: boolean }) {
  const t = useT()
  const nickname = useStore((s) => s.settings?.cars.find((c) => c.address === address)?.nickname ?? null)
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(name)
  const settled = useRef(false)
  const valid = value.trim().length >= 1 && value.length <= MAX_CAR_NAME

  const begin = () => {
    settled.current = false
    setValue(name)
    setEditing(true)
  }
  const finish = (save: boolean) => {
    if (settled.current) return
    if (save && !valid) return
    settled.current = true
    setEditing(false)
    if (save && value.trim() !== name) void guarded(() => renameCar(address, value.trim()))
  }

  const label = (
    <>
      <span className="truncate">{name}</span>
      {nickname && <span className="truncate text-sm font-normal text-dim">{nickname}</span>}
    </>
  )
  if (!editable) return label
  if (editing) {
    return (
      <input
        autoFocus
        value={value}
        maxLength={MAX_CAR_NAME}
        aria-label={t('leaderboard.rename_input', { name })}
        aria-invalid={!valid}
        data-testid="rename-input"
        className={`min-w-0 rounded border bg-panel-2 px-2 ${valid ? 'border-line' : 'border-signal'}`}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') finish(true)
          else if (e.key === 'Escape') finish(false)
        }}
        onBlur={() => finish(valid)}
      />
    )
  }
  return (
    <button
      type="button"
      data-testid="rename-button"
      aria-label={t('leaderboard.rename', { name })}
      className="flex min-w-0 items-center gap-2 text-left hover:underline"
      onClick={begin}
      onKeyDown={(e) => {
        if (e.key === 'F2') begin()
      }}
    >
      {label}
    </button>
  )
}

export function FuelBar({ fuel }: { fuel: number }) {
  const pct = Math.max(0, Math.min(15, fuel)) / 15
  const color = fuel <= 3 ? 'bg-signal' : fuel <= 7 ? 'bg-amber' : 'bg-go'
  return (
    <div
      className="h-3 w-full rounded-sm bg-line"
      role="meter"
      aria-valuemin={0}
      aria-valuemax={15}
      aria-valuenow={fuel}
      data-testid="fuel-bar"
    >
      <div className={`h-full rounded-sm ${color}`} style={{ width: `${pct * 100}%` }} />
    </div>
  )
}

/** Sector cell: the live sector of the current lap, else the one of the last lap (dimmed). */
function SectorCell({
  index,
  car,
  overall,
}: {
  index: number
  car: CarState
  overall: number | null
}) {
  const f = useFormat()
  const live = car.current_sectors[index] ?? null
  const value = live ?? car.last_sectors[index] ?? null
  const isOverall = value !== null && overall !== null && value === overall
  const isPersonal = !isOverall && value !== null && value === (car.best_sectors[index] ?? null)
  const tone = isOverall ? 'font-bold text-purple' : isPersonal ? 'font-bold text-go' : live === null ? 'text-dim' : ''
  return (
    <span
      role="cell"
      data-testid={`sector-${index + 1}`}
      data-overall={isOverall ? 'true' : 'false'}
      data-personal={isPersonal ? 'true' : 'false'}
      data-live={live !== null ? 'true' : 'false'}
      className={`num text-right text-[0.75em] ${tone}`}
    >
      {value !== null ? f.lap(value) : '–'}
    </span>
  )
}

/** The sectors as coloured pips where there is no room for the times. */
function SectorPips({ car, overall }: { car: CarState; overall: (number | null)[] }) {
  const t = useT()
  const f = useFormat()
  return (
    <span role="cell" className="flex justify-end gap-1" data-testid="sector-pips">
      {car.last_sectors.map((last, i) => {
        const live = car.current_sectors[i] ?? null
        const v = live ?? last
        const tone =
          v === null ? 'bg-line' : v === overall[i] ? 'bg-purple' : v === car.best_sectors[i] ? 'bg-go' : live === null ? 'bg-line' : 'bg-dim'
        return <span key={i} title={`${t('sectors.s', { n: i + 1 })} ${f.lap(v)}`} className={`h-[1.1em] w-1.5 rounded-sm ${tone}`} />
      })}
    </span>
  )
}

const badge = 'whitespace-nowrap rounded px-1.5 text-[max(0.75rem,0.65em)] font-bold leading-relaxed'

/** What is going on with a car: only what applies takes room. */
function Status({ car: c, record, over }: { car: CarState; record: boolean; over: boolean }) {
  const t = useT()
  const name = c.driver_name || c.name
  return (
    <>
      {c.incident && (
        <span data-testid="incident-badge" className={`${badge} bg-gold text-black`} title={t('incident.marker', { name })}>
          {t('incident.badge')}
        </span>
      )}
      {c.in_pit && (
        <span data-testid="pit-badge" className={`${badge} bg-amber text-black`}>
          {t('leaderboard.pit')}
        </span>
      )}
      {(c.penalty_ms ?? 0) > 0 && <PenaltyBadge ms={c.penalty_ms} />}
      {(c.incidents ?? 0) > 0 && (
        <span
          data-testid="incident-count"
          className={`${badge} border border-gold text-gold`}
          title={t('incident.count', { count: c.incidents })}
        >
          ⚑ {c.incidents}
        </span>
      )}
      {record && (
        <span data-testid="record-badge" className={`${badge} bg-gold text-black`} title={t('record.title')}>
          {t('leaderboard.record')}
        </span>
      )}
      {c.finished && !over && (
        <span
          role="img"
          data-testid="finished-flag"
          aria-label={t('rc.board.finished', { name })}
          title={t('rc.board.finished', { name })}
          className="chequered h-[1.1em] w-[1.4em] rounded-sm [background-size:0.55em_0.55em]"
        />
      )}
    </>
  )
}

function ReportButton({ car: c }: { car: CarState }) {
  const t = useT()
  return (
    <button
      type="button"
      data-testid="report-off"
      title={t('incident.report_title')}
      aria-label={t('incident.report_aria', { name: c.driver_name || c.name })}
      className="flex w-11 items-center justify-center self-stretch rounded text-lg leading-none text-dim hover:bg-gold/15 hover:text-gold focus-visible:text-gold"
      onClick={() => void guarded(() => api.reportIncident(c.address))}
    >
      <span aria-hidden>⚑</span>
    </button>
  )
}

/** Width in px, null until measured (or where nothing measures it: then all columns are shown). */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  return { ref, width }
}

/** Below this many rem per row the sector times give way to coloured pips. */
const SECTOR_TIMES_MIN_REM = 58

export function Leaderboard({
  cars,
  bestLap,
  trackRecord = null,
  fuelMode,
  large = false,
  fill = false,
  editable = false,
  reportable = false,
  numSectors = 1,
  bestSectors = [],
  compact = false,
  absent = [],
  over = false,
}: Props) {
  const t = useT()
  const f = useFormat()
  const rows = sortCars(cars)
  const flip = useFlip(rows.map((c) => c.address).join(','))
  const { ref, width } = useWidth()
  const rem = typeof window === 'undefined' ? 16 : parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  const sectors = numSectors > 1 && !compact ? numSectors : 0
  const pips = sectors > 0 && width !== null && width < SECTOR_TIMES_MIN_REM * rem
  const showFuel = fuelMode && !compact
  const num = `minmax(max-content, ${width !== null && width < 1100 ? 0.1 : 0.4}fr)`
  // The name keeps at least 9rem whatever else is on; every other column is as wide as its content.
  const cols = compact
    ? `1.75rem minmax(0,1fr) auto auto${reportable ? ' auto' : ''}`
    : [
        'auto minmax(9rem,1fr) auto',
        num, // laps
        num, // last
        num, // best
        pips ? 'auto' : sectors ? `repeat(${sectors}, ${num})` : '',
        num, // gap
        showFuel ? '4rem' : '',
        reportable ? 'auto' : '',
      ].join(' ')
  const style = {
    gridTemplateColumns: cols,
    '--rows': rows.length,
    '--by-width': sectors && !pips ? '2.1cqw' : '2.8cqw',
  } as CSSProperties
  const head = 'text-xs text-dim'

  if (rows.length === 0) {
    return <p className="p-6 text-dim">{t('leaderboard.empty')}</p>
  }

  const numHead = (label: string) => (
    <span role="columnheader" className="text-right">
      {label}
    </span>
  )
  return (
    <div className={fill ? 'flex h-full min-h-0 flex-col' : ''}>
      <div ref={ref} className={`lb ${fill ? 'lb-fill min-h-0 flex-1 overflow-y-auto overflow-x-hidden' : ''}`}>
        <div
          ref={flip}
          role="table"
          aria-label={t('leaderboard.title')}
          style={style}
          className={`lb-grid gap-y-1.5 ${compact ? 'gap-x-2' : 'gap-x-3'} ${large ? '!text-4xl' : ''}`}
        >
          <div role="row" className={`lb-row items-end px-3 ${compact ? 'sr-only' : ''} ${head}`}>
            <span role="columnheader">{t('leaderboard.pos')}</span>
            <span role="columnheader">{t('leaderboard.driver')}</span>
            {!compact && (
              <span role="columnheader">
                <span className="sr-only">{t('rc.board.status')}</span>
              </span>
            )}
            {numHead(t('leaderboard.laps'))}
            {!compact && numHead(t('leaderboard.last'))}
            {!compact && numHead(t('leaderboard.best'))}
            {pips
              ? numHead(t('sectors.s', { n: `1–${sectors}` }))
              : Array.from({ length: sectors }, (_, i) => (
                  <span key={i} role="columnheader" className="text-right" title={t('sectors.title')}>
                    {t('sectors.s', { n: i + 1 })}
                  </span>
                ))}
            {numHead(t('leaderboard.gap'))}
            {showFuel && <span role="columnheader">{t('leaderboard.fuel')}</span>}
            {reportable && (
              <span role="columnheader">
                <span className="sr-only">{t('rc.board.report')}</span>
              </span>
            )}
          </div>
          {rows.map((c) => {
            const isBest = bestLap !== null && c.best_lap_ms !== null && c.best_lap_ms === bestLap.lap_ms
            // The holder's best lap equals the all-time record: gold wins over the purple overall best.
            const isRecord =
              trackRecord !== null && c.address === trackRecord.address && c.best_lap_ms === trackRecord.lap_ms
            let gap = '–'
            if (c.position === 1) gap = t('leaderboard.leader')
            else if (c.gap_to_leader_laps > 0) gap = t('gap.laps', { count: c.gap_to_leader_laps })
            else if (c.gap_to_leader_ms !== null) gap = f.gap(c.gap_to_leader_ms)
            const name = c.driver_name || c.name
            const report = reportable && (
              <span role="cell" className="flex min-w-11 self-stretch">
                {!c.incident && !c.finished && (c.position !== null || c.laps > 0) && <ReportButton car={c} />}
              </span>
            )
            return (
              <div
                key={c.address}
                role="row"
                style={{ borderLeft: `8px solid ${c.color}` }}
                data-addr={c.address}
                data-testid="leaderboard-row"
                className={`lb-row items-center rounded-md border pl-2 ${reportable ? 'pr-0' : 'pr-3'} ${
                  c.incident ? 'border-gold bg-[#33290d]' : 'border-line bg-panel'
                }`}
              >
                <span role="cell" className="num text-[1.2em] font-black leading-none">
                  {c.position ?? '–'}
                </span>
                {compact ? (
                  <span role="cell" className="flex min-w-0 flex-col py-1.5">
                    <span className="truncate text-lg font-bold leading-tight">{name}</span>
                    <span className="flex items-center gap-1.5 text-sm text-dim">
                      <span className="num" data-testid="last-lap">
                        {f.lap(c.last_lap_ms)}
                      </span>
                      <Status car={c} record={isRecord} over={over} />
                    </span>
                  </span>
                ) : (
                  <>
                    <span role="cell" title={name} className="flex min-w-0 items-center gap-2 text-[1.1em] font-bold leading-tight">
                      <CarLogo logoId={c.logo_id} size={large ? 40 : 28} />
                      <CarName address={c.address} name={name} editable={editable && !c.driver_name} />
                    </span>
                    <span role="cell" className="flex items-center justify-end gap-1.5">
                      <Status car={c} record={isRecord} over={over} />
                    </span>
                  </>
                )}
                <span role="cell" className={`num text-right ${compact ? 'text-lg font-bold' : ''}`}>
                  {c.laps}
                </span>
                {!compact && (
                  <>
                    <span role="cell" className="num text-right font-bold" data-testid="last-lap">
                      {f.lap(c.last_lap_ms)}
                    </span>
                    <span
                      role="cell"
                      data-testid="best-lap"
                      data-best={isBest ? 'true' : 'false'}
                      data-record={isRecord ? 'true' : 'false'}
                      className={`num text-right text-[0.9em] ${isRecord ? 'font-bold text-gold' : isBest ? 'font-bold text-purple' : ''}`}
                    >
                      {f.lap(c.best_lap_ms)}
                    </span>
                  </>
                )}
                {pips ? (
                  <SectorPips car={c} overall={bestSectors} />
                ) : (
                  Array.from({ length: sectors }, (_, i) => (
                    <SectorCell key={i} index={i} car={c} overall={bestSectors[i] ?? null} />
                  ))
                )}
                <span role="cell" className={`whitespace-nowrap text-right ${c.position === 1 || c.gap_to_leader_laps > 0 ? '' : 'num'} ${compact ? 'text-sm' : 'text-[0.9em]'}`} data-testid="gap">
                  {gap}
                </span>
                {showFuel && <span role="cell">{c.fuel !== null ? <FuelBar fuel={c.fuel} /> : null}</span>}
                {report}
              </div>
            )
          })}
        </div>
      </div>
      {absent.length > 0 && (
        <p className="truncate px-3 pt-1.5 text-sm text-dim" data-testid="absent-cars">
          {t('rc.board.off_track', { names: absent.map((c) => c.driver_name || c.name).join(', ') })}
        </p>
      )}
    </div>
  )
}
