// Draws a photo of a track: floor, sections with slots and joints, light, shadows, cars, noise,
// seen by a tilted camera. Stands in for real photos in the tests of the recognition.

import type { Pt } from '../lib/geometry'
import type { Pixels } from '../lib/photoTrack'
import { advance, buildTrack, SHAPES, type Pose } from '../lib/trackPieces'
import type { TrackPiece } from '../lib/types'

export interface Scene {
  floor: 'wood' | 'carpet' | 'light' | 'dark'
  /** Camera tilt and direction, in degrees; turn of the track in the picture. */
  tilt: number
  from: number
  turn: number
  /** Focal length as a part of the long side. */
  focal: number
  noise: number
  /** Barrel distortion: how far the corners are pulled in. */
  lens: number
  shadow: boolean
  cars: number
  width: number
  height: number
  seed: number
}
export const SCENE: Scene = { floor: 'wood', tilt: 25, from: 20, turn: 10, focal: 0.75, noise: 6, lens: 0, shadow: true, cars: 0, width: 1000, height: 750, seed: 1 }

export function random(seed: number) {
  let s = seed * 7919 + 13
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t)

export function drawScene(parts: TrackPiece[], opts: Partial<Scene> = {}): { photo: Pixels; place: (part: number, t?: number) => Pt } {
  const o = { ...SCENE, ...opts }
  const rnd = random(o.seed)
  const { path, joints } = buildTrack(parts)
  const xs = path.map((p) => p[0])
  const ys = path.map((p) => p[1])
  const mid: Pt = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
  const f = o.focal * Math.max(o.width, o.height)
  const r = (d: number) => (d * Math.PI) / 180
  const [ct, st, ca, sa, cr, sr] = [Math.cos(r(o.tilt)), Math.sin(r(o.tilt)), Math.cos(r(o.from)), Math.sin(r(o.from)), Math.cos(r(o.turn)), Math.sin(r(o.turn))]
  // Floor -> camera: turn, look from the side `from`, tilt.
  const project = (p: Pt, dist: number): Pt => {
    const [x, y] = [p[0] - mid[0], p[1] - mid[1]]
    const [u, v] = [x * cr - y * sr, x * sr + y * cr]
    const [a, b] = [u * ca + v * sa, -u * sa + v * ca]
    const z = dist - b * st
    const [px, py] = [(f * a) / z, (f * b * ct) / z]
    return [px * ca - py * sa + o.width / 2, px * sa + py * ca + o.height / 2]
  }
  const unproject = (q: Pt, dist: number): Pt => {
    const [ex, ey] = [q[0] - o.width / 2, q[1] - o.height / 2]
    const pull = 1 + (o.lens * (ex * ex + ey * ey)) / (o.width * o.width + o.height * o.height) * 4
    const [qx, qy] = [ex * pull, ey * pull]
    const [px, py] = [qx * ca + qy * sa, -qx * sa + qy * ca]
    const b = (py * dist) / (f * ct + py * st)
    const a = (px * (dist - b * st)) / f
    const [u, v] = [a * ca - b * sa, a * sa + b * ca]
    return [u * cr + v * sr + mid[0], -u * sr + v * cr + mid[1]]
  }
  let dist = 1500
  const fits = () => path.every((p) => {
    const q = project(p, dist)
    const m = (130 * f) / dist
    return q[0] > m && q[1] > m && q[0] < o.width - m && q[1] < o.height - m
  })
  while (!fits()) dist *= 1.03

  const poses: Pose[] = joints.map((j) => ({ x: j.at[0], y: j.at[1], heading: j.heading }))
  /** Place on a section: along it in mm and across it from the middle. */
  const onPart = (i: number, p: Pt): [number, number] | null => {
    const s = SHAPES[parts[i].kind]
    const h = r(poses[i].heading)
    const [x, y] = [p[0] - poses[i].x, p[1] - poses[i].y]
    const [u, v] = [x * Math.cos(h) + y * Math.sin(h), -x * Math.sin(h) + y * Math.cos(h)]
    if (s.radius === 0) return u >= 0 && u <= s.mm && Math.abs(v) <= 99 ? [u, v] : null
    const side = parts[i].turn === 'right' ? 1 : -1
    const c = v * side - s.radius
    const a = Math.atan2(u, -c)
    const off = s.radius - Math.hypot(u, c)
    return a >= 0 && a <= r(s.angle) && Math.abs(off) <= 99 ? [a * s.radius, off] : null
  }
  const cars = Array.from({ length: o.cars }, () => ({ i: Math.floor(rnd() * parts.length), t: 60 + rnd() * 60, side: rnd() < 0.5 ? -45 : 45, c: [200 * rnd(), 200 * rnd(), 200 * rnd()] }))
  const FLOORS = { wood: [168, 122, 78], carpet: [120, 128, 142], light: [205, 200, 192], dark: [88, 66, 50] }
  const base = FLOORS[o.floor]
  const shade = [rnd() * 0.6 + 0.2, rnd() * 0.6 + 0.2]
  const clutter = Array.from({ length: 5 }, () => ({ x: rnd() * o.width, y: rnd() * o.height, r: 10 + rnd() * 25, c: [rnd() * 255, rnd() * 255, rnd() * 255] }))
  const crossing = parts.map((p) => p.kind === 'crossing')
  const data = new Uint8ClampedArray(o.width * o.height * 4)
  let hint = 0
  for (let y = 0; y < o.height; y++)
    for (let x = 0; x < o.width; x++) {
      const p = unproject([x, y], dist)
      let colour = base
      if (o.floor === 'wood' || o.floor === 'dark') {
        const plank = Math.floor(p[1] / 140)
        colour = mix(base, [40, 25, 15], 0.12 * Math.abs(Math.sin(plank * 12.9)) + 0.05 * Math.abs(Math.sin(p[0] / 37 + plank * 5) * Math.sin(p[1] / 9)))
        if (((p[1] % 140) + 140) % 140 < 5) colour = mix(base, [20, 10, 5], 0.55)
      } else if (o.floor === 'carpet') {
        const g = 14 * (rnd() - 0.5)
        colour = base.map((v) => v + g)
      }
      for (const c of clutter) if (Math.hypot(x - c.x, y - c.y) < c.r) colour = c.c
      // Neighbouring pixels mostly lie on the same section.
      let hit: [number, number] | null = null
      for (let k = 0; k < parts.length && !hit; k++) {
        const i = (hint + k) % parts.length
        hit = onPart(i, p)
        if (hit) hint = i
      }
      if (hit) {
        const [s, off] = hit
        colour = [52, 53, 56]
        const slot = Math.abs(Math.abs(off) - 45)
        if (slot < 2.5) colour = [15, 15, 15]
        else if (slot < 9) colour = [150, 150, 152]
        else if (!crossing[hint] && Math.abs(off) < 2) colour = [90, 90, 92]
        if (s < 2 || SHAPES[parts[hint].kind].mm - s < 2) colour = [25, 25, 26]
        if (parts[hint].kind === 'start' && Math.abs(s - 170) < 25) colour = (Math.floor(s / 12) + Math.floor((off + 200) / 12)) % 2 ? [225, 225, 225] : [30, 30, 30]
        for (const c of cars) if (c.i === hint && Math.abs(s - c.t) < 60 && Math.abs(off - c.side) < 28) colour = c.c
      }
      let light = 1.15 - 0.5 * Math.hypot(x / o.width - shade[0], y / o.height - shade[1])
      if (o.shadow && x / o.width + 0.5 * (y / o.height) > 0.95) light *= 0.72
      const j = (y * o.width + x) * 4
      for (let k = 0; k < 3; k++) data[j + k] = colour[k] * light + 12 + o.noise * (rnd() + rnd() + rnd() - 1.5) * 1.5
      data[j + 3] = 255
    }
  return {
    photo: { data, width: o.width, height: o.height },
    place: (i, t = 0.5) => {
      const q = advance(poses[i], parts[i], t)
      const [u, v] = project([q.x, q.y], dist)
      return [u / o.width, v / o.height]
    },
  }
}
