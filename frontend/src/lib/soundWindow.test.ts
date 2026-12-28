import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { electSoundWindow, SoundWindow, type SoundPeer } from './soundWindow'

const peer = (id: string, over: Partial<SoundPeer> = {}): SoundPeer => ({ id, since: 0, on: true, tv: false, ready: true, ...over })

/** Synchronous stand-in for BroadcastChannel: delivers to every other open channel. */
class FakeChannel {
  static open = new Set<FakeChannel>()
  onmessage: ((ev: { data: unknown }) => void) | null = null
  constructor() {
    FakeChannel.open.add(this)
  }
  postMessage(data: unknown) {
    if (!FakeChannel.open.has(this)) return
    for (const c of [...FakeChannel.open]) if (c !== this) c.onmessage?.({ data })
  }
  close() {
    FakeChannel.open.delete(this)
  }
}

describe('electSoundWindow', () => {
  it('prefers a window that may play audio, then the TV, then the oldest', () => {
    const board = peer('a', { since: 1 })
    expect(electSoundWindow([board, peer('b', { since: 2 })])?.id).toBe('a')
    expect(electSoundWindow([board, peer('tv', { since: 2, tv: true })])?.id).toBe('tv')
    expect(electSoundWindow([board, peer('tv', { tv: true, ready: false })])?.id).toBe('a')
    expect(electSoundWindow([board, peer('tv', { tv: true, on: false })])?.id).toBe('a')
    expect(electSoundWindow([peer('a', { on: false })])).toBeNull()
  })
})

describe('SoundWindow', () => {
  let windows: SoundWindow[]
  const open = () => {
    const w = new SoundWindow()
    w.start()
    windows.push(w)
    return w
  }
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('BroadcastChannel', FakeChannel)
    sessionStorage.clear()
    windows = []
  })
  afterEach(() => {
    windows.forEach((w) => w.stop())
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('plays in exactly one window and hands over to the TV and back', () => {
    const board = open()
    vi.advanceTimersByTime(10)
    const other = open()
    board.setReady(true)
    other.setReady(true)
    expect([board.plays, other.plays]).toEqual([true, false])
    const lost = vi.fn()
    board.onLost = lost
    other.setTv(true)
    expect([board.plays, other.plays]).toEqual([false, true])
    expect(lost).toHaveBeenCalledOnce()
    other.setOn(false)
    expect([board.plays, other.plays]).toEqual([true, false])
    other.setOn(true)
    other.stop() // closed
    expect(board.plays).toBe(true)
  })

  it('forgets a window that vanished without a goodbye', () => {
    const board = open()
    const tv = open()
    board.setReady(true)
    tv.setReady(true)
    tv.setTv(true)
    // crashed: its channel says nothing any more
    FakeChannel.open.delete((tv as unknown as { channel: FakeChannel }).channel)
    vi.advanceTimersByTime(60_000)
    expect(board.plays).toBe(false) // a hidden window reports only once a minute
    vi.advanceTimersByTime(30_000)
    expect(board.plays).toBe(true)
  })
})
