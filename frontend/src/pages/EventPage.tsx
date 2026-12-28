import { useEffect, useState } from 'react'
import { ProgramEditor, sessionTitle } from '../components/event/ProgramEditor'
import type { TFunction } from '../i18n'
import { useFormat, useT } from '../i18n/useT'
import { api } from '../lib/api'
import { guarded } from '../lib/errors'
import { useEventUi } from '../lib/eventStore'
import { duplicateProgram, newProgram, programFromTemplate, TEMPLATES, type TemplateId } from '../lib/program'
import { useStore } from '../lib/store'
import type { EventProgram, Language, SessionSpec } from '../lib/types'

const btn = 'min-h-11 rounded-md border border-line bg-panel-2 px-3 py-2 text-sm font-bold uppercase hover:border-amber disabled:opacity-35'
const go = 'min-h-11 rounded-md bg-go px-5 py-2 font-bold uppercase text-black disabled:opacity-35'

/** "10 laps", "3 min" or "open end". */
function sessionLength(t: TFunction, lang: Language, s: Pick<SessionSpec, 'kind' | 'mode' | 'target_laps' | 'duration_s'>): string {
  const mode = s.kind === 'qualifying' ? 'timed' : s.mode
  if (mode === 'laps') return t('ev.laps_count', { count: s.target_laps })
  if (mode === 'practice') return t('evt.mode.practice')
  return t('evt.min', { n: (Math.round((s.duration_s / 60) * 10) / 10).toLocaleString(lang) })
}

export function EventPage() {
  const t = useT()
  const { lang } = useFormat()
  const programs = useEventUi((s) => s.programs)
  const event = useEventUi((s) => s.event)
  const phase = useStore((s) => s.race.phase)
  const freeRun = useStore((s) => s.race.free_run)
  const [editing, setEditing] = useState<{ program: EventProgram; isNew: boolean } | null>(null)
  const [name, setName] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    useEventUi
      .getState()
      .refresh()
      .catch(() => undefined)
      .finally(() => setLoaded(true))
  }, [])

  const live = (phase === 'starting' || phase === 'running' || phase === 'paused') && !freeRun
  const activeId = event?.program_id ?? null
  const canStart = !live && activeId === null

  const reload = async () => {
    const res = await guarded(() => api.programs())
    if (res) useEventUi.getState().setPrograms(res.programs)
  }
  const create = () => {
    const n = name.trim()
    if (!n) return
    setEditing({ program: newProgram(n, programs.map((p) => p.id)), isNew: true })
    setName('')
  }
  const fromTemplate = async (id: TemplateId) => {
    setBusy(true)
    if (await guarded(() => api.saveProgram(programFromTemplate(id, t(`evt.tpl.${id}`), programs)))) await reload()
    setBusy(false)
  }
  const start = async (id: string) => {
    setBusy(true)
    const ev = await guarded(() => api.startEvent(id))
    setBusy(false)
    if (!ev) return
    useEventUi.getState().setEvent(ev)
    window.location.assign('#/')
  }
  const stop = async () => {
    const ev = await guarded(() => api.stopEvent())
    if (ev) useEventUi.getState().setEvent(ev)
  }
  const duplicate = async (p: EventProgram) => {
    const copy = duplicateProgram(p, t('ev.copy_name', { name: p.name }), programs.map((x) => x.id))
    if (await guarded(() => api.saveProgram(copy))) await reload()
  }
  const remove = async (id: string) => {
    setConfirmDelete(null)
    const res = await guarded(() => api.deleteProgram(id))
    if (res) useEventUi.getState().setPrograms(res.programs)
  }

  return (
    <div className="mx-auto flex max-w-[1000px] flex-col gap-6 p-4" data-testid="event-page">
      <div>
        <h2 className="text-2xl font-black uppercase tracking-widest">{t('ev.title')}</h2>
        {!editing && <p className="mt-1 text-sm text-dim">{t('evt.intro')}</p>}
      </div>

      {editing ? (
        <ProgramEditor
          key={editing.program.id}
          program={editing.program}
          isNew={editing.isNew}
          canStart={canStart}
          onClose={() => setEditing(null)}
          onSaved={(saved, andStart) => {
            setEditing(null)
            void reload().then(() => (andStart ? start(saved.id) : undefined))
          }}
        />
      ) : (
        <>
          <section className="rounded-lg border border-line bg-panel p-4" aria-label={t('ev.programs')}>
            <h3 className="mb-3 text-sm font-bold uppercase tracking-widest text-dim">{t('ev.programs')}</h3>
            {loaded && programs.length === 0 && <p className="text-dim">{t('evt.none')}</p>}
            {live && programs.length > 0 && <p className="mb-3 text-sm text-gold">{t('evt.race_on')}</p>}
            <ul className="flex flex-col gap-3">
              {programs.map((p) => {
                const active = activeId === p.id
                return (
                  <li
                    key={p.id}
                    data-testid="program-row"
                    className={`flex flex-wrap items-center gap-3 rounded-md border bg-panel-2 p-3 ${active ? 'border-go' : 'border-line'}`}
                  >
                    <div className="min-w-52 flex-1">
                      <strong className="text-lg">{p.name}</strong>
                      {active && (
                        <span className="ml-2 rounded-full bg-go px-2 py-0.5 text-xs font-bold uppercase text-black">{t('ev.active')}</span>
                      )}
                      <div className="text-sm text-dim">
                        {p.sessions.map((s) => `${sessionTitle(t, s)} ${sessionLength(t, lang, s)}`).join(' → ')}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {active ? (
                        <>
                          <a className={`${go} inline-flex items-center`} href="#/" data-testid="go-to-race">
                            {t('evt.go_race')}
                          </a>
                          <button type="button" className={btn} data-testid="stop-event" onClick={() => void stop()}>
                            {t('ev.stop_event')}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className={go}
                          data-testid="start-event"
                          disabled={!canStart || busy}
                          title={activeId !== null ? t('evt.other_active') : undefined}
                          onClick={() => void start(p.id)}
                        >
                          {t('ev.start_event')}
                        </button>
                      )}
                      <button type="button" className={btn} onClick={() => setEditing({ program: p, isNew: false })}>
                        {t('ev.edit')}
                      </button>
                      <button type="button" className={btn} onClick={() => void duplicate(p)}>
                        {t('ev.duplicate')}
                      </button>
                      {confirmDelete === p.id ? (
                        <>
                          <button type="button" className={`${btn} bg-signal text-white`} data-testid="confirm-delete" onClick={() => void remove(p.id)}>
                            {t('ev.confirm_delete')}
                          </button>
                          <button type="button" className={btn} onClick={() => setConfirmDelete(null)}>
                            {t('common.cancel')}
                          </button>
                        </>
                      ) : (
                        <button type="button" className={`${btn} text-signal`} onClick={() => setConfirmDelete(p.id)}>
                          {t('ev.delete')}
                        </button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>

          <section className="rounded-lg border border-line bg-panel p-4" aria-label={t('evt.new')}>
            <h3 className="mb-3 text-sm font-bold uppercase tracking-widest text-dim">{t('evt.new')}</h3>
            <div className="mb-4 grid gap-3 sm:grid-cols-3">
              {(Object.keys(TEMPLATES) as TemplateId[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`template-${id}`}
                  disabled={busy}
                  className="flex min-h-20 flex-col justify-center gap-1 rounded-lg border border-line bg-panel-2 p-3 text-left hover:border-go disabled:opacity-35"
                  onClick={() => void fromTemplate(id)}
                >
                  <strong className="text-lg">+ {t(`evt.tpl.${id}`)}</strong>
                  <span className="text-sm text-dim">
                    {programFromTemplate(id, '', [])
                      .sessions.map((s) => `${t(`ev.kind.${s.kind}`)} ${sessionLength(t, lang, s)}`)
                      .join(' → ')}
                  </span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex min-w-52 flex-1 flex-col gap-1 text-xs uppercase tracking-widest text-dim">
                {t('evt.own')}
                <input
                  className="min-h-11 rounded-md border border-line bg-panel-2 px-3 py-2 text-base normal-case tracking-normal text-ink"
                  value={name}
                  maxLength={80}
                  placeholder={t('evt.own_placeholder')}
                  data-testid="new-program-name"
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && create()}
                />
              </label>
              <button type="button" className={btn} disabled={!name.trim()} data-testid="create-program" onClick={create}>
                {t('evt.plan')}
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  )
}
