import { useFormat, useT } from '../i18n/useT'
import { formatDateTime } from '../lib/format'
import { useStore } from '../lib/store'

/** One line: the record of the current layout; flashes gold when a `track_record` event arrives. */
export function TrackRecordPanel() {
  const t = useT()
  const f = useFormat()
  const record = useStore((s) => s.race.track_record)
  // Re-keying on the latest track_record event restarts the one-shot CSS animation.
  const flashKey = useStore((s) => [...s.events].reverse().find((e) => e.type === 'track_record')?.at ?? '')
  return (
    <section
      key={flashKey}
      data-testid="track-record"
      aria-label={t('record.title')}
      className={`flex shrink-0 items-baseline gap-x-3 overflow-hidden whitespace-nowrap rounded-lg border border-line bg-panel px-3 py-1.5 ${flashKey ? 'record-flash' : ''}`}
    >
      <h2 className="font-bold text-gold">{t('record.title')}</h2>
      {record ? (
        <>
          <span className="num text-xl font-bold text-gold" data-testid="track-record-time">
            {f.lap(record.lap_ms)}
          </span>
          <span
            className="truncate text-sm text-dim"
            title={t('record.holder', { name: record.holder_name, date: formatDateTime(record.set_at, f.lang) })}
          >
            <span className="font-bold text-ink">{record.holder_name}</span> {formatDateTime(record.set_at, f.lang)}
          </span>
        </>
      ) : (
        <span className="truncate text-sm text-dim">{t('record.none')}</span>
      )}
    </section>
  )
}
