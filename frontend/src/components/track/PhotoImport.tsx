import { useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { useT } from '../../i18n/useT'
import type { Pt } from '../../lib/geometry'
import { PhotoError, prepareImage, type PreparedPhoto } from '../../lib/photo'
import type { PhotoTrack } from '../../lib/photoTrack'
import { recognise } from '../../lib/recognise'
import { photoErrorMessage } from '../../lib/trackErrors'

interface Props {
  /** The document being edited: a change to it makes a running analysis pointless. */
  doc: unknown
  onFound: (track: PhotoTrack, photo: PreparedPhoto) => void
}

const ARROWS: Record<string, Pt> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
const KEY_STEP = 0.02
const inside = (v: number) => Math.min(1, Math.max(0, v))

type Phase = 'idle' | 'preparing' | 'analysing'

/** Photo -> track: choose a photo, tap the start section. Everything happens on this device. */
export function PhotoImport({ doc, onFound }: Props) {
  const t = useT()
  const id = useId()
  const [phase, setPhase] = useState<Phase>('idle')
  const [photo, setPhoto] = useState<PreparedPhoto | null>(null)
  const [tap, setTap] = useState<Pt | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busy = phase !== 'idle'
  const running = useRef<AbortController | null>(null)
  // Leaving, or editing by hand meanwhile: a late result must not replace that work.
  useEffect(() => () => running.current?.abort(), [doc])

  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // allow picking the same photo again
    if (!file) return
    setError(null)
    setTap(null)
    setPhase('preparing')
    try {
      setPhoto(await prepareImage(file))
    } catch (err) {
      setError(photoErrorMessage(err, t))
    } finally {
      setPhase('idle')
    }
  }

  const analyse = async (e: MouseEvent<HTMLButtonElement>) => {
    if (!photo) return
    const box = e.currentTarget.getBoundingClientRect()
    // From the keyboard the marker is the place.
    const at: Pt = e.detail === 0 ? (tap ?? [0.5, 0.5]) : [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height]
    const stop = new AbortController()
    running.current = stop
    setError(null)
    setTap(at)
    setPhase('analysing')
    try {
      const track = await recognise(photo, at, stop.signal)
      if (stop.signal.aborted) return
      if (!track) throw new PhotoError('photo_unrecognised')
      onFound(track, photo)
    } catch (err) {
      if (!stop.signal.aborted) setError(photoErrorMessage(err, t))
    } finally {
      setPhase('idle')
    }
  }

  const move = (e: KeyboardEvent<HTMLButtonElement>) => {
    const by = ARROWS[e.key]
    if (!by || busy) return
    e.preventDefault()
    setTap((at) => {
      const [x, y] = at ?? [0.5, 0.5]
      return [inside(x + by[0] * KEY_STEP), inside(y + by[1] * KEY_STEP)]
    })
  }

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-line bg-panel p-4" aria-labelledby={`${id}-t`}>
      <h3 id={`${id}-t`} className="text-sm font-bold uppercase tracking-widest text-dim">
        {t('editor.photo_title')}
      </h3>
      <p data-testid="photo-notice" className="text-sm text-dim">
        {t('editor.photo_notice')}
      </p>
      <p className="text-sm text-dim">{t('editor.photo_tip')}</p>
      <label
        className={`inline-flex min-h-12 cursor-pointer items-center justify-center rounded-md px-4 py-3 font-bold uppercase tracking-wide ${
          photo ? 'border border-line bg-panel-2' : 'bg-signal text-white'
        } ${busy ? 'pointer-events-none opacity-50' : ''}`}
      >
        {t(photo ? 'editor.photo_change' : 'editor.photo_choose')}
        <input
          data-testid="photo-input"
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          disabled={busy}
          onChange={(e) => void pick(e)}
        />
      </label>
      {photo && (
        <>
          <p className="font-semibold">{t('editor.photo_tap')}</p>
          <button
            type="button"
            data-testid="photo-tap"
            aria-label={`${t('editor.photo_tap')} ${t('editor.photo_keys')}`}
            onKeyDown={move}
            disabled={busy}
            onClick={(e) => void analyse(e)}
            className="relative block w-full cursor-crosshair overflow-hidden rounded-lg border border-line disabled:cursor-wait"
          >
            <img src={photo.dataUrl} alt="" className={`block w-full ${busy ? 'opacity-60' : ''}`} />
            {tap && (
              <span
                className="pointer-events-none absolute size-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-signal bg-white/60"
                style={{ left: `${tap[0] * 100}%`, top: `${tap[1] * 100}%` }}
              />
            )}
          </button>
        </>
      )}
      {busy && (
        <p role="status" className="text-sm text-dim">
          {phase === 'preparing' ? t('editor.photo_working') : t('editor.photo_analysing')}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-md bg-signal/15 p-3 text-sm text-signal">
          {error}
        </p>
      )}
    </section>
  )
}
