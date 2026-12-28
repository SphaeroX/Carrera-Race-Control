import { useState } from 'react'
import { useT } from '../../i18n/useT'
import { api } from '../../lib/api'
import { notifyError } from '../../lib/errors'
import { activeProgram, currentSpec, gridResult, useEventUi } from '../../lib/eventStore'
import { formatClock } from '../../lib/format'
import { useStore } from '../../lib/store'
import type { EventState, SessionSpec } from '../../lib/types'
import { sessionTitle } from './ProgramEditor'

const btn = 'rounded-md px-3 py-1 text-sm font-bold uppercase tracking-wide disabled:cursor-not-allowed disabled:opacity-35'

function specSummary(t: ReturnType<typeof useT>, s: SessionSpec): string {
  const mode = s.kind === 'qualifying' ? 'timed' : s.mode
  if (mode === 'laps') return t('ev.laps_count', { count: s.target_laps })
  if (mode === 'timed') return formatClock(s.duration_s * 1000)
  return t('mode.practice')
}

/**
 * Compact session runner for the dashboard: start an event, see the running session and move on.
 * Renders nothing until a program exists or an event is active, so it costs no space otherwise.
 */
export function SessionBar() {
  const t = useT()
  const race = useStore((s) => s.race)
  const event = useEventUi((s) => s.event)
  const programs = useEventUi((s) => s.programs)
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState(false)
  const program = activeProgram(event, programs)
  const spec = currentSpec(event, programs)
  const live = race.phase === 'starting' || race.phase === 'running' || race.phase === 'paused'

  const run = async (fn: () => Promise<EventState>) => {
    setBusy(true)
    try {
      useEventUi.getState().setEvent(await fn())
    } catch (e) {
      notifyError(e)
    }
    setBusy(false)
  }

  let body = null
  if (event?.program_id && program && spec) {
    const total = program.sessions.length
    const index = event.current_index
    const grid = gridResult(event, spec)
    body = (
      <>
        <span className="text-xs font-bold uppercase tracking-widest text-dim">{program.name}</span>
        <span data-testid="session-label" className="text-base font-black uppercase tracking-wide">
          {t('ev.session_label', { n: index + 1, total, kind: sessionTitle(t, spec), spec: specSummary(t, spec) })}
        </span>
        {grid && race.phase === 'idle' && (
          <span data-testid="session-grid" className="min-w-0 flex-1 basis-40 truncate text-sm text-dim">
            {t('ev.grid')}: {grid.classification.slice(0, 6).map((r) => `${r.position}. ${r.name}`).join(' · ')}
          </span>
        )}
        <span className="ml-auto flex gap-2">
          <button
            type="button"
            data-testid="next-session"
            className={`${btn} bg-amber text-black`}
            disabled={busy || live || index + 1 >= total}
            onClick={() => void run(() => api.nextSession(spec.id))}
          >
            {t('ev.next_session')}
          </button>
          <button
            type="button"
            data-testid="stop-event"
            className={`${btn} border border-line bg-panel-2 text-ink`}
            disabled={busy}
            onClick={() => void run(() => api.stopEvent())}
          >
            {t('ev.stop_event')}
          </button>
        </span>
      </>
    )
  } else if (programs.length > 0) {
    const chosen = pick || programs[0].id
    body = (
      <>
        <span className="text-xs font-bold uppercase tracking-widest text-dim">{t('ev.title')}</span>
        <select
          aria-label={t('ev.pick_program')}
          data-testid="program-pick"
          className="rounded-md border border-line bg-panel-2 px-2 py-1 text-sm"
          value={chosen}
          onChange={(e) => setPick(e.target.value)}
        >
          {programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          data-testid="start-event"
          className={`${btn} bg-go text-black`}
          disabled={busy || live}
          onClick={() => void run(() => api.startEvent(chosen))}
        >
          {t('ev.start_event')}
        </button>
      </>
    )
  }

  return (
    body && (
      <section
        aria-label={t('ev.runner')}
        data-testid="session-bar"
        className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line bg-panel px-3 py-1"
      >
        {body}
      </section>
    )
  )
}
