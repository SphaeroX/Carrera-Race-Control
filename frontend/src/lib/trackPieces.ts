// Carrera Digital 124/132 / Evolution track sections with their real dimensions: builds the
// centre line from a list of sections, and repairs a list (from a photo) so that the lap closes.
// Units: mm and degrees; x right, y down, so a right turn is a positive angle.

import type { Pt } from './geometry'
import type { DetectedPiece, PieceKind, TrackPiece } from './types'

export const TRACK_WIDTH = 198

interface Shape {
  /** Straight: its length. */
  mm: number
  /** Curve: centre line radius (0 = straight) and angle of one section. */
  radius: number
  angle: number
}
const straight = (mm: number): Shape => ({ mm, radius: 0, angle: 0 })
// Curve n fits around curve n - 1, so its inner radius is n track widths.
const curve = (n: number, angle: number): Shape => {
  const radius = TRACK_WIDTH * (n + 0.5)
  return { mm: (radius * angle * Math.PI) / 180, radius, angle }
}

export const SHAPES: Record<PieceKind, Shape> = {
  straight: straight(345),
  straight_third: straight(115),
  straight_quarter: straight(86.25),
  start: straight(345),
  check_lane: straight(345),
  lane_change: straight(345),
  crossing: straight(345),
  curve_1_60: curve(1, 60),
  curve_1_30: curve(1, 30),
  curve_2_30: curve(2, 30),
  curve_3_30: curve(3, 30),
  curve_4_15: curve(4, 15),
}
export const KINDS = Object.keys(SHAPES) as PieceKind[]
export const isCurve = (kind: PieceKind) => SHAPES[kind].radius > 0

/** A section in the editor. */
export interface EditorPiece extends TrackPiece {
  /** Centre in the photo: y in 0..1, x scaled by the aspect ratio of the image. */
  at?: Pt
  /** The model was not sure about it. */
  unsure?: boolean
  /** Changed or added to close the lap: the user should check it. */
  adjusted?: boolean
}

export const fromDetected = (list: DetectedPiece[], aspect: number): EditorPiece[] =>
  list.map(({ kind, turn, x, y, sure }) => ({ kind, turn, at: [x * aspect, y], unsure: sure === false }))
export const toStored = (list: EditorPiece[]): TrackPiece[] => list.map(({ kind, turn }) => ({ kind, turn }))

const signedAngle = (p: TrackPiece) => (p.turn === 'left' ? -1 : 1) * SHAPES[p.kind].angle
const rad = (deg: number) => (deg * Math.PI) / 180

interface Pose {
  x: number
  y: number
  heading: number
}
/** Pose after driving the fraction `t` of a section. */
function advance(p: Pose, piece: TrackPiece, t = 1): Pose {
  const { mm, radius } = SHAPES[piece.kind]
  const turn = signedAngle(piece) * t
  const chord = radius > 0 ? 2 * radius * Math.sin(rad(Math.abs(turn) / 2)) : mm * t
  const dir = rad(p.heading + turn / 2)
  return { x: p.x + chord * Math.cos(dir), y: p.y + chord * Math.sin(dir), heading: p.heading + turn }
}

/** The same lap driven the other way round, still starting with the first section. */
export function reversePieces(pieces: EditorPiece[], heading: number): { pieces: EditorPiece[]; heading: number } {
  if (pieces.length === 0) return { pieces, heading }
  const flipped = pieces.map((p) => (p.turn ? { ...p, turn: p.turn === 'left' ? ('right' as const) : ('left' as const) } : p))
  return {
    pieces: [flipped[0], ...flipped.slice(1).reverse()],
    heading: (heading + signedAngle(pieces[0]) + 180) % 360,
  }
}

/** Degrees to the nearest closed lap (a multiple of 360, 0 for a figure of eight). */
const turnError = (heading: number) => Math.abs(heading - 360 * Math.round(heading / 360))
/**
 * Sections have some play in their joints: what a real track of n sections can absorb. Enough
 * for a radius 2 figure of eight (64 mm), less than the shortest section.
 */
const play = (n: number) => Math.min(75, 3 * n)

export interface Closure {
  gapMm: number
  turnError: number
  closed: boolean
}
export function closure(pieces: TrackPiece[]): Closure {
  let p: Pose = { x: 0, y: 0, heading: 0 }
  for (const piece of pieces) p = advance(p, piece)
  const gapMm = Math.hypot(p.x, p.y)
  const err = turnError(p.heading)
  return { gapMm, turnError: err, closed: pieces.length > 2 && err < 0.01 && gapMm <= play(pieces.length) }
}

export interface BuiltTrack extends Closure {
  /** Dense centre line in mm, from the first section. */
  path: Pt[]
  /** Start of each section with its heading in degrees and its index in `path`; its middle. */
  joints: { at: Pt; heading: number; from: number }[]
  mids: Pt[]
  /** Lap length of the centre line. */
  lengthMm: number
}

/** Lay the sections one after the other. The play of a closed lap is spread over all joints. */
export function buildTrack(pieces: TrackPiece[], heading = 0): BuiltTrack {
  const c = closure(pieces)
  const total = pieces.reduce((sum, p) => sum + SHAPES[p.kind].mm, 0)
  let end: Pose = { x: 0, y: 0, heading }
  for (const p of pieces) end = advance(end, p)
  let done = 0
  const fix = (q: Pose, mm: number): Pt => (c.closed ? [q.x - (end.x * mm) / total, q.y - (end.y * mm) / total] : [q.x, q.y])
  const path: Pt[] = []
  const joints: BuiltTrack['joints'] = []
  const mids: Pt[] = []
  let pose: Pose = { x: 0, y: 0, heading }
  for (const piece of pieces) {
    const { mm, radius } = SHAPES[piece.kind]
    const steps = Math.ceil(mm / (radius > 0 ? 30 : 60))
    joints.push({ at: fix(pose, done), heading: pose.heading, from: path.length })
    for (let k = 0; k < steps; k++) path.push(fix(advance(pose, piece, k / steps), done + (mm * k) / steps))
    mids.push(fix(advance(pose, piece, 0.5), done + mm / 2))
    pose = advance(pose, piece)
    done += mm
  }
  if (!c.closed && pieces.length > 0) path.push([pose.x, pose.y])
  return { ...c, path, joints, mids, lengthMm: total }
}

// ------------------------------------------------------------------ comparison with the photo

/** Solve a small linear system (Gauss with pivoting); null when it is singular. */
function solve(a: number[][], b: number[]): number[] | null {
  const n = b.length
  const m = a.map((row, i) => [...row, b[i]])
  for (let c = 0; c < n; c++) {
    let best = c
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[best][c])) best = r
    if (Math.abs(m[best][c]) < 1e-9) return null
    ;[m[c], m[best]] = [m[best], m[c]]
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = m[r][c] / m[c][c]
      for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k]
    }
  }
  return m.map((row, i) => row[n] / row[i])
}

/**
 * How badly the built track matches the places seen in the photo: RMS distance in image
 * fractions after the best perspective view. Null with too few places.
 */
export function photoError(pieces: EditorPiece[]): number | null {
  const { mids } = buildTrack(pieces)
  const pairs = pieces.flatMap((p, i) => (p.at ? [{ m: [mids[i][0] / 1000, mids[i][1] / 1000] as Pt, at: p.at }] : []))
  if (pairs.length < 6) return null
  const ata = Array.from({ length: 8 }, () => new Array<number>(8).fill(0))
  const atb = new Array<number>(8).fill(0)
  const add = (row: number[], v: number) => {
    for (let i = 0; i < 8; i++) {
      atb[i] += row[i] * v
      for (let j = 0; j < 8; j++) ata[i][j] += row[i] * row[j]
    }
  }
  for (const { m, at } of pairs) {
    add([m[0], m[1], 1, 0, 0, 0, -m[0] * at[0], -m[1] * at[0]], at[0])
    add([0, 0, 0, m[0], m[1], 1, -m[0] * at[1], -m[1] * at[1]], at[1])
  }
  for (let i = 0; i < 8; i++) ata[i][i] += 1e-6
  const h = solve(ata, atb)
  if (!h) return null
  let sum = 0
  for (const { m, at } of pairs) {
    const w = h[6] * m[0] + h[7] * m[1] + 1
    if (Math.abs(w) < 1e-6) return 1
    const x = (h[0] * m[0] + h[1] * m[1] + h[2]) / w
    const y = (h[3] * m[0] + h[4] * m[1] + h[5]) / w
    sum += (x - at[0]) ** 2 + (y - at[1]) ** 2
  }
  return Math.min(1, Math.sqrt(sum / pairs.length))
}

/** Total turning of a closed polygon in degrees; positive = clockwise on screen. */
function polygonTurn(pts: Pt[]): number {
  let sum = 0
  for (let i = 0; i < pts.length; i++) {
    const [a, b, c] = [pts[i], pts[(i + 1) % pts.length], pts[(i + 2) % pts.length]]
    const u = [b[0] - a[0], b[1] - a[1]]
    const v = [c[0] - b[0], c[1] - b[1]]
    sum += Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])
  }
  return (sum * 180) / Math.PI
}

/** Whether the built track lies in the photo as it is (towards 1) or as its mirror image (-1). */
function orientation(pieces: EditorPiece[]): number {
  const { mids } = buildTrack(pieces)
  const pairs = pieces.flatMap((p, i) => (p.at ? [[...mids[i], ...p.at]] : []))
  const mean = [0, 1, 2, 3].map((k) => pairs.reduce((s, q) => s + q[k], 0) / pairs.length)
  const cov = (a: number, b: number) => pairs.reduce((s, q) => s + (q[a] - mean[a]) * (q[b] - mean[b]), 0)
  const spread = Math.sqrt((cov(0, 0) * cov(1, 1) - cov(0, 1) ** 2) * (cov(2, 2) * cov(3, 3) - cov(2, 3) ** 2))
  return spread > 0 ? (cov(0, 2) * cov(1, 3) - cov(0, 3) * cov(1, 2)) / spread : 0
}

/** Swap left and right everywhere when the places in the photo show the lap the other way round. */
export function fixMirrored(pieces: EditorPiece[]): EditorPiece[] {
  const places = pieces.flatMap((p) => (p.at ? [p.at] : []))
  if (places.length < 6) return pieces
  const seen = polygonTurn(places)
  const listed = pieces.reduce((sum, p) => sum + signedAngle(p), 0)
  const mirrored =
    Math.abs(seen) >= 270 && Math.abs(listed) >= 180 ? seen * listed < 0 : orientation(pieces) < -0.2 // figure of eight
  if (!mirrored) return pieces
  return pieces.map((p) => (p.turn ? { ...p, turn: p.turn === 'left' ? 'right' : 'left' } : p))
}

/** Heading of the first section (steps of 15°) that turns the track the way the photo shows it. */
export function photoHeading(pieces: EditorPiece[]): number {
  const { mids } = buildTrack(pieces)
  const pairs = pieces.flatMap((p, i) => (p.at ? [{ m: mids[i], at: p.at }] : []))
  if (pairs.length < 3) return 0
  const mean = (pts: Pt[]): Pt => [pts.reduce((s, q) => s + q[0], 0) / pts.length, pts.reduce((s, q) => s + q[1], 0) / pts.length]
  const cm = mean(pairs.map((p) => p.m))
  const ca = mean(pairs.map((p) => p.at))
  let dot = 0
  let cross = 0
  for (const { m, at } of pairs) {
    const [mx, my, ax, ay] = [m[0] - cm[0], m[1] - cm[1], at[0] - ca[0], at[1] - ca[1]]
    dot += mx * ax + my * ay
    cross += mx * ay - my * ax
  }
  return Math.round((Math.atan2(cross, dot) * 180) / Math.PI / 15) * 15
}

// ------------------------------------------------------------------ closing the lap

const PLAIN: PieceKind[] = ['straight', 'straight_third', 'straight_quarter']
const CURVES: PieceKind[] = ['curve_1_60', 'curve_1_30', 'curve_2_30', 'curve_3_30', 'curve_4_15']
const MAX_EDITS = 5
const BEAM = 40

interface State {
  pieces: EditorPiece[]
  cost: number
}

/**
 * Distance in the photo from the section before `i` to section `i`, compared with what their
 * lengths and the other sections around them suggest: about 1 is right, 2 means that a section
 * between them was missed, near 0 that one section was listed twice. Null when it cannot be told.
 */
export function photoSpacing(pieces: EditorPiece[]): (number | null)[] {
  const n = pieces.length
  const scale = pieces.map((b, i) => {
    const a = pieces[(i - 1 + n) % n]
    // Short sections lie closer together than the places are accurate.
    if (!a.at || !b.at || SHAPES[a.kind].mm + SHAPES[b.kind].mm < 400) return null
    return Math.hypot(b.at[0] - a.at[0], b.at[1] - a.at[1]) / ((SHAPES[a.kind].mm + SHAPES[b.kind].mm) / 2)
  })
  return scale.map((v, i) => {
    if (v === null) return null
    const around: number[] = []
    for (let k = 1; k <= Math.min(4, Math.floor((n - 1) / 2)); k++) {
      for (const w of [scale[(i + k) % n], scale[(i - k + n) % n]]) if (w !== null) around.push(w)
    }
    if (around.length < 3) return null
    around.sort((x, y) => x - y)
    const middle = around[Math.floor(around.length / 2)]
    return middle > 0 ? v / middle : null
  })
}

/** Every list one edit away, with what the edit costs: likely misreadings are cheap. */
function edits({ pieces, cost }: State): State[] {
  const out: State[] = []
  const n = pieces.length
  const spacing = photoSpacing(pieces)
  const put = (i: number, remove: number, insert: EditorPiece[], price: number) =>
    out.push({ pieces: [...pieces.slice(0, i), ...insert, ...pieces.slice(i + remove)], cost: cost + price })
  // A section seen in the photo is there, unless two of them lie on the same spot.
  const removal = (i: number) => {
    if (!pieces[i].at) return 1.2
    if (Math.min(spacing[i] ?? 1, spacing[(i + 1) % n] ?? 1) < 0.5) return 0.8
    return pieces[i].unsure ? 1.5 : 2.5
  }
  pieces.forEach((p, i) => {
    const change = p.unsure ? 0.7 : 1
    if (PLAIN.includes(p.kind)) {
      for (const kind of PLAIN) if (kind !== p.kind) put(i, 1, [{ ...p, kind, adjusted: true }], change)
      put(i, 1, [], removal(i))
    } else if (p.turn) {
      for (const kind of CURVES) {
        if (kind === p.kind) continue
        put(i, 1, [{ ...p, kind, adjusted: true }], change * (SHAPES[kind].angle === SHAPES[p.kind].angle ? 1 : 1.5))
      }
      put(i, 1, [{ ...p, turn: p.turn === 'left' ? 'right' : 'left', adjusted: true }], 2 * change)
      put(i, 1, [], removal(i) + 0.3)
    }
  })
  // From 1: a section missing at the end of the lap goes there, not in front of the first one.
  for (let i = 1; i <= n; i++) {
    const gap = spacing[i % n]
    const price = gap === null ? 1.2 : gap > 1.5 ? 0.6 : 1.6
    for (const kind of PLAIN) put(i, 0, [{ kind, turn: null, adjusted: true }], price)
    // A missed section is one of a row: only repeat the curve next to it.
    const near = [pieces[(i - 1 + n) % n], pieces[i % n]].filter((p) => p.turn)
    const seen = new Set<string>()
    for (const p of near) {
      const key = `${p.kind}${p.turn}`
      if (!seen.has(key)) put(i, 0, [{ kind: p.kind, turn: p.turn, adjusted: true }], price)
      seen.add(key)
    }
  }
  return out
}

/** Same track whatever the order of plain straights that follow each other. */
function shapeKey(pieces: EditorPiece[]): string {
  let run: string[] = []
  let key = ''
  for (const p of pieces) {
    if (PLAIN.includes(p.kind)) run.push(p.kind)
    else {
      key += `${run.sort().join()}|${p.kind}${p.turn ?? ''}|`
      run = []
    }
  }
  return key + run.sort().join()
}

/** Distance from a closed lap, in edits: roughly one per straight or 30° missing. */
function openness(pieces: EditorPiece[]): number {
  const c = closure(pieces)
  return c.closed ? 0 : 0.5 + c.gapMm / 345 + c.turnError / 30
}

const TIME_LIMIT_MS = 3000 // runs while the page waits
const CLOSED_BONUS = 1
const PHOTO_WEIGHT = 40 // 0.025 of the image off counts like one edit

/**
 * The list closest to `pieces` whose lap closes: fewest, likeliest corrections, and among those
 * the one that matches the photo best. A list that closes already is only changed when the photo
 * clearly shows something else (the same section missed on both sides). Null when a few
 * corrections are not enough. Special sections (start, check lane, lane change, crossing) are
 * never touched.
 */
export function closeLap(pieces: EditorPiece[]): EditorPiece[] | null {
  if (pieces.length < 3) return null
  // Against the photo: how far off the sections are, plus one per obvious gap or double.
  const photo = (list: EditorPiece[]) =>
    PHOTO_WEIGHT * (photoError(list) ?? 0) + photoSpacing(list).filter((v) => v !== null && (v > 1.5 || v < 0.5)).length
  let beam: State[] = [{ pieces, cost: 0 }]
  // A lap that closes as it was read is most likely right.
  let best = closure(pieces).closed ? { pieces, score: photo(pieces) - CLOSED_BONUS } : null
  const seen = new Set([shapeKey(pieces)])
  const deadline = performance.now() + TIME_LIMIT_MS
  for (let depth = 0; depth < MAX_EDITS; depth++) {
    const top = best
    beam = beam.filter((s) => !top || s.cost + 0.6 < top.score)
    if (beam.length === 0) break
    const next: (State & { rank: number })[] = []
    for (const s of beam) {
      if (performance.now() > deadline) return best?.pieces ?? null
      for (const e of edits(s)) next.push({ ...e, rank: e.cost + 1.5 * openness(e.pieces) })
    }
    // Cheapest first: of all places in a row where a section can be added, keep the likeliest.
    next.sort((a, b) => a.rank - b.rank)
    const short: typeof next = []
    for (const e of next) {
      if (short.length >= BEAM * 4) break
      const key = shapeKey(e.pieces)
      if (seen.has(key)) continue
      seen.add(key)
      short.push(e)
    }
    const scored = short.map((s) => ({ ...s, rank: s.rank + photo(s.pieces) })).sort((a, b) => a.rank - b.rank)
    for (const s of scored) {
      if (closure(s.pieces).closed && (!best || s.rank < best.score)) best = { pieces: s.pieces, score: s.rank }
    }
    beam = scored.slice(0, BEAM)
  }
  return best?.pieces ?? null
}
