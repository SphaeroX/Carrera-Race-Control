import { describe, expect, it } from 'vitest'
import {
  advance,
  dismiss,
  dropKind,
  emptyQueue,
  endOf,
  enqueue,
  EXIT_MS,
  isExiting,
  MAX_QUEUE,
  maxWaitOf,
  nextWake,
  priorityOf,
  type Banner,
  type BannerKind,
} from './bannerQueue'

const mk = (id: string, kind: BannerKind = 'overtake', durationMs = 3000): Banner => ({
  id,
  kind,
  priority: priorityOf(kind),
  durationMs,
  layout: 'lower',
  title: id,
})

describe('banner queue', () => {
  it('shows the first banner immediately and queues the next without overlap', () => {
    let q = enqueue(emptyQueue, mk('a'), 0)
    expect(q.active?.banner.id).toBe('a')
    q = enqueue(q, mk('b'), 100)
    expect(q.active?.banner.id).toBe('a')
    expect(q.queue).toHaveLength(1)
  })

  it('only starts the next banner after the active one finished its exit', () => {
    let q = enqueue(emptyQueue, mk('a', 'overtake', 1000), 0)
    q = enqueue(q, mk('b'), 10)
    q = advance(q, 1000)
    expect(isExiting(q.active!, 1000)).toBe(true)
    expect(q.active?.banner.id).toBe('a')
    q = advance(q, 1000 + EXIT_MS)
    expect(q.active?.banner.id).toBe('b')
    expect(q.active?.startedAt).toBe(1000 + EXIT_MS)
  })

  it('plays higher priority first, FIFO within the same priority', () => {
    let q = enqueue(emptyQueue, mk('first', 'pit_in', 100), 0)
    q = enqueue(q, mk('pit1', 'pit_in', 100), 1)
    q = enqueue(q, mk('over', 'overtake', 100), 2)
    q = enqueue(q, mk('fast', 'fastest_lap', 100), 3)
    q = enqueue(q, mk('pit2', 'pit_out', 100), 4)
    const order: string[] = []
    while (q.active) {
      order.push(q.active.banner.id)
      q = advance(q, endOf(q.active))
    }
    expect(order).toEqual(['first', 'fast', 'over', 'pit1', 'pit2'])
  })

  it('ignores duplicates of the active or queued banner', () => {
    let q = enqueue(emptyQueue, mk('a'), 0)
    q = enqueue(q, mk('a'), 5)
    q = enqueue(q, mk('b'), 6)
    q = enqueue(q, mk('b'), 7)
    expect(q.queue).toHaveLength(1)
  })

  it('drops banners that waited too long', () => {
    let q = enqueue(emptyQueue, mk('a', 'overtake', 60000), 0)
    q = enqueue(q, mk('stale'), 1)
    q = enqueue(q, mk('fuel', 'low_fuel'), 1)
    q = advance(q, maxWaitOf('overtake') + 5)
    expect(q.queue.map((e) => e.banner.id)).toEqual(['fuel']) // moves on the track age faster
    q = advance(q, maxWaitOf('low_fuel') + 5)
    expect(q.queue).toHaveLength(0)
  })

  it('bounds the queue, dropping the least important', () => {
    let q = enqueue(emptyQueue, mk('active', 'overtake', 60000), 0)
    for (let i = 0; i < MAX_QUEUE + 3; i++) q = enqueue(q, mk(`p${i}`, 'pit_in'), 1)
    q = enqueue(q, mk('record', 'track_record'), 2)
    expect(q.queue.length).toBeLessThanOrEqual(MAX_QUEUE)
    expect(q.queue.some((e) => e.banner.id === 'record')).toBe(true)
  })

  it('the chequered flag wipes lower priorities and ends the active banner at once', () => {
    let q = enqueue(emptyQueue, mk('a', 'overtake', 60000), 0)
    q = enqueue(q, mk('b', 'pit_in'), 1)
    q = enqueue(q, mk('end', 'chequered', Infinity), 2)
    expect(isExiting(q.active!, 2)).toBe(true)
    expect(q.queue.map((e) => e.banner.id)).toEqual(['end'])
    expect(advance(q, 2 + EXIT_MS).active?.banner.id).toBe('end')
  })

  it('a control banner pre-empts and drops waiting overtakes, a normal one does not pre-empt', () => {
    let q = enqueue(emptyQueue, mk('a', 'fastest_lap', 5000), 0)
    q = enqueue(q, mk('over'), 1)
    expect(isExiting(q.active!, 1)).toBe(false)
    q = enqueue(q, mk('go', 'control'), 2)
    expect(isExiting(q.active!, 2)).toBe(true)
    expect(q.queue.map((e) => e.banner.id)).toEqual(['go'])
  })

  it('keeps only the newest waiting overtake and fastest lap', () => {
    let q = enqueue(emptyQueue, mk('a', 'pit_in'), 0)
    for (const [id, kind] of [['o1', 'overtake'], ['f1', 'fastest_lap'], ['o2', 'overtake'], ['f2', 'fastest_lap']] as const) {
      q = enqueue(q, mk(id, kind), 1)
    }
    expect(q.queue.map((e) => e.banner.id)).toEqual(['o2', 'f2'])
  })

  it('drops a banner that waited and is no longer true, but shows a fresh one', () => {
    const never = () => false
    expect(enqueue(emptyQueue, mk('fresh'), 0, never).active?.banner.id).toBe('fresh')
    let q = enqueue(emptyQueue, mk('a', 'pit_in', 1000), 0)
    q = enqueue(q, mk('waits'), 1)
    q = advance(q, 1000 + EXIT_MS, never)
    expect(q).toEqual(emptyQueue)
  })

  it('dropKind takes a kind off the screen and out of the queue', () => {
    let q = enqueue(emptyQueue, mk('a'), 0)
    q = enqueue(q, mk('b'), 1)
    q = enqueue(q, mk('p', 'pit_in'), 1)
    q = dropKind(q, 'overtake', 10)
    expect(isExiting(q.active!, 10)).toBe(true)
    expect(q.queue.map((e) => e.banner.id)).toEqual(['p'])
  })

  it('sticky banners stay until dismissed, then exit and free the stage', () => {
    let q = enqueue(emptyQueue, mk('end', 'chequered', Infinity), 0)
    q = advance(q, 600000)
    expect(q.active?.banner.id).toBe('end')
    expect(nextWake(q, 600000)).toBeNull()
    q = dismiss(q, 'end', 700000)
    expect(isExiting(q.active!, 700000)).toBe(true)
    expect(nextWake(q, 700000)).toBe(EXIT_MS)
    q = advance(q, 700000 + EXIT_MS)
    expect(q.active).toBeNull()
  })

  it('nextWake points at the exit start, then at the end', () => {
    const q = enqueue(emptyQueue, mk('a'), 0)
    expect(nextWake(q, 1000)).toBe(2000)
    expect(nextWake(q, 3100)).toBe(EXIT_MS - 100)
    expect(nextWake(emptyQueue, 0)).toBeNull()
  })
})
