import { useT } from '../i18n/useT'
import type { TKey } from '../i18n'
import { formatClock } from '../lib/format'
import {
  adjustRaceAmount,
  LAP_PRESETS,
  MINUTE_PRESETS,
  raceChoices,
  selectRaceMode,
  setRaceAmount,
  type RaceChoice,
} from '../lib/raceActions'
import { useStore } from '../lib/store'
import type { RaceConfig } from '../lib/types'

const step =
  'min-h-11 w-11 shrink-0 rounded-md border border-line bg-panel-2 text-2xl font-black leading-none hover:border-amber disabled:opacity-35'

/** Laps or time of the next race: minus / plus and ready-made amounts (never seconds). */
function Amount({ mode, cfg, disabled }: { mode: 'laps' | 'timed'; cfg: RaceConfig; disabled: boolean }) {
  const t = useT()
  const laps = mode === 'laps'
  const presets = laps
    ? LAP_PRESETS.map((n) => ({ n, on: cfg.target_laps === n, label: String(n), title: t('rc.amount.laps_chip', { n }), patch: { target_laps: n } }))
    : MINUTE_PRESETS.map((n) => ({
        n,
        on: cfg.duration_s === n * 60,
        label: t('rc.amount.minutes', { n }),
        title: t('rc.amount.minutes', { n }),
        patch: { duration_s: n * 60 },
      }))
  return (
    <div className="flex flex-col justify-center gap-1.5" role="group" aria-label={t(laps ? 'rc.amount.laps' : 'rc.amount.time')}>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          className={step}
          disabled={disabled}
          aria-label={t(laps ? 'rc.amount.fewer_laps' : 'rc.amount.less_time')}
          onClick={() => adjustRaceAmount(-1)}
        >
          −
        </button>
        <span className="flex items-baseline gap-2" aria-live="polite" data-testid="race-amount">
          <span className="num text-3xl font-bold leading-none">
            {laps ? cfg.target_laps : formatClock(cfg.duration_s * 1000)}
          </span>
          <span className="text-sm text-dim">{laps ? t('rc.amount.laps') : 'min'}</span>
        </span>
        <button
          type="button"
          className={step}
          disabled={disabled}
          aria-label={t(laps ? 'rc.amount.more_laps' : 'rc.amount.more_time')}
          onClick={() => adjustRaceAmount(1)}
        >
          +
        </button>
      </div>
      <div className="grid grid-cols-4 gap-1">
        {presets.map((p) => (
          <button
            key={p.n}
            type="button"
            aria-label={p.title}
            aria-pressed={p.on}
            disabled={disabled}
            className={`min-h-9 whitespace-nowrap rounded-md border px-1.5 text-sm font-bold disabled:opacity-35 ${
              p.on ? 'border-amber text-amber' : 'border-line bg-panel-2 hover:border-amber'
            }`}
            onClick={() => setRaceAmount(p.patch)}
          >
            {p.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/** What to drive next: each choice says in one line how it is won, then its amount. */
export function RacePicker({ mode, cfg, disabled }: { mode: RaceChoice; cfg: RaceConfig; disabled: boolean }) {
  const t = useT()
  const settings = useStore((s) => s.settings)
  const raceOverride = useStore((s) => s.raceOverride)
  const choices = raceChoices({ settings, raceOverride })
  return (
    <>
      <div
        role="radiogroup"
        aria-label={t('rc.choice.title')}
        className="grid min-w-0 flex-[3_1_20rem] gap-1.5 max-[1199px]:basis-full min-[600px]:auto-cols-fr min-[600px]:grid-flow-col"
      >
        {choices.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            aria-label={t(`rc.choice.${m}` as TKey)}
            disabled={disabled}
            className={`flex min-w-0 flex-col justify-start gap-0.5 rounded-lg border-2 px-3 py-2 text-left disabled:cursor-not-allowed ${
              mode === m ? 'border-amber bg-amber/10' : 'border-line bg-panel-2 hover:border-dim disabled:opacity-40'
            }`}
            onClick={() => void selectRaceMode(m)}
          >
            <span className={`text-lg font-black leading-tight ${mode === m ? 'text-amber' : ''}`}>
              {t(`rc.choice.${m}` as TKey)}
            </span>
            <span className="text-sm leading-snug text-dim">{t(`rc.choice.${m}_hint` as TKey)}</span>
          </button>
        ))}
      </div>
      {(mode === 'laps' || mode === 'timed') && (
        <div className="flex min-w-0 flex-col justify-center max-[599px]:w-full min-[600px]:flex-1 min-[1200px]:w-60 min-[1200px]:flex-none">
          <Amount mode={mode} cfg={cfg} disabled={disabled} />
        </div>
      )}
    </>
  )
}
