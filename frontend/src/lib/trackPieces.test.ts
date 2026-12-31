import { describe, expect, it } from 'vitest'
import type { Pt } from './geometry'
import { buildTrack, closeLap, closure, fixMirrored, photoError, photoHeading, type EditorPiece } from './trackPieces'
import type { PieceKind } from './types'

const p = (kind: PieceKind, turn: 'left' | 'right' | null = null): EditorPiece => ({ kind, turn })
const rep = (n: number, piece: EditorPiece) => Array.from({ length: n }, () => ({ ...piece }))
const S = p('straight')
const R1 = p('curve_1_60', 'right')

const oval = () => [p('start'), ...rep(3, S), ...rep(3, R1), ...rep(4, S), ...rep(3, R1)]
const R2 = p('curve_2_30', 'right')
const L2 = p('curve_2_30', 'left')
/** 287.5 mm: closes a lap with radius 2 corners to within 13 mm per side. */
const short = () => [p('straight_third'), ...rep(2, p('straight_quarter'))]
/** A winding track with both turning directions. */
const elbow = () => [
  p('start'), ...rep(2, S), ...short(), ...rep(3, R2), S, ...rep(3, R2), S, ...rep(3, L2),
  ...rep(6, R2), ...rep(3, S), ...short(), ...rep(3, R2),
]

/** Places in a photo taken at an angle: rotated and foreshortened towards the far edge. */
function photographed(pieces: EditorPiece[], jitter = 0): EditorPiece[] {
  const { mids } = buildTrack(pieces, 0)
  const xs = mids.map((m) => m[0])
  const ys = mids.map((m) => m[1])
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
  return pieces.map((piece, i) => {
    const u = (mids[i][0] - Math.min(...xs)) / span
    const v = (mids[i][1] - Math.min(...ys)) / span
    const w = 1 + 0.4 * v
    const at: Pt = [0.1 + (0.75 * u) / w + jitter * Math.sin(i * 7), 0.1 + (0.75 * v) / w + jitter * Math.cos(i * 5)]
    return { ...piece, at }
  })
}

const kinds = (list: EditorPiece[]) => list.map((x) => `${x.kind}${x.turn ?? ''}`).sort()

describe('track sections', () => {
  it('has the real dimensions: curve n fits around curve n - 1', () => {
    const half = (kind: PieceKind, n: number) => {
      const t = buildTrack(rep(n, p(kind, 'right')))
      return Math.round(Math.hypot(...t.path[t.path.length - 1]))
    }
    // Centre line diameters; the outer edge adds one track width: 0.8, 1.2, 1.6 and 2 m.
    expect([half('curve_1_60', 3), half('curve_1_30', 6), half('curve_2_30', 6), half('curve_3_30', 6), half('curve_4_15', 12)]).toEqual([
      594, 594, 990, 1386, 1782,
    ])
  })

  it('closes an oval and measures the lap', () => {
    const t = buildTrack(oval())
    expect(t.closed).toBe(true)
    expect(t.gapMm).toBeCloseTo(0, 6)
    expect(t.lengthMm).toBeCloseTo(8 * 345 + 2 * Math.PI * 297, 3)
    expect(t.joints).toHaveLength(14)
  })

  it('reports an open lap', () => {
    expect(closure(oval().slice(1))).toMatchObject({ gapMm: expect.closeTo(345, 6), closed: false })
    expect(closure(oval().slice(0, -1)).turnError).toBeCloseTo(60)
  })

  it('accepts a figure of eight', () => {
    const loop = (turn: 'left' | 'right') => rep(9, p('curve_2_30', turn))
    const c = closure([p('crossing'), S, ...loop('right'), S, p('crossing'), S, ...loop('left'), S])
    expect(c.turnError).toBeCloseTo(0)
    expect(c.closed).toBe(true)
  })
})

describe('closing a lap read from a photo', () => {
  it('leaves a closed lap alone', () => {
    const list = oval()
    expect(closeLap(list)).toBe(list)
  })

  it.each([
    ['a missed curve', oval, 5],
    ['a missed straight', oval, 9],
    ['a missed curve in a winding track', elbow, 11],
  ])('adds %s back', (_, make, drop) => {
    const real = photographed(make(), 0.004)
    const fixed = closeLap(real.filter((_, i) => i !== drop))!
    expect(kinds(fixed)).toEqual(kinds(real))
    expect(fixed.filter((x) => x.adjusted)).toHaveLength(1)
  })

  it('uses the photo to tell a missed straight from an extra one', () => {
    const real = photographed([p('start'), ...rep(2, S), ...rep(3, R1), ...rep(3, S), ...rep(3, R1)], 0.003)
    const missed = real.filter((_, i) => i !== 7)
    expect(kinds(closeLap(missed)!)).toEqual(kinds(real))
    const extra = [...real.slice(0, 7), { ...real[7], at: [real[7].at![0] + 0.01, real[7].at![1]] as Pt }, ...real.slice(7)]
    expect(kinds(closeLap(extra)!)).toEqual(kinds(real))
  })

  it('finds a section missed on both sides, although the lap closes', () => {
    const real = photographed(oval(), 0.004)
    const fixed = closeLap(real.filter((_, i) => i !== 2 && i !== 8))!
    expect(kinds(fixed)).toEqual(kinds(real))
    expect(fixed.findIndex((x) => x.adjusted)).toBe(2)
  })

  it('leaves a closed lap alone when the places are only roughly right', () => {
    for (const make of [oval, elbow]) {
      const real = photographed(make(), 0.015)
      expect(closeLap(real)).toBe(real)
    }
  })

  it('corrects misread radii', () => {
    const real = photographed(elbow(), 0.003)
    const wrong = real.map((x, i) => (i === 7 ? { ...x, kind: 'curve_3_30' as const } : x))
    const fixed = closeLap(wrong)!
    expect(kinds(fixed)).toEqual(kinds(real))
    expect(fixed[7].adjusted).toBe(true)
  })

  it('repairs several mistakes at once without touching special sections', () => {
    const real = photographed(elbow(), 0.003)
    const wrong = real
      .map((x, i) => (i === 2 ? { ...x, kind: 'straight_third' as const } : x))
      .filter((_, i) => i !== 11 && i !== 20)
    const fixed = closeLap(wrong)
    expect(fixed && closure(fixed).closed).toBe(true)
    expect(fixed!.filter((x) => x.kind === 'start')).toHaveLength(1)
  })

  it('adds a section missing at the end after the last one', () => {
    const fixed = closeLap(photographed(oval(), 0.003).slice(0, -1))!
    expect(fixed[0].kind).toBe('start')
    expect(fixed[13]).toMatchObject({ kind: 'curve_1_60', adjusted: true })
  })

  it('gives up on something that is no track', () => {
    expect(closeLap([p('start'), S])).toBeNull()
    expect(closeLap(rep(30, S))).toBeNull()
  })

  it('stays quick on a long track', () => {
    const long = photographed([p('start'), ...rep(11, S), ...rep(12, p('curve_4_15', 'right')), ...rep(12, S), ...rep(12, p('curve_4_15', 'right'))])
    const t0 = performance.now()
    expect(closeLap(long.filter((_, i) => i !== 14 && i !== 30))).not.toBeNull()
    expect(performance.now() - t0).toBeLessThan(5000)
  })
})

describe('matching the photo', () => {
  it('is exact for the right track, in perspective too', () => {
    expect(photoError(photographed(elbow()))).toBeLessThan(0.002)
    expect(photoError(elbow())).toBeNull()
  })

  it('swaps left and right when the photo shows the lap the other way round', () => {
    const real = photographed(elbow())
    const swapped = real.map((x) => ({ ...x, turn: x.turn && (x.turn === 'left' ? ('right' as const) : ('left' as const)) }))
    expect(fixMirrored(swapped)).toEqual(real)
    expect(fixMirrored(real)).toBe(real)
  })

  it('does so for a figure of eight too, whose turns add up to nothing', () => {
    const loop = (turn: 'left' | 'right') => rep(9, p('curve_2_30', turn))
    const real = photographed([p('crossing'), S, ...loop('right'), S, p('crossing'), S, ...loop('left'), S], 0.005)
    expect(fixMirrored(real)).toBe(real)
    const swapped = real.map((x) => ({ ...x, turn: x.turn && (x.turn === 'left' ? ('right' as const) : ('left' as const)) }))
    expect(fixMirrored(swapped)).toEqual(real)
  })

  it('turns the track the way it lies in the photo', () => {
    const { mids } = buildTrack(oval(), 90)
    const list = oval().map((x, i) => ({ ...x, at: [mids[i][0] / 6000 + 0.5, mids[i][1] / 6000 + 0.1] as Pt }))
    expect(photoHeading(list)).toBe(90)
  })
})
