import { useState } from 'react'
import { useT } from '../i18n/useT'
import { Modal } from './Modal'
import { WhoDriving } from './WhoDriving'

/** "Who's driving?" button with its dialog (race control, pit wall, result, first-run guide). */
export function WhoButton({ className, testId = 'open-who' }: { className: string; testId?: string }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" data-testid={testId} className={className} onClick={() => setOpen(true)}>
        {t('who.open')}
      </button>
      {open && (
        <Modal label={t('who.title')} onClose={() => setOpen(false)} width="max-w-5xl">
          <WhoDriving />
          <button
            type="button"
            className="mt-3 min-h-11 self-end rounded-md border border-line px-5 font-bold uppercase hover:border-amber"
            onClick={() => setOpen(false)}
          >
            {t('who.close')}
          </button>
        </Modal>
      )}
    </>
  )
}
