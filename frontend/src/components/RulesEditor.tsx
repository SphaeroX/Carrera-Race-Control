import { useT } from '../i18n/useT'
import { useStore } from '../lib/store'
import type { IncidentRules, PitRules } from '../lib/types'
import { NumField } from './NumField'

// Editors for the race rules (incidents and mandatory pit stops), shared by the Settings page
// (settings.race) and the event ProgramEditor (per-session override or inherit).

export const DEFAULT_INCIDENT_RULES: IncidentRules = {
  detect: true,
  overdue_factor: 2.5,
  auto_pace_car: false,
  penalty_s: 0,
}
export const DEFAULT_PIT_RULES: PitRules = { min_stops: 0, missed_penalty_s: 30 }

export function IncidentRulesFields({
  value,
  onChange,
}: {
  value: IncidentRules
  onChange: (v: IncidentRules) => void
}) {
  const t = useT()
  return (
    <fieldset className="grid gap-3 sm:grid-cols-2" data-testid="incident-rules">
      <legend className="mb-2 text-sm font-bold uppercase tracking-widest text-gold">{t('rules.incidents')}</legend>
      <label className="flex items-center gap-3 sm:col-span-2">
        <input
          type="checkbox"
          className="h-5 w-5 shrink-0 accent-go"
          data-testid="rules-detect"
          checked={value.detect}
          onChange={(e) => onChange({ ...value, detect: e.target.checked })}
        />
        {t('rules.detect')}
      </label>
      <NumField
        label={t('rules.overdue_factor')}
        hint={t('rules.overdue_factor_hint')}
        value={value.overdue_factor}
        min={1.5}
        max={10}
        step={0.5}
        integer={false}
        testId="rules-factor"
        onChange={(overdue_factor) => onChange({ ...value, overdue_factor })}
      />
      <NumField
        label={t('rules.incident_penalty_s')}
        value={value.penalty_s}
        min={0}
        max={120}
        testId="rules-incident-penalty"
        onChange={(penalty_s) => onChange({ ...value, penalty_s })}
      />
      <div className="flex flex-col gap-1 sm:col-span-2">
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            className="h-5 w-5 shrink-0 accent-go"
            data-testid="rules-auto-pace"
            checked={value.auto_pace_car}
            onChange={(e) => onChange({ ...value, auto_pace_car: e.target.checked })}
          />
          {t('rules.auto_pace_car')}
        </label>
        <p className="text-sm text-gold" data-testid="rules-auto-pace-note">
          {t('rules.auto_pace_car_note')}
        </p>
      </div>
    </fieldset>
  )
}

export function PitRulesFields({ value, onChange }: { value: PitRules; onChange: (v: PitRules) => void }) {
  const t = useT()
  return (
    <fieldset className="grid gap-3 sm:grid-cols-2" data-testid="pit-rules">
      <legend className="mb-2 text-sm font-bold uppercase tracking-widest text-gold">{t('rules.pits')}</legend>
      <NumField
        label={t('rules.min_stops')}
        value={value.min_stops}
        min={0}
        max={20}
        testId="rules-min-stops"
        onChange={(min_stops) => onChange({ ...value, min_stops })}
      />
      <NumField
        label={t('rules.missed_penalty_s')}
        value={value.missed_penalty_s}
        min={0}
        max={600}
        testId="rules-missed-penalty"
        onChange={(missed_penalty_s) => onChange({ ...value, missed_penalty_s })}
      />
    </fieldset>
  )
}

/**
 * Per-session rules: inherit from Settings (value null) or override. Switching to "override"
 * starts from the current Settings rules so nothing jumps.
 */
export function SessionRules<T extends IncidentRules | PitRules>({
  kind,
  value,
  onChange,
}: {
  kind: 'incidents' | 'pits'
  value: T | null
  onChange: (v: T | null) => void
}) {
  const t = useT()
  const inherited = useStore((s) => s.settings?.race[kind]) as T | undefined
  const fallback = (kind === 'incidents' ? DEFAULT_INCIDENT_RULES : DEFAULT_PIT_RULES) as T
  const overriding = value !== null
  return (
    <div className="flex flex-col gap-2 rounded-md border border-line p-3 sm:col-span-2 lg:col-span-4" data-testid={`session-${kind}`}>
      <label className="flex items-center gap-3 text-sm font-bold uppercase tracking-wide">
        <input
          type="checkbox"
          className="h-5 w-5 shrink-0 accent-go"
          data-testid={`override-${kind}`}
          checked={overriding}
          onChange={(e) => onChange(e.target.checked ? { ...(inherited ?? fallback) } : null)}
        />
        {kind === 'incidents' ? t('rules.incidents') : t('rules.pits')}: {t('rules.override')}
        {!overriding && <span className="font-normal normal-case text-dim">({t('rules.inherit')})</span>}
      </label>
      {overriding &&
        (kind === 'incidents' ? (
          <IncidentRulesFields value={value as IncidentRules} onChange={(v) => onChange(v as T)} />
        ) : (
          <PitRulesFields value={value as PitRules} onChange={(v) => onChange(v as T)} />
        ))}
    </div>
  )
}
