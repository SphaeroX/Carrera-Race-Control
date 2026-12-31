import { useMemo, useState } from 'react'
import { useT } from '../../i18n/useT'
import { closeLap, closure, isCurve, KINDS, SHAPES, type EditorPiece } from '../../lib/trackPieces'
import type { PieceKind } from '../../lib/types'

interface Props {
  pieces: EditorPiece[]
  heading: number
  selected: number | null
  onSelect: (i: number | null) => void
  onChange: (pieces: EditorPiece[], heading?: number) => void
}

const btn =
  'min-h-11 rounded-md border border-line bg-panel-2 px-3 py-2 text-sm font-semibold hover:border-dim disabled:cursor-not-allowed disabled:opacity-40'
const field = 'min-h-11 rounded-md border border-line bg-panel-2 px-2 text-base text-ink'

/** Correct the sections one by one: kind, direction, order, and add or remove some. */
export function PieceEditor({ pieces, heading, selected, onSelect, onChange }: Props) {
  const t = useT()
  const [failed, setFailed] = useState<EditorPiece[] | null>(null)
  const state = useMemo(() => closure(pieces), [pieces])
  const length = pieces.reduce((sum, p) => sum + SHAPES[p.kind].mm, 0) / 1000
  const current = selected === null ? undefined : pieces[selected]
  const adjusted = pieces.filter((p) => p.adjusted).length

  const set = (i: number, patch: Partial<EditorPiece>) =>
    onChange(pieces.map((p, k) => (k === i ? { ...p, ...patch, adjusted: false, unsure: false } : p)))
  const setKind = (i: number, kind: PieceKind) => set(i, { kind, turn: isCurve(kind) ? (pieces[i].turn ?? 'right') : null })
  const add = () => {
    const at = selected === null ? pieces.length : selected + 1
    const like = current ?? pieces[pieces.length - 1]
    // The next section is mostly the same as the one before; there is only one start.
    const piece: EditorPiece =
      !like ? { kind: 'start', turn: null } : like.turn ? { kind: like.kind, turn: like.turn } : { kind: 'straight', turn: null }
    onChange([...pieces.slice(0, at), piece, ...pieces.slice(at)])
    onSelect(at)
  }
  const remove = () => {
    if (selected === null) return
    onChange(pieces.filter((_, k) => k !== selected))
    onSelect(pieces.length > 1 ? Math.min(selected, pieces.length - 2) : null)
  }
  const close = () => {
    const next = closeLap(pieces)
    setFailed(next ? null : pieces)
    if (!next) return
    onChange(next)
    onSelect(null) // the numbers may have moved
  }

  const counts = KINDS.map((kind) => ({ kind, n: pieces.filter((p) => p.kind === kind).length })).filter((c) => c.n > 0)

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-line bg-panel p-4" aria-label={t('pieces.title')}>
      <h3 className="text-sm font-bold uppercase tracking-widest text-dim">{t('pieces.title')}</h3>

      {pieces.length > 0 && (
        <p
          role="status"
          data-testid="piece-status"
          className={`rounded-md p-3 text-sm ${state.closed ? 'bg-go/15 text-go' : 'bg-signal/15 text-signal'}`}
        >
          {state.closed
            ? t('pieces.closed', { n: pieces.length, m: length.toFixed(1) })
            : t('pieces.open', { cm: Math.round(state.gapMm / 10), deg: Math.round(state.turnError) })}
        </p>
      )}
      {adjusted > 0 && <p className="rounded-md bg-amber/10 p-3 text-sm text-amber">{t('pieces.adjusted', { n: adjusted })}</p>}
      {!state.closed && pieces.length > 2 && (
        <button type="button" className={btn} onClick={close}>
          {t('pieces.close')}
        </button>
      )}
      {failed === pieces && (
        <p role="alert" className="text-sm text-signal">
          {t('pieces.close_failed')}
        </p>
      )}

      {current && selected !== null ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <button type="button" className={btn} aria-label={t('pieces.prev')} onClick={() => onSelect((selected - 1 + pieces.length) % pieces.length)}>
              ‹
            </button>
            <strong className="flex-1 text-center">{t('pieces.nth', { n: selected + 1, total: pieces.length })}</strong>
            <button type="button" className={btn} aria-label={t('pieces.next')} onClick={() => onSelect((selected + 1) % pieces.length)}>
              ›
            </button>
          </div>
          <label className="flex flex-col gap-1 text-xs uppercase tracking-widest text-dim">
            {t('pieces.kind')}
            <select
              className={`${field} normal-case tracking-normal`}
              value={current.kind}
              onChange={(e) => setKind(selected, e.target.value as PieceKind)}
            >
              {KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`piece.${kind}`)}
                </option>
              ))}
            </select>
          </label>
          {current.turn && (
            <button type="button" className={btn} onClick={() => set(selected, { turn: current.turn === 'left' ? 'right' : 'left' })}>
              ⇄ {t(current.turn === 'left' ? 'pieces.left' : 'pieces.right')}
            </button>
          )}
        </div>
      ) : (
        <p className="text-sm text-dim">{t(pieces.length > 0 ? 'pieces.hint' : 'pieces.empty')}</p>
      )}

      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn} onClick={add}>
          + {t(current ? 'pieces.add_after' : 'pieces.add')}
        </button>
        <button type="button" className={btn} disabled={!current} onClick={remove}>
          − {t('pieces.remove')}
        </button>
        <button type="button" className={btn} disabled={pieces.length === 0} onClick={() => onChange(pieces, (heading + 90) % 360)}>
          ↻ {t('pieces.rotate')}
        </button>
      </div>

      {counts.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">{t('pieces.parts')}</summary>
          <ul data-testid="piece-parts" className="mt-2 text-sm text-dim">
            {counts.map(({ kind, n }) => (
              <li key={kind}>
                {n} × {t(`piece.${kind}`)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
