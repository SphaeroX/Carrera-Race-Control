/**
 * Several windows of the same browser (dashboard on the laptop, TV mode on the second screen) get
 * the same messages, so each would play the same line and beep. They agree over a
 * BroadcastChannel on the one that plays: a window the browser lets play audio before a blocked
 * one, then a TV window, then the oldest. Every window has its own on/off switch.
 */
const CHANNEL = 'carrera.sound'
const SWITCH_KEY = 'carrera.sound.here' // sessionStorage: per window, survives a reload
const HEARTBEAT_MS = 5000
/** Browsers run the timers of a hidden window only once a minute: it must not count as gone. */
const GONE_MS = 75_000

export interface SoundPeer {
  id: string
  since: number
  on: boolean
  tv: boolean
  /** The browser allows audio here (somebody clicked or pressed a key). */
  ready: boolean
}

type Message = { type: 'hello' | 'state'; peer: SoundPeer } | { type: 'bye'; id: string }

/** The window that plays, or null when all are switched off. */
export function electSoundWindow(peers: SoundPeer[]): SoundPeer | null {
  const rank = (p: SoundPeer) => (p.ready ? 2 : 0) + (p.tv ? 1 : 0)
  const [first] = peers
    .filter((p) => p.on)
    .sort((a, b) => rank(b) - rank(a) || a.since - b.since || a.id.localeCompare(b.id))
  return first ?? null
}

function loadSwitch(): boolean {
  try {
    return sessionStorage.getItem(SWITCH_KEY) !== 'off'
  } catch {
    return true
  }
}

export class SoundWindow {
  private me: SoundPeer = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
    since: Date.now(),
    on: loadSwitch(),
    tv: false,
    ready: false,
  }
  private peers = new Map<string, { peer: SoundPeer; seen: number }>()
  private channel: BroadcastChannel | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private listeners = new Set<() => void>()
  /** `onLost` runs when another window takes over while this one may be speaking. */
  onLost: () => void = () => undefined

  start(): void {
    if (this.channel || typeof BroadcastChannel === 'undefined') return
    this.channel = new BroadcastChannel(CHANNEL)
    this.channel.onmessage = (ev) => this.receive(ev.data as Message)
    this.send({ type: 'hello', peer: this.me })
    this.timer = setInterval(() => this.send({ type: 'state', peer: this.me }), HEARTBEAT_MS)
    window.addEventListener('pagehide', this.leave)
    window.addEventListener('pageshow', this.announce)
  }

  stop(): void {
    this.leave()
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.channel?.close()
    this.channel = null
    this.peers.clear()
    window.removeEventListener('pagehide', this.leave)
    window.removeEventListener('pageshow', this.announce)
  }

  /** This window plays commentary and effects. */
  get plays(): boolean {
    const now = Date.now()
    for (const [id, p] of this.peers) if (now - p.seen > GONE_MS) this.peers.delete(id)
    return electSoundWindow([this.me, ...[...this.peers.values()].map((p) => p.peer)])?.id === this.me.id
  }

  get on(): boolean {
    return this.me.on
  }

  setOn(on: boolean): void {
    try {
      sessionStorage.setItem(SWITCH_KEY, on ? 'on' : 'off')
    } catch {
      /* storage unavailable */
    }
    this.update({ on })
  }

  setTv(tv: boolean): void {
    this.update({ tv })
  }

  setReady(ready: boolean): void {
    this.update({ ready })
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  private update(patch: Partial<SoundPeer>): void {
    if (Object.entries(patch).every(([k, v]) => this.me[k as keyof SoundPeer] === v)) return
    const played = this.plays
    this.me = { ...this.me, ...patch }
    this.announce()
    this.changed(played)
  }

  private receive(m: Message): void {
    const played = this.plays
    if (m.type === 'bye') this.peers.delete(m.id)
    else {
      this.peers.set(m.peer.id, { peer: m.peer, seen: Date.now() })
      if (m.type === 'hello') this.announce()
    }
    this.changed(played)
  }

  private changed(played: boolean): void {
    if (played && !this.plays) this.onLost()
    this.listeners.forEach((l) => l())
  }

  private announce = () => this.send({ type: 'state', peer: this.me })
  private leave = () => this.send({ type: 'bye', id: this.me.id })

  private send(m: Message): void {
    this.channel?.postMessage(m)
  }
}

export const soundWindow = new SoundWindow()
