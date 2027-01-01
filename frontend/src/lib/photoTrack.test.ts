import { describe, expect, it } from 'vitest'
import { drawScene, type Scene } from '../test/trackScene'
import { findTrack } from './photoTrack'
import { closure } from './trackPieces'
import type { PieceKind, TrackPiece } from './types'

const p = (kind: PieceKind, turn: TrackPiece['turn'] = null): TrackPiece => ({ kind, turn })
const rep = (n: number, piece: TrackPiece) => Array.from({ length: n }, () => piece)
const S = p('straight')
const names = (list: TrackPiece[]) => list.map((x) => x.kind + (x.turn ? `:${x.turn}` : ''))
const mirrored = (list: TrackPiece[]) => [list[0], ...list.slice(1).reverse()].map((x) => (x.turn ? p(x.kind, x.turn === 'left' ? 'right' : 'left') : x))

const find = (list: TrackPiece[], opts: Partial<Scene>, at = 0.25) => {
  const { photo, place } = drawScene(list, opts)
  return { found: findTrack(photo, place(0, at), 200_000), place }
}
/** The sections in the order of the lap; the driving direction is not in the photo. */
const expectTrack = (list: TrackPiece[], opts: Partial<Scene>, at?: number) => {
  const { found, place } = find(list, opts, at)
  expect(found).not.toBeNull()
  expect(closure(found!.pieces).closed).toBe(true)
  expect([names(list), names(mirrored(list))]).toContainEqual(names(found!.pieces))
  const same = names(found!.pieces).join() === names(list).join()
  found!.pieces.forEach((piece, i) => {
    const [x, y] = place(same || i === 0 ? i : list.length - i)
    expect(Math.hypot(piece.at![0] / (4 / 3) - x, piece.at![1] - y)).toBeLessThan(0.03)
  })
}

describe('findTrack', () => {
  it('names the sections of an oval seen at an angle, with their places in the photo', () => {
    expectTrack([p('start'), S, S, ...rep(3, p('curve_1_60', 'right')), S, S, S, ...rep(3, p('curve_1_60', 'right'))], { tilt: 25, seed: 3 })
  }, 60_000)

  it('tells radius 3 from radius 1, on a carpet and with a car on the track', () => {
    expectTrack([p('start'), S, ...rep(6, p('curve_3_30', 'right')), S, S, ...rep(6, p('curve_3_30', 'right'))], { floor: 'carpet', cars: 1, seed: 5 })
  }, 60_000)

  const Q = p('straight_quarter')
  const loop = (kind: PieceKind, turn: 'left' | 'right') => rep(9, p(kind, turn))
  const eight = [p('start'), ...loop('curve_2_30', 'right'), S, p('crossing'), S, ...loop('curve_2_30', 'left'), S, p('crossing')]
  const crossings = (at: number, list: TrackPiece[], opts: Partial<Scene>) => {
    const { found } = find(list, opts, at)
    expect(closure(found!.pieces).closed).toBe(true)
    expect(found!.pieces[0].kind).toBe('start')
    expect(found!.pieces.filter((x) => x.turn)).toHaveLength(18)
    return found!.pieces.filter((x) => x.kind === 'crossing').length
  }

  it('goes straight on at a crossing', () => {
    expect(crossings(0.25, eight, { floor: 'light', tilt: 15, seed: 4 })).toBe(2)
  }, 60_000)

  it('does not take half a figure of eight for the lap', () => {
    expect(crossings(0.95, eight, { floor: 'light', tilt: 15, seed: 4 })).toBe(2)
  }, 60_000)

  it('finds a crossing between short sections', () => {
    const list = [p('start'), ...loop('curve_3_30', 'right'), S, Q, Q, p('crossing'), Q, Q, S, ...loop('curve_3_30', 'left'), S, Q, Q, p('crossing'), Q, Q]
    expect(crossings(0.25, list, { seed: 2 })).toBe(2)
  }, 60_000)

  it('works whichever way the track lies, and with the start line under the finger', () => {
    const bend = rep(3, p('curve_2_30', 'right'))
    expectTrack([p('start'), ...bend, S, S, S, ...bend, S, ...bend, S, S, S, ...bend], { turn: 90, tilt: 15 }, 0.5)
  }, 60_000)

  it('does not lose its way on a long lap that is narrow in the photo', () => {
    const list = [...'SSSrSrSSlSSrrSSSrSrSSlSSrr'].map((c, i) => (i === 0 ? p('start') : c === 'S' ? S : p('curve_1_60', c === 'r' ? 'right' : 'left')))
    expectTrack(list, { tilt: 30, seed: 7 })
  }, 90_000)

  it('gives back what it has when the time is over', () => {
    const { photo, place } = drawScene(eight, { floor: 'light', tilt: 15, seed: 4 })
    expect(findTrack(photo, place(0, 0.25), 0)!.path.length).toBeGreaterThan(100)
  }, 60_000)

  it('finds nothing on the floor', () => {
    const { photo } = drawScene([p('start'), S, ...rep(3, p('curve_1_60', 'right')), S, S, ...rep(3, p('curve_1_60', 'right'))], { floor: 'carpet' })
    expect(findTrack(photo, [0.02, 0.98])).toBeNull()
  }, 60_000)
})
