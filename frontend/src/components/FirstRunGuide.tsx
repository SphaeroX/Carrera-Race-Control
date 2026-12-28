import { useEffect } from 'react'
import { useT } from '../i18n/useT'
import type { TKey } from '../i18n'
import { setGuide, useGuide } from '../lib/firstRun'
import { useStore } from '../lib/store'

/** Three steps to the first race, with what is done already. Gone after the first start. */
export function FirstRunGuide() {
  const t = useT()
  const on = useGuide()
  const connected = useStore((s) => s.connection.status === 'connected')
  const drivers = useStore((s) => Object.keys(s.assignments).length > 0)
  const starting = useStore((s) => s.race.phase === 'starting')
  useEffect(() => {
    if (on && starting) setGuide(false)
  }, [on, starting])
  if (!on) return null
  const steps: { key: TKey; done: boolean }[] = [
    { key: 'rc.guide.connect', done: connected },
    { key: 'rc.guide.who', done: drivers },
    { key: 'rc.guide.start', done: false },
  ]
  const next = steps.findIndex((s) => !s.done)
  return (
    <section
      aria-label={t('rc.guide.title')}
      data-testid="first-run-guide"
      className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg border border-amber bg-amber/10 pl-4 max-[599px]:pb-3"
    >
      <h2 className="font-black text-amber max-[599px]:w-full max-[599px]:pt-3">{t('rc.guide.title')}</h2>
      <ol className="flex flex-1 flex-wrap gap-x-6 gap-y-1">
        {steps.map((s, i) => (
          <li
            key={s.key}
            data-done={s.done}
            aria-current={i === next ? 'step' : undefined}
            className={`flex items-center gap-2 ${s.done ? 'text-dim' : i === next ? 'font-bold' : ''}`}
          >
            <span
              aria-hidden
              className={`flex h-6 w-6 items-center justify-center rounded-full text-sm font-black ${s.done ? 'bg-go text-black' : i === next ? 'bg-amber text-black' : 'border border-dim'}`}
            >
              {s.done ? '✓' : i + 1}
            </span>
            {t(s.key)}
            {s.done && <span className="sr-only">({t('rc.guide.done')})</span>}
          </li>
        ))}
      </ol>
      <button
        type="button"
        data-testid="guide-dismiss"
        aria-label={t('rc.guide.dismiss')}
        title={t('rc.guide.dismiss')}
        className="min-h-11 min-w-11 text-xl text-dim hover:text-ink"
        onClick={() => setGuide(false)}
      >
        ×
      </button>
    </section>
  )
}
