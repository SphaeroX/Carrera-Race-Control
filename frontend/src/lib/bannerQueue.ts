/**
 * Pure queue for the TV broadcast banners: one banner on screen at a time (never overlapping),
 * higher priority first, FIFO inside a priority, stale entries dropped, and the banners that must
 * not wait take the screen at once. The React layer only feeds it events and a clock; all timing
 * rules live here so they can be tested without a DOM.
 */

import type { BannerContext } from './tvBanners'

export type BannerKind =
  | 'fastest_lap'
  | 'track_record'
  | 'overtake'
  | 'pit_in'
  | 'pit_out'
  | 'low_fuel'
  | 'pit_missed'
  | 'control'
  | 'chequered'
  | 'false_start'
  | 'incident_cleared'
  | 'session_result'

export interface Banner {
  /** Unique key: a banner with the id of one already queued or on screen is ignored. */
  id: string
  kind: BannerKind
  /** Higher shows first. */
  priority: number
  /** Time fully visible, ms. `Infinity` = stays until dismissed (results card). */
  durationMs: number
  /** Lower-third strip or centred card. */
  layout: 'lower' | 'center'
  title: string
  subtitle?: string
  /** Accent colour (a car colour); kind-specific colours come from CSS. */
  color?: string
  /** Driver photo (display only) of the featured car. */
  photo?: string
  /** An overtake: the car and the place it won, to drop the banner once that is no longer true. */
  gained?: { address: number; position: number }
  /** Classification of a results card. */
  rows?: ResultRow[]
  /** Results card of a race with a winner: chequered wipe, confetti and a larger first row. */
  winner?: boolean
  /** Results card: the same card in the language and with the photos of now. */
  rewrite?: (c: BannerContext) => Banner
}

export interface ResultRow {
  pos: number
  name: string
  color: string
  laps: number
  best: string
  /** Gap to the winner (time or laps). */
  gap: string
  photo?: string
  /** Penalty text. */
  note?: string
  record?: boolean
}

export interface ActiveBanner {
  banner: Banner
  startedAt: number
  /** The exit animation starts here. */
  exitAt: number
}

export interface QueueState {
  active: ActiveBanner | null
  queue: { banner: Banner; at: number }[]
}

export const EXIT_MS = 500
export const MAX_QUEUE = 8
/** A banner that waited longer than this is no longer news: moves on the track age fast. */
const MAX_WAIT_MS: Record<BannerKind, number> = {
  overtake: 3000,
  pit_in: 3000,
  pit_out: 3000,
  incident_cleared: 3000,
  control: 3000,
  fastest_lap: 5000,
  low_fuel: 8000,
  pit_missed: 15000,
  false_start: 15000,
  track_record: 15000,
  chequered: Infinity,
  session_result: Infinity,
}
export const maxWaitOf = (kind: BannerKind) => MAX_WAIT_MS[kind]
/** These end a less important banner on screen instead of waiting for it. */
const PREEMPTS: ReadonlySet<BannerKind> = new Set(['control', 'false_start', 'chequered', 'session_result'])
/** Only the newest waiting banner of these kinds is kept. */
const LATEST_ONLY: ReadonlySet<BannerKind> = new Set(['overtake', 'fastest_lap'])
/** Banners at or above this priority wipe lower ones still waiting (e.g. the chequered flag). */
export const CLEARING_PRIORITY = 9

export const emptyQueue: QueueState = { active: null, queue: [] }

const PRIORITY: Record<BannerKind, number> = {
  low_fuel: 1,
  pit_missed: 3,
  pit_in: 1,
  pit_out: 1,
  overtake: 2,
  fastest_lap: 3,
  control: 4,
  track_record: 5,
  false_start: 6,
  incident_cleared: 2,
  chequered: CLEARING_PRIORITY,
  session_result: CLEARING_PRIORITY,
}
export const priorityOf = (kind: BannerKind) => PRIORITY[kind]

export function endOf(a: ActiveBanner): number {
  return a.exitAt + EXIT_MS
}

type IsTrue = (b: Banner) => boolean
const always: IsTrue = () => true

/**
 * Move the queue forward to `now`: retire the active banner, drop stale entries, start the next.
 * `isTrue` may veto a banner that had to wait and is contradicted by the race by now.
 */
export function advance(state: QueueState, now: number, isTrue: IsTrue = always): QueueState {
  let { active, queue } = state
  let changed = false
  if (active && now >= endOf(active)) {
    active = null
    changed = true
  }
  const fresh = queue.filter((q) => now - q.at <= MAX_WAIT_MS[q.banner.kind] && (q.at === now || isTrue(q.banner)))
  if (fresh.length !== queue.length) {
    queue = fresh
    changed = true
  }
  if (!active && queue.length > 0) {
    // Stable pick: highest priority, then the oldest.
    let best = 0
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].banner.priority > queue[best].banner.priority) best = i
    }
    const next = queue[best].banner
    queue = queue.filter((_, i) => i !== best)
    active = { banner: next, startedAt: now, exitAt: now + next.durationMs }
    changed = true
  }
  return changed ? { active, queue } : state
}

export function enqueue(state: QueueState, banner: Banner, now: number, isTrue: IsTrue = always): QueueState {
  if (state.active?.banner.id === banner.id || state.queue.some((q) => q.banner.id === banner.id)) {
    return advance(state, now, isTrue)
  }
  let { active, queue } = state
  if (LATEST_ONLY.has(banner.kind)) queue = queue.filter((q) => q.banner.kind !== banner.kind)
  if (banner.kind === 'control') queue = queue.filter((q) => q.banner.kind !== 'overtake')
  if (active && PREEMPTS.has(banner.kind) && banner.priority > active.banner.priority && active.exitAt > now) {
    active = { ...active, exitAt: now }
  }
  if (banner.priority >= CLEARING_PRIORITY) queue = queue.filter((q) => q.banner.priority >= banner.priority)
  queue = [...queue, { banner, at: now }]
  if (queue.length > MAX_QUEUE) {
    // Drop the least important, oldest entry.
    let worst = 0
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].banner.priority < queue[worst].banner.priority) worst = i
    }
    queue = queue.filter((_, i) => i !== worst)
  }
  return advance({ active, queue }, now, isTrue)
}

/** Take the banners of `kind` off the screen and out of the queue. */
export function dropKind(state: QueueState, kind: BannerKind, now: number): QueueState {
  const next = { ...state, queue: state.queue.filter((q) => q.banner.kind !== kind) }
  return next.active?.banner.kind === kind ? dismiss(next, next.active.banner.id, now) : next
}

/** Start the exit animation of the banner with `id` now (used by sticky cards). */
export function dismiss(state: QueueState, id: string, now: number): QueueState {
  if (state.active?.banner.id === id && state.active.exitAt > now) {
    return advance({ ...state, active: { ...state.active, exitAt: now } }, now)
  }
  if (state.queue.some((q) => q.banner.id === id)) {
    return { ...state, queue: state.queue.filter((q) => q.banner.id !== id) }
  }
  return state
}

export function isExiting(a: ActiveBanner, now: number): boolean {
  return now >= a.exitAt
}

/** ms until the queue needs another `advance` call, or null when it is idle / waiting for dismissal. */
export function nextWake(state: QueueState, now: number): number | null {
  const a = state.active
  if (!a) return state.queue.length > 0 ? 0 : null
  const exit = a.exitAt === Infinity ? Infinity : a.exitAt
  const target = now < exit ? exit : endOf(a)
  return target === Infinity ? null : Math.max(0, target - now)
}
