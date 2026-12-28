import { useEffect, useState, type ReactNode } from 'react'
import { ImportExport } from '../components/event/ImportExport'
import { Fold } from '../components/Fold'
import { NumField } from '../components/NumField'
import { IncidentRulesFields, PitRulesFields } from '../components/RulesEditor'
import { ShortcutsSection } from '../components/ShortcutsSection'
import type { TKey } from '../i18n'
import { useT } from '../i18n/useT'
import { api } from '../lib/api'
import { applyPatch, changedFields } from '../lib/settingsPatch'
import { getSfxPrefs, setSfxEnabled } from '../lib/sfx'
import { useStore } from '../lib/store'
import type { CommentarySettings, Language, Verbosity } from '../lib/types'
import { useSettingsAutosave, type SaveStatus } from '../lib/useSettingsAutosave'

const input = 'w-full min-w-0 rounded-md border border-line bg-panel-2 px-3 py-2 text-base normal-case tracking-normal text-ink'
const LANGS: Language[] = ['en', 'it', 'de']
const VERBOSITY: Verbosity[] = ['low', 'normal', 'high']
const MAX_BUDGET = 100_000_000

const SECTIONS: { id: string; title: TKey }[] = [
  { id: 'sound', title: 'set.sound' },
  { id: 'rules', title: 'rules.title' },
  { id: 'track', title: 'set.track' },
  { id: 'language', title: 'settings.language' },
  { id: 'shortcuts', title: 'shortcuts.title' },
  { id: 'backup', title: 'set.backup' },
]

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs uppercase tracking-widest text-dim">
      {label}
      {children}
    </label>
  )
}

function Check({
  label,
  hint,
  checked,
  onChange,
  testId,
}: {
  label: string
  hint?: string
  checked: boolean
  onChange: (v: boolean) => void
  testId?: string
}) {
  return (
    <label className="flex min-h-11 items-center gap-3">
      <input
        type="checkbox"
        className="h-5 w-5 shrink-0 accent-go"
        checked={checked}
        data-testid={testId}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="flex flex-col">
        {label}
        {hint && <span className="text-sm text-dim">{hint}</span>}
      </span>
    </label>
  )
}

function Section({ id, title, children }: { id: string; title?: string; children: ReactNode }) {
  return (
    <section
      id={`settings-${id}`}
      data-testid={`settings-${id}`}
      className="flex min-w-0 scroll-mt-32 flex-col gap-4 rounded-lg border border-line bg-panel p-4 min-[900px]:scroll-mt-4"
    >
      {title && <h3 className="text-sm font-bold uppercase tracking-widest text-dim">{title}</h3>}
      {children}
    </section>
  )
}

function KeyBadge({ ok, label }: { ok: boolean; label: string }) {
  const t = useT()
  return (
    <span
      data-testid={`key-${label}`}
      className={`rounded-full px-3 py-1 text-xs font-bold uppercase ${ok ? 'bg-go text-black' : 'bg-panel-2 text-dim'}`}
    >
      {label}: {ok ? t('settings.key_configured') : t('settings.key_missing')}
    </span>
  )
}

function StatusLine({ status, onRetry }: { status: SaveStatus; onRetry: () => void }) {
  const t = useT()
  return (
    <p className="flex min-h-6 flex-wrap items-center gap-x-3 text-sm text-dim">
      <span role="status" data-testid="settings-status" className={status.kind === 'error' ? 'text-signal' : ''}>
        {status.kind === 'idle' && t('set.autosave')}
        {status.kind === 'saving' && t('settings.autosave_saving')}
        {status.kind === 'saved' && <span className="font-bold text-go">{t('settings.autosave_saved')}</span>}
        {status.kind === 'error' && t('settings.autosave_error', { error: status.message })}
      </span>
      {status.kind === 'error' && (
        <button type="button" className="min-h-9 rounded-md border border-line bg-panel-2 px-3 font-bold" onClick={onRetry}>
          {t('set.retry')}
        </button>
      )}
    </p>
  )
}

export function SettingsPage() {
  const t = useT()
  const loaded = useStore((s) => s.settings)
  const { patch, status, edit, flush } = useSettingsAutosave()
  const [layouts, setLayouts] = useState<string[]>([])
  const [sfxOn, setSfxOn] = useState(() => getSfxPrefs().enabled)

  useEffect(() => {
    api.layouts().then(
      (r) => setLayouts(r.layouts.map((l) => l.name)),
      () => undefined, // offline: the current layout is still listed
    )
  }, [])

  if (!loaded) return <p className="p-6 text-dim">{t('common.loading')}</p>
  const s = applyPatch(loaded, patch)
  const com = s.commentary
  const editCom = (commentary: Partial<CommentarySettings>) => edit({ commentary })
  const layoutNames = [...new Set([s.track.layout, ...layouts])]
  const aiKeyMissing = com.llm_enabled && !loaded.keys[com.llm_provider]

  const langSelect = (value: Language, onChange: (l: Language) => void, label: string, testId: string) => (
    <Field label={label}>
      <select className={input} value={value} data-testid={testId} onChange={(e) => onChange(e.target.value as Language)}>
        {LANGS.map((l) => (
          <option key={l} value={l}>
            {t(`language.${l}`)}
          </option>
        ))}
      </select>
    </Field>
  )

  return (
    <div className="mx-auto max-w-[1100px] p-4 pt-0 min-[900px]:grid min-[900px]:grid-cols-[13rem_minmax(0,1fr)] min-[900px]:gap-6">
      <div className="sticky top-0 z-10 -mx-4 mb-4 flex min-w-0 flex-col gap-2 self-start border-b border-line bg-track px-4 pb-2 pt-4 min-[900px]:mx-0 min-[900px]:mb-0 min-[900px]:border-0 min-[900px]:px-0">
        <h2 className="text-xl font-black uppercase tracking-widest">{t('settings.title')}</h2>
        <StatusLine status={status} onRetry={() => void flush()} />
        <nav aria-label={t('set.nav')} className="flex gap-2 overflow-x-auto min-[900px]:flex-col">
          {SECTIONS.map((x) => (
            <button
              key={x.id}
              type="button"
              className="min-h-9 shrink-0 whitespace-nowrap rounded-md border border-line bg-panel px-3 text-left text-sm font-bold hover:border-amber"
              onClick={() => document.getElementById(`settings-${x.id}`)?.scrollIntoView?.({ block: 'start' })}
            >
              {t(x.title)}
            </button>
          ))}
        </nav>
      </div>

      <div className="flex min-w-0 flex-col gap-6 min-[900px]:pt-4">
        <Section id="sound" title={t('set.sound')}>
          <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            <Check label={t('settings.commentary_enabled')} checked={com.enabled} onChange={(enabled) => editCom({ enabled })} />
            <Check
              label={t('settings.tts_enabled')}
              hint={com.tts_enabled && !loaded.keys.elevenlabs ? t('set.key_needed', { name: 'ElevenLabs' }) : undefined}
              checked={com.tts_enabled}
              onChange={(tts_enabled) => editCom({ tts_enabled })}
            />
            <Check
              label={t('settings.llm_enabled')}
              hint={aiKeyMissing ? t('set.key_needed', { name: com.llm_provider === 'openai' ? 'OpenAI' : 'Anthropic' }) : undefined}
              checked={com.llm_enabled}
              onChange={(llm_enabled) => editCom({ llm_enabled })}
            />
            <Check
              label={t('set.sfx')}
              checked={sfxOn}
              onChange={(on) => {
                setSfxEnabled(on) // kept in this browser, not on the server
                setSfxOn(on)
              }}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('settings.verbosity')}>
              <select className={input} value={com.verbosity} onChange={(e) => editCom({ verbosity: e.target.value as Verbosity })}>
                {VERBOSITY.map((v) => (
                  <option key={v} value={v}>
                    {t(`verbosity.${v}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('settings.audio_output')}>
              <select
                className={input}
                value={com.audio_output}
                onChange={(e) => editCom({ audio_output: e.target.value as 'browser' | 'local' })}
              >
                <option value="browser">{t('settings.audio_browser')}</option>
                <option value="local">{t('settings.audio_local')}</option>
              </select>
            </Field>
          </div>
          <Fold title={t('set.advanced')} testId="sound-advanced">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('settings.llm_provider')}>
                <select
                  className={input}
                  data-testid="llm-provider"
                  value={com.llm_provider}
                  onChange={(e) => editCom({ llm_provider: e.target.value as CommentarySettings['llm_provider'] })}
                >
                  <option value="anthropic">Anthropic</option>
                  <option value="openai">OpenAI</option>
                </select>
              </Field>
              <Field label={t('settings.voice_id')}>
                <input
                  className={input}
                  value={com.voice_id ?? ''}
                  placeholder={t('settings.voice_default')}
                  onChange={(e) => editCom({ voice_id: e.target.value || null })}
                />
              </Field>
              <NumField
                label={t('settings.session_budget')}
                min={0}
                max={MAX_BUDGET}
                value={com.session_char_budget}
                onChange={(session_char_budget) => editCom({ session_char_budget })}
              />
              <NumField
                label={t('settings.monthly_budget')}
                min={0}
                max={MAX_BUDGET}
                value={com.monthly_char_budget}
                onChange={(monthly_char_budget) => editCom({ monthly_char_budget })}
              />
            </div>
            <h4 className="mb-2 mt-4 text-xs uppercase tracking-widest text-dim">{t('settings.keys')}</h4>
            <div className="flex flex-wrap gap-2">
              <KeyBadge ok={loaded.keys.elevenlabs} label="ElevenLabs" />
              <KeyBadge ok={loaded.keys.anthropic} label="Anthropic" />
              <KeyBadge ok={loaded.keys.openai} label="OpenAI" />
            </div>
            <p className="mt-2 text-sm text-dim">{t('settings.keys_hint')}</p>
          </Fold>
        </Section>

        <Section id="rules" title={t('rules.title')}>
          <p className="text-sm text-dim">{t('rules.hint')}</p>
          <div className="flex flex-col gap-5" data-testid="race-rules">
            <PitRulesFields value={s.race.pits} onChange={(pits) => edit({ pits: changedFields(s.race.pits, pits) })} />
            <IncidentRulesFields
              value={s.race.incidents}
              onChange={(incidents) => edit({ incidents: changedFields(s.race.incidents, incidents) })}
            />
          </div>
        </Section>

        <Section id="track" title={t('set.track')}>
          <Field label={t('set.layout')}>
            <select
              className={input}
              value={s.track.layout}
              data-testid="track-layout"
              onChange={(e) => edit({ track: { layout: e.target.value } })}
            >
              {layoutNames.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Field>
          <p className="text-sm text-dim">
            {t('set.layout_hint')}{' '}
            <a className="font-bold text-ink underline" href="#/track">
              {t('set.layout_link')}
            </a>
          </p>
          <Check
            label={t('set.auto_connect')}
            hint={t('set.auto_connect_hint')}
            checked={s.track.auto_connect ?? false}
            testId="auto-connect"
            onChange={(auto_connect) => edit({ track: { auto_connect } })}
          />
          <p className="text-sm text-dim">
            {t('set.cars_hint')}{' '}
            <a className="font-bold text-ink underline" href="#/garage" data-testid="garage-link">
              {t('set.cars_link')}
            </a>
          </p>
        </Section>

        <Section id="language" title={t('settings.language')}>
          <div className="grid gap-4 sm:grid-cols-2">
            {langSelect(s.ui_language, (ui_language) => edit({ ui_language }), t('settings.ui_language'), 'ui-language')}
            {langSelect(com.language, (language) => editCom({ language }), t('settings.commentary_language'), 'commentary-language')}
          </div>
        </Section>

        <Section id="shortcuts" title={t('shortcuts.title')}>
          <Fold title={t('set.shortcuts_show')}>
            <ShortcutsSection />
          </Fold>
        </Section>

        <Section id="backup" title={t('set.backup')}>
          <ImportExport />
        </Section>
      </div>
    </div>
  )
}
