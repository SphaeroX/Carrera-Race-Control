// Finds the track in a photo and rebuilds it from Carrera sections. Plain image processing that
// runs in the browser: the photo is not sent anywhere.
//
// 1. From the place the user tapped, follow the track by its two edges until it comes back.
// 2. The track has the same width everywhere: that gives the camera angle, and the scale in mm.
// 3. Lay real sections along the line, keeping only laps that close, and pick the best match.

import type { Pt } from './geometry'
import { advance, buildTrack, closure, play, rad, SHAPES, signedAngle, solve, TRACK_WIDTH, type EditorPiece, type Pose } from './trackPieces'
import type { PieceKind, TrackPiece } from './types'

export interface Pixels {
  data: ArrayLike<number> // RGBA
  width: number
  height: number
}
export interface PhotoTrack {
  /** Centre line in fractions of the image, from the tapped place. */
  path: Pt[]
  /** The sections, beginning with the tapped one; empty when no lap fits. */
  pieces: EditorPiece[]
}

const wrapAngle = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const median = (list: number[]) => list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)]
const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]

// ------------------------------------------------------------------ colours

type Colour = [number, number, number]

/** Brightness and two colour differences; brightness counts less, light changes along the track. */
interface Planes {
  w: number
  h: number
  planes: Float32Array[]
}
const BRIGHTNESS = 0.6

function toPlanes({ data, width: w, height: h }: Pixels): Planes {
  const raw = [0, 1, 2].map(() => new Float32Array(w * h))
  for (let i = 0; i < w * h; i++) {
    const [r, g, b] = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]
    const y = 0.3 * r + 0.59 * g + 0.11 * b
    raw[0][i] = BRIGHTNESS * y
    raw[1][i] = 1.3 * (r - y)
    raw[2][i] = 1.3 * (b - y)
  }
  // 3 x 3 mean against noise.
  const planes = raw.map((src) => {
    const tmp = new Float32Array(w * h)
    const out = new Float32Array(w * h)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        tmp[i] = (src[x > 0 ? i - 1 : i] + src[i] + src[x < w - 1 ? i + 1 : i]) / 3
      }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        out[i] = (tmp[y > 0 ? i - w : i] + tmp[i] + tmp[y < h - 1 ? i + w : i]) / 3
      }
    return out
  })
  return { w, h, planes }
}

function colourAt(img: Planes, x: number, y: number): Colour | null {
  const xi = Math.round(x)
  const yi = Math.round(y)
  if (xi < 0 || yi < 0 || xi >= img.w || yi >= img.h) return null
  const i = yi * img.w + xi
  return [img.planes[0][i], img.planes[1][i], img.planes[2][i]]
}

// A colour this far off is simply "something else"; the second one for a floor much like the track.
const CLIPS = [40, 18]
/** 0 = same colour, 1 = something else. */
const colourDistance = (a: Colour, b: Colour, clip: number) =>
  Math.min(1, Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2) / clip)

// ------------------------------------------------------------------ one cut across the track

interface Cut {
  /** Edges, in sample units from the middle of the cut. */
  left: number
  right: number
  /** 0..1: how clearly the outside differs from the inside, for each side. */
  contrastLeft: number
  contrastRight: number
  /** 0..1: how much of the inside does not look like track. */
  foreign: number
}

/**
 * The two edges in a cut: outside differs from the track colour, inside does not (up to the
 * slots with their rails), and the width is near the expected one. `off` are colour distances.
 */
function findEdges(off: number[], width: number, slack: number, shift: number, outside = 0.22): Cut | null {
  const n = off.length
  const mid = (n - 1) / 2
  const sum = [0]
  for (const v of off) sum.push(sum[sum.length - 1] + v)
  const mean = (a: number, b: number) => (sum[clamp(b, 0, n)] - sum[clamp(a, 0, n)]) / Math.max(1, b - a)
  let best: Cut | null = null
  let score = -Infinity
  const strip = Math.max(2, Math.round(width * outside))
  const lo = Math.max(3, Math.round(width * (1 - slack)))
  const hi = Math.round(width * (1 + slack))
  for (let size = lo; size <= hi; size++) {
    for (let a = Math.max(0, Math.round(mid - size / 2 - shift)); a <= mid - size / 2 + shift && a + size <= n; a++) {
      const b = a + size
      const inside = mean(a, b)
      const l = mean(a - strip, a)
      const r = mean(b, b + strip)
      // The rim itself: a sharp edge exactly here, not somewhere in the strip.
      const rim = mean(a - 2, a) + mean(b, b + 2) - mean(a, a + 2) - mean(b - 2, b)
      const centre = (a + b) / 2 - n / 2
      const s = l + r + 0.5 * rim - 2.5 * inside - 3 * ((size - width) / width) ** 2 - 0.8 * (centre / width) ** 2
      if (s > score) {
        score = s
        best = { left: a - n / 2, right: b - n / 2, contrastLeft: l - inside, contrastRight: r - inside, foreign: inside }
      }
    }
  }
  return best
}

/** Colour distances across the track at `p`, averaged over a short stretch along it. */
function across(img: Planes, ref: Colour, p: Pt, heading: number, half: number, unit: number, along: number, clip: number): number[] {
  const [c, s] = [Math.cos(heading), Math.sin(heading)]
  const out: number[] = []
  const rows = [-1, -0.5, 0, 0.5, 1]
  const n = Math.round(half / unit)
  for (let k = -n; k < n; k++) {
    const t = (k + 0.5) * unit
    let sum = 0
    for (const r of rows) {
      const q = colourAt(img, p[0] - s * t + c * r * along, p[1] + c * t + s * r * along)
      sum += q ? colourDistance(q, ref, clip) : 1
    }
    out.push(sum / rows.length)
  }
  return out
}

// ------------------------------------------------------------------ following the track

interface Followed {
  centre: Pt[]
  left: Pt[]
  right: Pt[]
  /** Both edges were seen here. */
  seen: boolean[]
  clip: number
}

function colourAround(img: Planes, p: Pt, radius: number): Colour {
  const found: Colour[] = []
  for (let y = -radius; y <= radius; y++)
    for (let x = -radius; x <= radius; x++) {
      const c = colourAt(img, p[0] + x, p[1] + y)
      if (c) found.push(c)
    }
  return [0, 1, 2].map((k) => median(found.map((c) => c[k]))) as Colour
}

interface Start {
  p: Pt
  heading: number
  width: number
  ref: Colour
  clip: number
  score: number
}

/** Direction and width of the track at the tapped place: the likeliest few. */
function findStarts(img: Planes, tap: Pt, clip: number): Start[] {
  const long = Math.max(img.w, img.h)
  const ref = colourAround(img, tap, Math.max(2, Math.round(long * 0.006)))
  const out: Start[] = []
  for (let width = long * 0.014; width < long * 0.2; width *= 1.12) {
    for (let k = 0; k < 18; k++) {
      const heading = (k * Math.PI) / 18
      const unit = Math.max(1, width / 40)
      const off = across(img, ref, tap, heading, width * 1.6, unit, width * 0.5, clip)
      // A wide look outside: past the strip between edge and rail there is track again.
      const cut = findEdges(off, width / unit, 0.08, (width / unit) * 0.5, 0.6)
      if (!cut) continue
      const score = Math.min(cut.contrastLeft, cut.contrastRight) + 0.25 * (cut.contrastLeft + cut.contrastRight) - cut.foreign
      const t = ((cut.left + cut.right) / 2) * unit
      const p: Pt = [tap[0] - Math.sin(heading) * t, tap[1] + Math.cos(heading) * t]
      out.push({ p, heading, width: (cut.right - cut.left) * unit, ref, clip, score })
    }
  }
  out.sort((a, b) => b.score - a.score)
  const kept: Start[] = []
  for (const s of out) {
    if (s.score < 0.15 || kept.length >= 10) break
    if (kept.every((k) => Math.abs(Math.log(k.width / s.width)) > 0.2 || Math.abs(Math.sin(k.heading - s.heading)) > 0.5)) kept.push(s)
  }
  return kept
}

const SEEN = 0.22 // contrast above which an edge counts
const MAX_LENGTH = 200 // in track widths, about 40 m

/** Follow the track by its edges until it is back at the start. */
function follow(img: Planes, start: Start, quick: number): Followed | null {
  const { clip } = start
  let { heading, width } = start
  let ref = start.ref
  let p = start.p
  let bend = 0 // heading change per step
  let lost = 0
  let done = 0
  const out: Followed = { centre: [], left: [], right: [], seen: [], clip }
  for (let i = 0; done < MAX_LENGTH; i++) {
    const step = Math.max(1.5, width * 0.15)
    const unit = Math.max(0.75, width / 40)
    const cut = findEdges(across(img, ref, p, heading, width * 1.1, unit, width * 0.1, clip), width / unit, 0.15, (width / unit) * 0.3)
    if (!cut) return null
    const [l, r] = [cut.contrastLeft > SEEN, cut.contrastRight > SEEN]
    const track = cut.foreign < 0.45
    const seen = l && r && track
    if (seen || ((l || r) && track)) {
      // With one edge only, the other one is where the width says.
      const w = width / unit
      const mid = seen ? (cut.left + cut.right) / 2 : l ? cut.left + w / 2 : cut.right - w / 2
      const e = clamp(mid * unit, -0.3 * width, 0.3 * width) * (seen || Math.abs(mid) < 0.12 * w ? 1 : 0)
      const gain = seen ? 1 : 0.25
      p = [p[0] - Math.sin(heading) * e * 0.7 * gain, p[1] + Math.cos(heading) * e * 0.7 * gain]
      heading += ((0.3 * quick * e) / step) * gain
      bend = clamp(bend + ((0.06 * quick * quick * e) / step) * gain, -0.22, 0.22)
      if (seen) width += 0.25 * ((cut.right - cut.left) * unit - width)
      lost = 0
    } else {
      if (track) bend *= 0.6 // open on both sides: a crossing, go straight on
      lost += step / width
      if (lost > 3.2) return null
    }
    const [s, c] = [Math.sin(heading), Math.cos(heading)]
    out.centre.push(p)
    out.left.push([p[0] + (s * width) / 2, p[1] - (c * width) / 2])
    out.right.push([p[0] - (s * width) / 2, p[1] + (c * width) / 2])
    out.seen.push(seen)
    if (seen) {
      // Keep up with the light: the colour of the lanes, not of the rails or a car.
      const here = [-0.36, -0.1, 0.1, 0.36].map((t) => colourAt(img, p[0] - s * t * width, p[1] + c * t * width)).filter((q) => q !== null)
      const now = [0, 1, 2].map((k) => median(here.map((q) => q[k]))) as Colour
      if (here.length > 2 && colourDistance(now, ref, 1000) < 0.015) ref = ref.map((v, k) => v + 0.1 * (now[k] - v)) as Colour
    }
    done += step / width
    if (done > 6 && Math.hypot(p[0] - start.p[0], p[1] - start.p[1]) < 0.35 * width && Math.cos(heading - start.heading) > 0.85) {
      return out.seen.filter(Boolean).length > 0.6 * out.seen.length ? out : null
    }
    heading += bend
    p = [p[0] + Math.cos(heading) * step, p[1] + Math.sin(heading) * step]
    if (p[0] < -width || p[1] < -width || p[0] > img.w + width || p[1] > img.h + width) return null
  }
  return null
}

// ------------------------------------------------------------------ the view: image <-> floor

type Matrix = number[] // 3 x 3, row by row

function apply(m: Matrix, [x, y]: Pt): Pt {
  const w = m[6] * x + m[7] * y + m[8]
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w]
}
function multiply(a: Matrix, b: Matrix): Matrix {
  return [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => a[r * 3] * b[c] + a[r * 3 + 1] * b[c + 3] + a[r * 3 + 2] * b[c + 6]))
}
function invert(m: Matrix): Matrix {
  const [a, b, c, d, e, f, g, h, i] = m
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
  return [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map((v) => v / det)
}

/** Centre and scale of points: without it the equations lose all precision. */
function spread(pts: Pt[]): [number, number, number] {
  let [x, y, d] = [0, 0, 0]
  for (const p of pts) {
    x += p[0] / pts.length
    y += p[1] / pts.length
  }
  for (const p of pts) d += Math.sqrt((p[0] - x) ** 2 + (p[1] - y) ** 2)
  return [x, y, pts.length / (d || 1)]
}

/** Best view that maps the points `from` onto `to`. */
function fitView(from: Pt[], to: Pt[]): Matrix | null {
  const [ax, ay, ak] = spread(from)
  const [bx, by, bk] = spread(to)
  // Normal equations; most entries are zero or equal.
  const m = new Float64Array(6) // sums of x, y products
  const u2 = new Float64Array(6)
  const mu = new Float64Array(6)
  const mv = new Float64Array(6)
  for (let i = 0; i < from.length; i++) {
    const x = (from[i][0] - ax) * ak
    const y = (from[i][1] - ay) * ak
    const u = (to[i][0] - bx) * bk
    const v = (to[i][1] - by) * bk
    const w = u * u + v * v
    const q0 = x * x
    const q1 = x * y
    const q2 = y * y
    m[0] += q0; m[1] += q1; m[2] += q2; m[3] += x; m[4] += y; m[5] += 1
    u2[0] += w * q0; u2[1] += w * q1; u2[2] += w * q2; u2[3] += w * x; u2[4] += w * y
    mu[0] += u * q0; mu[1] += u * q1; mu[2] += u * q2; mu[3] += u * x; mu[4] += u * y; mu[5] += u
    mv[0] += v * q0; mv[1] += v * q1; mv[2] += v * q2; mv[3] += v * x; mv[4] += v * y; mv[5] += v
  }
  const eps = 1e-9 * from.length
  const block = (o: number, row: number, k: Float64Array) => {
    const r = [[m[0], m[1], m[3]], [m[1], m[2], m[4]], [m[3], m[4], m[5]]][row]
    const right = [[-k[0], -k[1]], [-k[1], -k[2]], [-k[3], -k[4]]][row]
    const out = o === 0 ? [...r, 0, 0, 0, ...right] : [0, 0, 0, ...r, ...right]
    out[o + row] += eps
    return out
  }
  const ata = [
    block(0, 0, mu), block(0, 1, mu), block(0, 2, mu), block(3, 0, mv), block(3, 1, mv), block(3, 2, mv),
    [-mu[0], -mu[1], -mu[3], -mv[0], -mv[1], -mv[3], u2[0] + eps, u2[1]],
    [-mu[1], -mu[2], -mu[4], -mv[1], -mv[2], -mv[4], u2[1], u2[2] + eps],
  ]
  const h = solve(ata, [mu[3], mu[4], mu[5], mv[3], mv[4], mv[5], -u2[3], -u2[4]])
  if (!h) return null
  return multiply([1 / bk, 0, bx, 0, 1 / bk, by, 0, 0, 1], multiply([...h, 1], [ak, 0, -ak * ax, 0, ak, -ak * ay, 0, 0, 1]))
}

/** Image -> floor for a camera tilted by `a` and `b`, with the focal length `f` in pixels. */
function cameraView(w: number, h: number, a: number, b: number, f: number): Matrix {
  const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)]
  const turn: Matrix = [cb, 0, sb, sa * sb, ca, -sa * cb, -ca * sb, sa, ca * cb]
  return multiply(turn, [1, 0, -w / 2, 0, 1, -h / 2, 0, 0, f])
}

/** Width of the track along the line, for a view. */
function widths(view: Matrix, track: Followed): number[] | null {
  const n = track.centre.length
  const out: number[] = []
  for (let i = 0; i < n; i += 2) {
    if (!track.seen[i]) continue
    const c = track.centre[i]
    // The whole track has to lie in front of the camera.
    if (view[6] * c[0] + view[7] * c[1] + view[8] <= 0) return null
    const before = apply(view, track.centre[(i - 3 + n) % n])
    const after = apply(view, track.centre[(i + 3) % n])
    const l = apply(view, track.left[i])
    const r = apply(view, track.right[i])
    const d: Pt = [after[0] - before[0], after[1] - before[1]]
    out.push(Math.abs((r[0] - l[0]) * d[1] - (r[1] - l[1]) * d[0]) / (Math.hypot(d[0], d[1]) || 1))
  }
  return out
}

/** Image -> floor in mm: the view in which the track is equally wide everywhere. */
function levelView(img: Planes, track: Followed): Matrix {
  const long = Math.max(img.w, img.h)
  const cost = ([a, b, logF]: number[]) => {
    if (Math.abs(a) > 1.2 || Math.abs(b) > 1.2) return 1e9
    const list = widths(cameraView(img.w, img.h, a, b, long * Math.exp(logF)), track)
    if (!list) return 1e9
    const logs = list.map((v) => Math.log(Math.max(v, 1e-9)))
    const mid = median(logs)
    // Bounded, so that a few bad cuts do not tilt the view. Phones have about 0.75.
    return logs.reduce((s, v) => s + Math.min(0.04, (v - mid) ** 2), 0) / logs.length + 0.002 * (logF + 0.29) ** 2 + 0.0002 * (a * a + b * b)
  }
  let best = [0, 0, -0.29]
  let low = cost(best)
  for (let a = -1; a <= 1.01; a += 0.2)
    for (let b = -1; b <= 1.01; b += 0.2) {
      const c = cost([a, b, -0.29])
      if (c < low) [low, best] = [c, [a, b, -0.29]]
    }
  for (let size = 0.12; size > 0.002; size *= 0.6) {
    for (let again = true; again; ) {
      again = false
      for (const [da, db, df] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 0], [1, -1, 0], [1, 0, -1], [0, 1, -1]])
        for (const sign of [1, -1]) {
          const next = [best[0] + sign * da * size, best[1] + sign * db * size, best[2] + sign * df * size]
          const c = cost(next)
          if (c < low - 1e-9) [low, best, again] = [c, next, true]
        }
    }
  }
  const view = cameraView(img.w, img.h, best[0], best[1], long * Math.exp(best[2]))
  const k = TRACK_WIDTH / median(widths(view, track)!)
  return multiply([k, 0, 0, 0, k, 0, 0, 0, 1], view)
}

// ------------------------------------------------------------------ the line on the floor

const GRID = 15 // mm between two points of the line

interface Line {
  pts: Pt[]
  /** Heading at each point in radians, continuous; one lap adds `turn`. */
  heading: number[]
  turn: number
  /** Measured half width at each point in mm; null where the edges were not seen. */
  half?: (number | null)[]
}

/** Closed line with evenly spaced points, smoothed over `reach` points on both sides. */
function evenLine(pts: Pt[], reach: number): Line {
  const n0 = pts.length
  const smooth = pts.map((_, i): Pt => {
    let [x, y, w] = [0, 0, 0]
    for (let k = -reach; k <= reach; k++) {
      const q = pts[(i + k + n0 * 8) % n0]
      const g = Math.exp(-2 * (k / (reach + 0.5)) ** 2)
      x += q[0] * g
      y += q[1] * g
      w += g
    }
    return [x / w, y / w]
  })
  const len = [0]
  for (let i = 0; i < n0; i++) {
    const [a, b] = [smooth[i], smooth[(i + 1) % n0]]
    len.push(len[i] + Math.hypot(b[0] - a[0], b[1] - a[1]))
  }
  const n = Math.max(12, Math.round(len[n0] / GRID))
  const even: Pt[] = []
  let j = 0
  for (let i = 0; i < n; i++) {
    const s = (i / n) * len[n0]
    while (len[j + 1] < s) j++
    even.push(lerp(smooth[j], smooth[(j + 1) % n0], (s - len[j]) / (len[j + 1] - len[j] || 1)))
  }
  const heading: number[] = []
  for (let i = 0; i <= n; i++) {
    const a = even[(i - 3 + n) % n]
    const b = even[(i + 3) % n]
    const h = Math.atan2(b[1] - a[1], b[0] - a[0])
    heading.push(i === 0 ? h : heading[i - 1] + wrapAngle(h - heading[i - 1]))
  }
  return { pts: even, heading: heading.slice(0, n), turn: heading[n] - heading[0] }
}

/** Exact place of an edge near index `i`: where the colour is halfway between track and floor. */
function rimAt(off: number[], i: number, dir: 1 | -1): number {
  const at = (k: number) => off[clamp(i + dir * k, 0, off.length - 1)]
  // `k` counts outwards; i is the first sample outside for dir 1, the first inside for dir -1.
  const shift = dir === 1 ? 0 : 1
  const inside = (at(-4 + shift) + at(-3 + shift)) / 2
  const outside = (at(2 + shift) + at(3 + shift)) / 2
  const half = (inside + outside) / 2
  if (outside - inside < 0.15) return i
  for (let k = -3; k < 3; k++) {
    const [a, b] = [at(k + shift), at(k + 1 + shift)]
    if (a <= half && b > half) return i + dir * (k + shift + (half - a) / (b - a)) + 0.5
  }
  return i
}

/** Measure the edges again on the levelled floor, where the width is known. */
function measure(img: Planes, view: Matrix, line: Line, clip: number): Line {
  const back = invert(view)
  const n = line.pts.length
  const unit = 5
  const half = Math.round((TRACK_WIDTH * 0.95) / unit)
  const cuts = line.pts.map((p, i) => {
    const [c, s] = [Math.cos(line.heading[i]), Math.sin(line.heading[i])]
    const at = (t: number, a: number) => {
      const q = apply(back, [p[0] - s * t + c * a, p[1] + c * t + s * a])
      return colourAt(img, q[0], q[1])
    }
    const lanes = [-0.36, -0.3, -0.08, 0.08, 0.3, 0.36].flatMap((t) => [-15, 15].map((a) => at(t * TRACK_WIDTH, a))).filter((q) => q !== null)
    if (lanes.length < 6) return null
    const ref = [0, 1, 2].map((k) => median(lanes.map((q) => q[k]))) as Colour
    const off: number[] = []
    for (let k = -half; k < half; k++) {
      let sum = 0
      for (const a of [-18, -6, 6, 18]) {
        const q = at((k + 0.5) * unit, a)
        sum += q ? colourDistance(q, ref, clip) : 1
      }
      off.push(sum / 4)
    }
    const cut = findEdges(off, TRACK_WIDTH / unit, 0.16, (TRACK_WIDTH / unit) * 0.25)
    if (!cut || cut.contrastLeft < SEEN || cut.contrastRight < SEEN || cut.foreign > 0.45) return null
    const left = rimAt(off, Math.round(cut.left + half), -1) - half
    const right = rimAt(off, Math.round(cut.right + half), 1) - half
    return { mid: ((left + right) / 2) * unit, half: ((right - left) / 2) * unit }
  })
  const moved = line.pts.map((p, i): Pt => {
    const near: number[] = []
    for (let k = -4; k <= 4; k++) {
      const o = cuts[(i + k + n) % n]
      if (o) near.push(o.mid)
    }
    const o = near.length > 2 ? median(near) : 0
    return [p[0] - Math.sin(line.heading[i]) * o, p[1] + Math.cos(line.heading[i]) * o]
  })
  const next = evenLine(moved, 3)
  next.half = next.pts.map((_, i) => {
    const cut = cuts[Math.round((i / next.pts.length) * n) % n]
    return cut && cut.half
  })
  return next
}

/**
 * Sometimes the line follows a strip of the track, from an edge to a rail. Then there is more
 * track beyond the rail all around the lap: returns the real edges in mm from the line.
 */
function realEdges(img: Planes, view: Matrix, line: Line, clip: number): [number, number] {
  const back = invert(view)
  const unit = 6
  const reach = 70
  const step = Math.max(1, Math.floor(line.pts.length / 80))
  const seen = Array.from({ length: 2 * reach + 1 }, (): number[] => [])
  for (let i = 0; i < line.pts.length; i += step) {
    const [c, s] = [Math.cos(line.heading[i]), Math.sin(line.heading[i])]
    const row = seen.map((_, k) => {
      const t = (k - reach) * unit
      const q = apply(back, [line.pts[i][0] - s * t, line.pts[i][1] + c * t])
      return colourAt(img, q[0], q[1])
    })
    const mid = row.slice(reach - 12, reach + 13).filter((q) => q !== null)
    if (mid.length < 10) continue
    const ref = [0, 1, 2].map((k) => median(mid.map((q) => q[k]))) as Colour
    row.forEach((q, k) => seen[k].push(q ? colourDistance(q, ref, clip) : 1))
  }
  const track = seen.map((list) => list.length > 0 && median(list) < 0.4)
  const half = Math.round(TRACK_WIDTH / 2 / unit)
  const edge = (dir: 1 | -1) => {
    let last = half - 1
    // At most a rail wide of something else, then at least a hand's breadth of track.
    for (let k = half; k < reach && k - last <= 8; k++) {
      if (track[reach + dir * k] && track[reach + dir * (k + 1)] && track[reach + dir * (k + 2)]) last = k + 2
    }
    return last > half + 4 ? dir * (last + 0.5) * unit : (dir * TRACK_WIDTH) / 2
  }
  return [edge(-1), edge(1)]
}

// ------------------------------------------------------------------ laying sections

const PARTS: { piece: TrackPiece; price: number }[] = [
  { piece: { kind: 'straight', turn: null }, price: 0.3 },
  { piece: { kind: 'straight_third', turn: null }, price: 0.5 },
  { piece: { kind: 'straight_quarter', turn: null }, price: 0.7 },
  ...(
    [['curve_1_60', 0.4], ['curve_1_30', 0.6], ['curve_2_30', 0.4], ['curve_3_30', 0.4], ['curve_4_15', 0.4]] as [PieceKind, number][]
  ).flatMap(([kind, price]) => (['left', 'right'] as const).map((turn) => ({ piece: { kind, turn }, price }))),
]
const OFF_MM = 28 // usual distance between a section and the measured line
const OFF_DEG = 5

interface Laying {
  pose: Pose
  /** Index on the line, beyond one lap at the end. */
  at: number
  cost: number
  n: number
  part: TrackPiece | null
  before: Laying | null
}

interface Laid {
  parts: TrackPiece[]
  cost: number
}

const partsOf = (l: Laying): TrackPiece[] => {
  const out: TrackPiece[] = []
  for (let q: Laying | null = l; q?.part; q = q.before) out.push(q.part)
  return out.reverse()
}

/** Laps of real sections along the line from `from` on, cheapest first: those that close, and those that nearly do. */
function layAlong(line: Line, from: number, heading: number): { closed: Laid[]; open: Laid[] } {
  const n = line.pts.length
  const point = (i: number) => line.pts[((i % n) + n) % n]
  const head = (i: number) => line.heading[((i % n) + n) % n] + line.turn * Math.floor(i / n)
  // The line counts its turns on, the given heading does not.
  heading += 2 * Math.PI * Math.round((head(from) - heading) / (2 * Math.PI))
  const start: Pose = { x: point(from)[0], y: point(from)[1], heading: (heading * 180) / Math.PI }
  const lanes = new Map<number, Map<number, Laying>>()
  // Cheapest so far around each place: far worse ones lead nowhere.
  const low = new Float64Array(from + n + 200).fill(Infinity)
  const put = (l: Laying) => {
    let lane = lanes.get(l.at)
    if (!lane) lanes.set(l.at, (lane = new Map()))
    const key = Math.round(l.pose.x / 12) * 4096 + Math.round(l.pose.y / 12) + Math.round(l.pose.heading / 15) * 2 ** 26
    low[l.at] = Math.min(low[l.at], l.cost)
    const old = lane.get(key)
    if (!old || l.cost < old.cost) lane.set(key, l)
  }
  put({ pose: start, at: from, cost: 0, n: 0, part: null, before: null })
  const closed: Laid[] = []
  const open: Laid[] = []
  const slack = Math.round(160 / GRID)
  for (let i = from; i <= from + n + slack; i++) {
    const lane = lanes.get(i)
    if (!lane) continue
    lanes.delete(i)
    let limit = Infinity
    for (let k = Math.max(0, i - 11); k <= i; k++) limit = Math.min(limit, low[k] + 9)
    const kept = [...lane.values()].filter((l) => l.cost <= limit).sort((a, b) => a.cost - b.cost).slice(0, 10)
    for (const l of kept) {
      if (i >= from + n - slack && l.n > 5) {
        const gap = Math.hypot(l.pose.x - start.x, l.pose.y - start.y)
        const turned = l.pose.heading - start.heading
        if (Math.abs(turned - (line.turn * 180) / Math.PI) < 45 && Math.abs(turned - 360 * Math.round(turned / 360)) < 0.01) {
          const list = gap <= play(l.n) ? closed : open
          list.push({ parts: partsOf(l), cost: l.cost + (gap / 30) ** 2 })
        }
      }
      for (const { piece, price } of PARTS) {
        const mm = SHAPES[piece.kind].mm
        // Clearly bending the other way: not worth a closer look.
        if (Math.abs(((l.pose.heading + signedAngle(piece)) * Math.PI) / 180 - head(i + Math.round(mm / GRID))) > rad(28)) continue
        let sum = 0
        let at = i
        let pose = l.pose
        const checks = mm > 150 ? 4 : 2
        for (let k = 1; k <= checks; k++) {
          pose = advance(l.pose, piece, k / checks)
          // Nearest point of the line, around where the length says.
          at = i + Math.round((mm * k) / checks / GRID)
          for (let again = 0; again < 2; again++) {
            const q = point(at)
            const h = head(at)
            at += clamp(Math.round(((pose.x - q[0]) * Math.cos(h) + (pose.y - q[1]) * Math.sin(h)) / GRID), -4, 4)
          }
          const q = point(at)
          const near = (q[0] - pose.x) ** 2 + (q[1] - pose.y) ** 2
          const turn = ((head(at) - rad(pose.heading)) * 180) / Math.PI
          sum += near / OFF_MM ** 2 + (turn / OFF_DEG) ** 2
        }
        const cost = l.cost + price + ((sum / checks) * mm) / 345
        if (at > i && Math.hypot(point(at)[0] - pose.x, point(at)[1] - pose.y) < 150) put({ pose, at, cost, n: l.n + 1, part: piece, before: l })
      }
    }
  }
  closed.sort((a, b) => a.cost - b.cost)
  open.sort((a, b) => a.cost - b.cost)
  return { closed, open }
}

/** Where a straight ends and how it lies: sections begin there. */
function straightEnds(line: Line): { at: number; heading: number }[] {
  const n = line.pts.length
  const head = (i: number) => line.heading[i % n] + line.turn * Math.floor(i / n)
  const bend = (i: number) => Math.abs(head(i + 6) - head(i)) / (6 * GRID)
  const out: { at: number; heading: number; length: number }[] = []
  let run = 0
  for (let i = 0; i < 2 * n; i++) {
    if (bend(i) < 1 / 2200) run++
    else {
      if (run * GRID > 150 && i < n + run && run < n) {
        const [a, b] = [line.pts[(i - run + 3) % n], line.pts[(i + 2) % n]]
        const h = Math.atan2(b[1] - a[1], b[0] - a[0])
        const at = (i + 3) % n
        if (!out.some((o) => Math.abs(o.at - at) < 5)) out.push({ at, heading: h, length: run })
      }
      run = 0
    }
  }
  return out.sort((a, b) => b.length - a.length).slice(0, 2)
}

interface Lap {
  parts: TrackPiece[]
  /** mm -> image, for the lap built from (0, 0). */
  view: Matrix
  /** Index on the line for each point of the built path. */
  score: number
  /** Distance to the measured line in mm. */
  off: number
}

const SHIFT = 14 // points of the line
/**
 * Which point of the line belongs to each point of a lap: `at` is a first guess, off by a few
 * points where a straight has another length. Bends have to begin and end together. `step`: only
 * every so many points and shifts, for a quick look.
 */
function match(headings: number[], at: number[], line: Line, step: number): number[] {
  const n = line.pts.length
  const size = 2 * Math.floor(SHIFT / step) + 1
  const middle = (size - 1) / 2
  const picked: number[] = []
  for (let i = 0; i < at.length; i += step) picked.push(i)
  const m = picked.length
  // Headings without jumps, so that they can simply be subtracted.
  const model = new Float64Array(m)
  picked.forEach((i, k) => (model[k] = k === 0 ? headings[i] : model[k - 1] + wrapAngle(headings[i] - headings[picked[k - 1]])))
  const seen = new Float64Array(m * size)
  let angle = 0
  for (let k = 0; k < m; k++) {
    for (let d = 0; d < size; d++) {
      const j = at[picked[k]] + (d - middle) * step
      const lap = Math.floor(j / n)
      seen[k * size + d] = line.heading[j - lap * n] + lap * line.turn
    }
    angle += (seen[k * size + middle] - model[k]) / m
  }
  const via = new Int8Array(m * size)
  let cost = new Float64Array(size)
  let next = new Float64Array(size)
  for (let k = 0; k < m; k++) {
    for (let d = 0; d < size; d++) {
      let best = cost[d]
      let from = 0
      if (k > 0) {
        if (d > 0 && cost[d - 1] + 0.08 * step < best) [best, from] = [cost[d - 1] + 0.08 * step, -1]
        if (d < size - 1 && cost[d + 1] + 0.08 * step < best) [best, from] = [cost[d + 1] + 0.08 * step, 1]
      }
      const off = (seen[k * size + d] - model[k] - angle) / 0.12
      next[d] = best + Math.min(9, off * off)
      via[k * size + d] = from
    }
    ;[cost, next] = [next, cost]
  }
  let d = cost.indexOf(Math.min(...cost))
  const out = at.slice()
  for (let k = m - 1; k >= 0; k--) {
    for (let i = picked[k]; i < Math.min(at.length, picked[k] + step); i++) out[i] += (d - middle) * step
    d += via[k * size + d]
  }
  return out
}

const PHOTO_MM = 2.5 // distance to the photo that costs as much as one 1.5 m of track is worth
const GAP_MM = 20 // play that a real lap rarely needs
const PRICES = new Map(PARTS.map((q) => [q.piece.kind, q.price]))
/** How unusual the list is, whatever the photo shows: short sections, mixed radii in a bend. */
function priceOf(parts: TrackPiece[]): number {
  return parts.reduce((s, p, i) => {
    const next = parts[(i + 1) % parts.length]
    const mixed = p.turn && p.turn === next.turn && SHAPES[p.kind].radius !== SHAPES[next.kind].radius
    return s + PRICES.get(p.kind)! + (mixed ? 0.5 : 0)
  }, closure(parts).gapMm / GAP_MM)
}

/**
 * How well a closed lap matches the photo, after moving the view to fit it. Compares both edges:
 * a wrong length could hide in a distorted view, the width of the track gives that away.
 */
function judge(parts: TrackPiece[], line: Line, from: number, view: Matrix, limit = Infinity, rough = false, plain = false): Lap | null {
  const known = priceOf(parts)
  if (known >= limit) return null
  const all = buildTrack(parts).path
  const path = rough ? all.filter((_, i) => i % 4 === 0) : all
  const n = line.pts.length
  const m = path.length
  const along: number[] = []
  let done = 0
  path.forEach((p, i) => {
    along.push(done)
    const q = path[(i + 1) % m]
    done += Math.hypot(q[0] - p[0], q[1] - p[1])
  })
  const side = (p: Pt, d: Pt, t: number): Pt => {
    const k = t / (Math.hypot(d[0], d[1]) || 1)
    return [p[0] - d[1] * k, p[1] + d[0] * k]
  }
  const dirs = path.map((_, i): Pt => {
    const [a, b] = [path[(i - 1 + m) % m], path[(i + 1) % m]]
    return [b[0] - a[0], b[1] - a[1]]
  })
  // Blur moves both edges a little in or out: found along with the view.
  let half = TRACK_WIDTH / 2
  const at = match(dirs.map((d) => Math.atan2(d[1], d[0])), along.map((s) => from + Math.round((s / done) * n)), line, 1)
  // How far past that point of the line: only the distance across the track counts.
  const past = new Float64Array(m)
  const enough = PHOTO_MM * Math.sqrt(((limit - known) * 1500) / done)
  let fit: Matrix | null = null
  let off = Infinity
  for (let round = 0; round < (rough ? 4 : 20); round++) {
    const target: Pt[] = []
    const used: Pt[] = []
    at.forEach((j, i) => {
      const k = ((j % n) + n) % n
      const wide = line.half?.[k]
      if (!wide) return
      const d: Pt = [Math.cos(line.heading[k]), Math.sin(line.heading[k])]
      used.push(side(path[i], dirs[i], -half), side(path[i], dirs[i], half))
      const c: Pt = [line.pts[k][0] + d[0] * past[i], line.pts[k][1] + d[1] * past[i]]
      target.push(side(c, d, -wide), side(c, d, wide))
    })
    if (used.length < 20) return null
    fit = fitView(used, target)
    if (!fit) return null
    let sum = 0
    let wider = 0
    for (let i = 0; i < used.length; i += 2) {
      const [a, b] = [apply(fit, used[i]), apply(fit, used[i + 1])]
      wider += Math.hypot(target[i + 1][0] - target[i][0], target[i + 1][1] - target[i][1]) - Math.hypot(b[0] - a[0], b[1] - a[1])
    }
    half = clamp(half + wider / used.length, TRACK_WIDTH / 2 - 5, TRACK_WIDTH / 2 + 5)
    for (let i = 0; i < used.length; i++) {
      const p = apply(fit, used[i])
      // Bounded: a car or a shadow at the edge says nothing about the lap.
      sum += Math.min(400, (p[0] - target[i][0]) ** 2 + (p[1] - target[i][1]) ** 2)
    }
    const before = off
    off = Math.sqrt(sum / used.length)
    // Settled, or hopeless.
    if (Math.abs(before - off) < (rough ? 0.1 : 0.01) || (rough && round > (plain ? 2 : 0) && off > 2 * enough)) break
    for (let i = 0; i < m; i++) {
      const p = apply(fit, path[i])
      let k: number
      let t = 0
      for (let again = 0; again < 3; again++) {
        k = ((at[i] % n) + n) % n
        t = (p[0] - line.pts[k][0]) * Math.cos(line.heading[k]) + (p[1] - line.pts[k][1]) * Math.sin(line.heading[k])
        const steps = clamp(Math.round(t / GRID), -6, 6)
        if (steps === 0) break
        at[i] += steps
      }
      past[i] = clamp(t, -GRID, GRID)
    }
  }
  return { parts, view: multiply(invert(view), fit!), off, score: known + ((off / PHOTO_MM) ** 2 * done) / 1500 }
}

interface Run {
  /** Index of the first section and number of sections. */
  from: number
  n: number
  heading: number
}
/** Neighbouring straights, and neighbouring curves with the same turn. */
function runsOf(parts: TrackPiece[]): { straights: Run[]; curves: Run[] } {
  const straights: Run[] = []
  const curves: Run[] = []
  let heading = 0
  parts.forEach((p, i) => {
    const list = p.turn ? curves : straights
    const last = list[list.length - 1]
    if (i > 0 && last && last.from + last.n === i && parts[i - 1].turn === p.turn) last.n++
    else list.push({ from: i, n: 1, heading })
    heading += signedAngle(p)
  })
  return { straights, curves }
}

const lengthOf = (parts: TrackPiece[]) => parts.reduce((s, p) => s + SHAPES[p.kind].mm, 0)
/** Straights for a length in mm: as few as possible. Null when nothing fits. */
function straightsFor(mm: number): TrackPiece[] | null {
  if (mm < 80) return null
  let best: number[] | null = null
  for (let third = 0; third < 4; third++)
    for (let quarter = 0; quarter < 4; quarter++) {
      const whole = Math.round((mm - third * 115 - quarter * 86.25) / 345)
      if (whole < 0 || Math.abs(whole * 345 + third * 115 + quarter * 86.25 - mm) > 1) continue
      if (!best || third + quarter < best[1] + best[2]) best = [whole, third, quarter]
    }
  const of = (n: number, kind: PieceKind) => Array.from({ length: n }, (): TrackPiece => ({ kind, turn: null }))
  return best && [...of(best[0], 'straight'), ...of(best[1], 'straight_third'), ...of(best[2], 'straight_quarter')]
}
/** A bend of `angle` degrees with one radius. */
function bendFor(angle: number, turn: 'left' | 'right', radius: number): TrackPiece[] | null {
  const kinds: [PieceKind, number][] = radius === 1 ? [['curve_1_60', 60], ['curve_1_30', 30]] : radius === 2 ? [['curve_2_30', 30]] : radius === 3 ? [['curve_3_30', 30]] : [['curve_4_15', 15]]
  const out: TrackPiece[] = []
  for (const [kind, a] of kinds) for (; angle >= a - 0.01; angle -= a) out.push({ kind, turn })
  return angle < 0.01 ? out : null
}

/** A list and how far its start moved along the lap, in mm. */
interface Shifted {
  parts: TrackPiece[]
  skip: number
  /** Straights and bends without oddities: worth a closer look. */
  plain?: boolean
}

/**
 * One form for all lists that make the same track: starts where a straight or bend begins, few
 * long sections instead of many short ones.
 */
function tidy(parts: TrackPiece[]): Shifted {
  let k = 0
  const last = parts[parts.length - 1]
  while (k < parts.length - 1 && parts[k].turn === last.turn) k++
  const list = [...parts.slice(k), ...parts.slice(0, k)]
  const out: TrackPiece[] = []
  for (let i = 0; i < list.length; ) {
    let j = i
    while (j < list.length && list[j].turn === list[i].turn && (!list[i].turn || SHAPES[list[j].kind].radius === SHAPES[list[i].kind].radius)) j++
    const run = list.slice(i, j)
    const { turn } = list[i]
    const angle = run.reduce((s, p) => s + SHAPES[p.kind].angle, 0)
    out.push(...((turn ? bendFor(angle, turn, Math.round(SHAPES[run[0].kind].radius / TRACK_WIDTH - 0.5)) : straightsFor(lengthOf(run))) ?? run))
    i = j
  }
  return { parts: out, skip: lengthOf(parts.slice(0, k)) }
}

/** Curves next to each other that cancel out are a straight seen badly. */
function straighten(parts: TrackPiece[]): TrackPiece[] {
  const out: TrackPiece[] = []
  for (let i = 0; i < parts.length; ) {
    let [turned, bent, j] = [0, 0, i]
    while (j < parts.length && parts[j].turn) {
      turned += signedAngle(parts[j])
      bent += SHAPES[parts[j].kind].angle
      j++
    }
    const by = j > i && Math.abs(turned) < 0.01 && bent < 61 ? straightsFor(Math.round(lengthOf(parts.slice(i, j)) / 28.75) * 28.75) : null
    if (by) {
      out.push(...by)
      i = j
    } else {
      out.push(...parts.slice(i, Math.max(j, i + 1)))
      i = Math.max(j, i + 1)
    }
  }
  return out
}

/** The plain version: no short straights inside a bend, every bend with one radius. */
function simplify(parts: TrackPiece[], radius: number | null): Shifted | null {
  const { parts: tidied, skip } = tidy(parts)
  // Begin at a long straight, or a bend could be cut in two by a short one.
  let first = 0
  let long = 0
  for (let i = 0; i < tidied.length; i++) {
    let mm = 0
    for (let j = i; j < tidied.length && !tidied[j].turn; j++) mm += SHAPES[tidied[j].kind].mm
    if (mm > long) [long, first] = [mm, i]
  }
  const list = straighten([...tidied.slice(first), ...tidied.slice(0, first)])
  const at = (i: number) => list[(i + list.length) % list.length]
  // Short straights between two curves with the same turn, however many follow each other.
  const kept = list.filter((p, i) => {
    if (p.turn) return true
    let [a, b] = [i, i]
    while (!at(a).turn && a > i - list.length) a--
    while (!at(b).turn && b < i + list.length) b++
    let mm = 0
    for (let k = a + 1; k < b; k++) mm += SHAPES[at(k).kind].mm
    return mm > 180 || at(a).turn !== at(b).turn
  })
  const out: TrackPiece[] = []
  for (let i = 0; i < kept.length; ) {
    const { turn } = kept[i]
    let j = i
    while (j < kept.length && kept[j].turn === turn) j++
    const run = kept.slice(i, j)
    if (turn) {
      const angle = run.reduce((s, p) => s + SHAPES[p.kind].angle, 0)
      const mean = lengthOf(run) / rad(angle) / TRACK_WIDTH - 0.5
      const by = bendFor(angle, turn, radius ?? clamp(Math.round(mean), 1, 4))
      if (!by) return null
      out.push(...by)
    } else out.push(...run)
    i = j
  }
  return { parts: out, skip: skip + lengthOf(tidied.slice(0, first)) }
}

/** Laps like this one that close too: bends with another radius, straights longer or shorter. */
function variants(lap: TrackPiece[]): Shifted[] {
  const out = new Map<string, Shifted>()
  const bases: (Shifted | null)[] = [{ parts: lap, skip: 0 }, ...[null, 1, 2, 3, 4].map((radius) => simplify(lap, radius))]
  bases.forEach((base, i) => {
    if (!base) return
    for (const parts of [base.parts, ...neighbours(base.parts, i === 0)]) {
      const name = nameOf(parts)
      if (!out.has(name) && closure(parts).closed) out.set(name, { parts, skip: base.skip, plain: i > 0 })
    }
  })
  // Likely ones first: the others are then given up sooner.
  return [...out.values()].map((v) => ({ ...v, price: priceOf(v.parts) })).sort((a, b) => a.price - b.price)
}

/** With other lengths for one or two straights and, for a `single` lap, another radius for one bend. */
function neighbours(parts: TrackPiece[], single: boolean): TrackPiece[][] {
  const { straights, curves } = runsOf(parts)
  const swap = (list: TrackPiece[], changes: [Run, TrackPiece[]][]) => {
    const out = list.slice()
    for (const [run, by] of changes.sort((a, b) => b[0].from - a[0].from)) out.splice(run.from, run.n, ...by)
    return out
  }
  const bends = curves.map((q) => {
    const list = parts.slice(q.from, q.from + q.n)
    const angle = list.reduce((s, p) => s + SHAPES[p.kind].angle, 0)
    return [1, 2, 3, 4].flatMap((radius) => {
      const by = bendFor(angle, list[0].turn!, radius)
      return by ? [{ radius, by }] : []
    })
  })
  const bases: TrackPiece[][] = [parts]
  if (single) curves.forEach((q, i) => {
    for (const a of bends[i]) bases.push(swap(parts, [[q, a.by]]))
  })
  const out: TrackPiece[][] = []
  const names = new Set<string>()
  const add = (list: TrackPiece[]) => {
    const name = nameOf(list)
    if (!names.has(name)) out.push(list)
    names.add(name)
  }
  // Where the lap ends for a change of the straights: no need to build each one.
  const dirs = straights.map((q): Pt => [Math.cos(rad(q.heading)), Math.sin(rad(q.heading))])
  const lengths = straights.map((q) => lengthOf(parts.slice(q.from, q.from + q.n)))
  for (const base of bases) {
    let end: Pose = { x: 0, y: 0, heading: 0 }
    for (const p of base) end = advance(end, p)
    const runs = runsOf(base).straights
    const limit = play(base.length)
    if (closure(base).closed) add(base)
    if (runs.length !== straights.length) continue
    for (let i = 0; i < runs.length; i++)
      for (const a of STEPS) {
        const [x, y] = [end.x + a * dirs[i][0], end.y + a * dirs[i][1]]
        if (Math.hypot(x, y) <= limit) {
          const one = straightsFor(lengths[i] + a)
          if (one) add(swap(base, [[runs[i], one]]))
        }
        for (let j = i + 1; j < runs.length; j++)
          for (const b of STEPS) {
            if (Math.abs(a) !== Math.abs(b) && Math.max(Math.abs(a), Math.abs(b)) > 116) continue
            if (Math.hypot(x + b * dirs[j][0], y + b * dirs[j][1]) > limit) continue
            const one = straightsFor(lengths[i] + a)
            const two = straightsFor(lengths[j] + b)
            if (one && two) add(swap(base, [[runs[i], one], [runs[j], two]]))
          }
      }
  }
  return out.filter((list) => closure(list).closed)
}
const STEPS = [28.75, 57.5, 86.25, 115, 172.5, 201.25, 230, 345].flatMap((v) => [v, -v])

const nameOf = (parts: TrackPiece[]) => parts.map((p) => p.kind + p.turn).join()

function bestLap(line: Line, view: Matrix, known: TrackPiece[] | null, until: number): Lap | null {
  const found = new Map<string, Lap & { from: number }>()
  const n = line.pts.length
  let best = Infinity
  const rough = new Map<string, { parts: TrackPiece[]; from: number; score: number }>()
  /** A quick look at every lap; only those near the best one are compared in full. */
  const late = () => rough.size > 0 && performance.now() > until
  const add = (list: TrackPiece[], start: number, moved = 0, plain = false) => {
    if (late()) return
    const { parts, skip } = tidy(list)
    const from = (start + Math.round(((moved + skip) / lengthOf(list)) * n)) % n
    const key = nameOf(parts)
    const old = rough.get(key)
    if (old && old.from === from) return
    // The view is right to a few percent.
    if (Math.abs(lengthOf(parts) / (n * GRID) - 1) > 0.07) return
    const lap = judge(parts, line, from, view, best + 4, true, plain)
    if (lap && lap.score < best) best = lap.score
    if (!old || (lap && lap.score < old.score)) rough.set(key, { parts, from, score: lap?.score ?? Infinity })
  }
  const settle = () => {
    for (const l of [...rough.values()].sort((a, b) => a.score - b.score).slice(0, 12)) {
      const key = nameOf(l.parts)
      if (l.score > best + 4 || found.get(key)?.from === l.from) continue
      const lap = judge(l.parts, line, l.from, view)
      if (lap) found.set(key, { ...lap, from: l.from })
    }
    return [...found.values()].sort((a, b) => a.score - b.score)
  }
  // Once a lap is known, its first joint is the origin of the floor.
  const zero = line.pts.reduce((b, p, i) => (Math.hypot(...p) < Math.hypot(...line.pts[b]) ? i : b), 0)
  if (known) add(known, zero)
  const starts = known ? [{ at: zero, heading: 0 }] : straightEnds(line)
  for (const { at, heading } of starts) {
    for (const shift of known ? [0] : [-3, 0, 3]) {
      if (late()) break
      const from = (at + shift + n) % n
      const { closed, open } = layAlong(line, from, heading)
      for (const lap of closed.slice(0, 8)) add(lap.parts, from)
      // Its neighbours may close, whether it does or not.
      const near = open[0] && rough.size === 0 && shift === 3 ? variants(open[0].parts) : []
      for (const v of near) add(v.parts, from, v.skip, v.plain)
    }
  }
  // The view may be a little off, and with it all lengths: try the neighbours of the best laps.
  const tried = new Set<string>()
  for (let round = 0; round < 3; round++) {
    const next = settle().slice(0, 2).filter((l) => !tried.has(nameOf(l.parts)))
    if (next.length === 0) break
    for (const lap of next) {
      if (late()) break
      tried.add(nameOf(lap.parts))
      for (const v of variants(lap.parts)) add(v.parts, lap.from, v.skip, v.plain)
    }
  }
  return settle()[0] ?? null
}

// ------------------------------------------------------------------ all together

const THINNEST = 0.018 // of the long side: a strip beside a rail, or a track too small to measure
/** Every loop that can be followed from a place in the image, in the order worth trying. */
function loopsFrom(img: Planes, place: Pt): Followed[] {
  const loops: { track: Followed; width: number; blind: number }[] = []
  for (const clip of CLIPS) {
    if (loops.length > 0) break
    for (const s of findStarts(img, place, clip)) {
      // Both ways round, and steering more quickly for tight bends seen at an angle.
      for (const quick of [1, 1.6]) {
        const track = follow(img, s, quick) ?? follow(img, { ...s, heading: s.heading + Math.PI }, quick)
        if (!track) continue
        const width = median(track.left.map((l, i) => Math.hypot(l[0] - track.right[i][0], l[1] - track.right[i][1])))
        if (width < THINNEST * Math.max(img.w, img.h)) break
        // Turning where the edges were not seen: little when a crossing was taken straight on.
        const c = track.centre
        const way = c.slice(1).map((p, i) => Math.atan2(p[1] - c[i][1], p[0] - c[i][0]))
        const blind = way.reduce((sum, h, i) => (i === 0 || track.seen[i] ? sum : sum + Math.abs(wrapAngle(h - way[i - 1]))), 0)
        loops.push({ track, width, blind })
        break
      }
    }
  }
  // Widest first: the strips between edge and rails run around the lap too. Of the same width the
  // surest: turning off at a crossing makes half a lap, and missing the start makes two.
  const full = 0.85 * Math.max(...loops.map((l) => l.width))
  return loops.sort((a, b) => Number(b.width > full) - Number(a.width > full) || (a.width > full ? a.blind - b.blind : b.width - a.width)).map((l) => l.track)
}

/**
 * Blur makes a track that is narrow in the photo look narrower still, and with it the whole lap
 * too long: a few percent, more than a section on a long one. The size at which real sections
 * follow the line best.
 */
function truerSize(line: Line): number {
  let best = 1
  let least = Infinity
  for (const size of [1, 0.985, 0.97, 0.955, 0.94, 1.015]) {
    const other = evenLine(line.pts.map(([x, y]) => [x * size, y * size]), 0)
    for (const { at, heading } of straightEnds(other).slice(0, 1)) {
      const { closed, open } = layAlong(other, at, heading)
      const cost = Math.min(closed[0]?.cost ?? Infinity, (open[0]?.cost ?? Infinity) + 5)
      if (cost < least) [least, best] = [cost, size]
    }
  }
  return best
}

const BUDGET_MS = 45_000 // for the search; long laps have endless variants

/**
 * Find the track the user tapped on (`tap` in fractions of the image). Null when it is not a lap.
 * After `budget` ms the best lap so far has to do.
 */
export function findTrack(pixels: Pixels, tap: Pt, budget = BUDGET_MS): PhotoTrack | null {
  const until = performance.now() + budget
  const img = toPlanes(pixels)
  const place: Pt = [tap[0] * img.w, tap[1] * img.h]
  let result: PhotoTrack | null = null
  let loops = loopsFrom(img, place)
  // The chequered line, a car or a joint under the finger: look around it.
  for (const r of [0.025, 0.05])
    for (let k = 0; k < 8 && loops.length === 0; k++) {
      const a = (k * Math.PI) / 4
      const d = r * Math.max(img.w, img.h)
      const near: Pt = [place[0] + d * Math.cos(a), place[1] + d * Math.sin(a)]
      if (near[0] >= 0 && near[1] >= 0 && near[0] < img.w && near[1] < img.h) loops = loopsFrom(img, near)
    }
  for (const track of loops.slice(0, 3)) {
    if (result && performance.now() > until) break
    let view = levelView(img, track)
    let line = evenLine(track.centre.map((p) => apply(view, p)), 2)
    const [l, r] = realEdges(img, view, line, track.clip)
    if (r - l > TRACK_WIDTH * 1.12) {
      const k = TRACK_WIDTH / (r - l)
      const mid = (l + r) / 2
      line = evenLine(line.pts.map((p, i) => [(p[0] - Math.sin(line.heading[i]) * mid) * k, (p[1] + Math.cos(line.heading[i]) * mid) * k]), 2)
      view = multiply([k, 0, 0, 0, k, 0, 0, 0, 1], view)
    }
    // Edges measured on the levelled floor are better than those seen on the way: level again.
    for (let round = 0; round < 2; round++) {
      line = measure(img, view, line, track.clip)
      const back = invert(view)
      const edge = (t: number) => line.pts.map((p, i): Pt => apply(back, [p[0] - Math.sin(line.heading[i]) * t * (line.half![i] ?? 99), p[1] + Math.cos(line.heading[i]) * t * (line.half![i] ?? 99)]))
      const seen = { centre: line.pts.map((p) => apply(back, p)), left: edge(-1), right: edge(1), seen: line.half!.map((h) => h !== null), clip: track.clip }
      if (seen.seen.filter(Boolean).length < 30) break
      view = levelView(img, seen)
      line = evenLine(seen.centre.map((p) => apply(view, p)), 1)
    }
    const size = truerSize(line)
    line = evenLine(line.pts.map(([x, y]) => [x * size, y * size]), 0)
    view = multiply([size, 0, 0, 0, size, 0, 0, 0, 1], view)
    let lap: Lap | null = null
    for (let round = 0; round < 3; round++) {
      line = measure(img, view, measure(img, view, line, track.clip), track.clip)
      const next = bestLap(line, view, lap?.parts ?? null, until)
      if (!next) break
      const same = lap && nameOf(lap.parts) === nameOf(next.parts)
      lap = next
      if (same || performance.now() > until) break
      // The lap tells the view better than the width alone: look again with it.
      const better = invert(lap.view)
      const old = invert(view)
      line = evenLine(line.pts.map((p) => apply(better, apply(old, p))), 0)
      view = better
    }
    const back = invert(view)
    const path = line.pts.map((p): Pt => apply(back, p)).map((p): Pt => [p[0] / img.w, p[1] / img.h])
    const from = path.reduce((b, p, i) => (away(p, tap, img) < away(path[b], tap, img) ? i : b), 0)
    const found = { path: [...path.slice(from), ...path.slice(0, from)], pieces: lap ? withPlaces(lap, img, place) : [] }
    if (found.pieces.length > 0) return found
    result ??= found
  }
  return result
}

const away = (p: Pt, q: Pt, img: Planes) => Math.hypot((p[0] - q[0]) * img.w, (p[1] - q[1]) * img.h)

/** Straights of a run with a crossing around each place `cuts` (mm from its beginning). Null when they do not fit. */
function layCrossings(length: number, cuts: number[]): TrackPiece[] | null {
  const half = SHAPES.crossing.mm / 2
  const out: TrackPiece[] = []
  let done = 0
  for (const cut of cuts) {
    const want = Math.round((cut - half - done) / 28.75)
    const free = [0, -1, 1, -2, 2].map((d) => (want + d) * 28.75).find((mm) => mm === 0 || straightsFor(mm))
    if (free === undefined) return null
    out.push(...(free === 0 ? [] : straightsFor(free)!), { kind: 'crossing', turn: null })
    done += free + 2 * half
  }
  const rest = length - done
  if (Math.abs(rest) < 1) return out
  const end = straightsFor(rest)
  return end && [...out, ...end]
}

/** The same lap with crossings where two straights meet: the search only knows lengths. */
function withCrossings(parts: TrackPiece[]): TrackPiece[] {
  const { joints } = buildTrack(parts)
  const runs: { from: number; to: number; at: Pt; dir: Pt; length: number; cuts: number[] }[] = []
  parts.forEach((p, i) => {
    if (p.turn) return
    const last = runs[runs.length - 1]
    if (last?.to === i) {
      last.to++
      last.length += SHAPES[p.kind].mm
    } else {
      const h = rad(joints[i].heading)
      runs.push({ from: i, to: i + 1, at: joints[i].at, dir: [Math.cos(h), Math.sin(h)], length: SHAPES[p.kind].mm, cuts: [] })
    }
  })
  for (let i = 0; i < runs.length; i++)
    for (let j = i + 1; j < runs.length; j++) {
      const [a, b] = [runs[i], runs[j]]
      const sin = a.dir[0] * b.dir[1] - a.dir[1] * b.dir[0]
      if (Math.abs(sin) < 0.95) continue // crossings are square
      const [x, y] = [b.at[0] - a.at[0], b.at[1] - a.at[1]]
      const s = (x * b.dir[1] - y * b.dir[0]) / sin
      const t = (x * a.dir[1] - y * a.dir[0]) / sin
      if (s < 100 || t < 100 || s > a.length - 100 || t > b.length - 100) continue
      a.cuts.push(s)
      b.cuts.push(t)
    }
  const out: TrackPiece[] = []
  let next = 0
  for (const run of runs) {
    if (run.cuts.length === 0) continue
    const laid = layCrossings(run.length, run.cuts.sort((a, b) => a - b))
    if (!laid) return parts
    out.push(...parts.slice(next, run.from), ...laid)
    next = run.to
  }
  return [...out, ...parts.slice(next)]
}

const UNSURE_MM = 4.5 // usually 2 to 3

/** The sections with their places in the photo, beginning with the tapped straight. */
function withPlaces(lap: Lap, img: Planes, tap: Pt): EditorPiece[] {
  const parts = withCrossings(lap.parts)
  const at = buildTrack(parts).mids.map((m) => apply(lap.view, m))
  const pieces = parts.map((p, i): EditorPiece => ({ ...p, at: [at[i][0] / img.h, at[i][1] / img.h], unsure: lap.off > UNSURE_MM }))
  let first = 0
  let near = Infinity
  pieces.forEach((p, i) => {
    const d = Math.hypot(at[i][0] - tap[0], at[i][1] - tap[1])
    if (p.kind === 'straight' && d < near) [near, first] = [d, i]
  })
  if (near < Infinity) pieces[first] = { ...pieces[first], kind: 'start' }
  return [...pieces.slice(first), ...pieces.slice(0, first)]
}
