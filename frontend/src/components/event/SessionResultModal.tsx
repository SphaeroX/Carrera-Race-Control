import { useState } from 'react'
import { useT } from '../../i18n/useT'
import { api } from '../../lib/api'
import { guarded } from '../../lib/errors'
import { activeProgram, useEventUi } from '../../lib/eventStore'
import { Modal } from '../Modal'
import { Classification } from './Classification'
import { sessionTitle } from './ProgramEditor'

/** End-of-session classification with "Next session". Esc / Close dismisses. */
export function SessionResultModal() {
  const t = useT()
  const finished = useEventUi((s) => s.finished)
  const event = useEventUi((s) => s.event)
  const programs = useEventUi((s) => s.programs)
  const [busy, setBusy] = useState(false)
  const close = () => useEventUi.getState().showFinished(null)

  if (!finished) return null
  const program = activeProgram(event, programs)
  const spec = program?.sessions.find((s) => s.id === finished.session_id)
  const index = program ? program.sessions.findIndex((s) => s.id === finished.session_id) : -1
  const hasNext = !!program && index >= 0 && index + 1 < program.sessions.length
  const title = spec ? sessionTitle(t, spec) : t(`ev.kind.${finished.kind}`)

  const next = async () => {
    setBusy(true)
    const e = await guarded(() => (hasNext ? api.nextSession(finished.session_id) : api.stopEvent()))
    setBusy(false)
    if (e) {
      useEventUi.getState().setEvent(e)
      close()
    }
  }

  return (
    <Modal label={t('ev.result_title', { name: title })} onClose={close} width="max-w-2xl" testId="session-result">
        <h2 className="mb-1 text-2xl font-black uppercase tracking-widest">{t('ev.result_title', { name: title })}</h2>
        <p className="mb-3 text-sm text-dim">
          {t(finished.kind === 'race' ? 'ev.result_final' : 'ev.result_qualifying')}
        </p>
        <Classification rows={finished.classification} kind={finished.kind} />
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="rounded-md border border-line px-4 py-2 font-bold uppercase hover:border-amber" onClick={close}>
            {t('ev.close')}
          </button>
          <button
            type="button"
            autoFocus
            disabled={busy}
            data-testid="result-next"
            className="rounded-md bg-go px-5 py-2 font-bold uppercase text-black disabled:opacity-35"
            onClick={() => void next()}
          >
            {hasNext ? t('ev.next_session') : t('ev.finish_event')}
          </button>
        </div>
    </Modal>
  )
}
