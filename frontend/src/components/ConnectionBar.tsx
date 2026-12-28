import { useEffect, useState } from 'react'
import { useT } from '../i18n/useT'
import type { TKey } from '../i18n'
import { api } from '../lib/api'
import { cancelOrDisconnect, connectTrack, isRetrying } from '../lib/connection'
import { connectionErrorMessage, guarded } from '../lib/errors'
import { saveSettings } from '../lib/settingsSave'
import { SCAN_EVENT } from '../lib/shortcutActions'
import { useStore } from '../lib/store'
import type { ConnectionInfo, ScanDevice, TrackMode } from '../lib/types'
import { Modal } from './Modal'

const MODES: TrackMode[] = ['ble', 'serial', 'simulator']
const PILL: Record<ConnectionInfo['status'], string> = {
  disconnected: 'bg-line text-ink',
  connecting: 'bg-amber text-black',
  connected: 'bg-go text-black',
  error: 'bg-signal text-white',
}
const DOT: Record<ConnectionInfo['status'], string> = {
  disconnected: 'bg-dim',
  connecting: 'bg-amber animate-pulse',
  connected: 'bg-go',
  error: 'bg-signal',
}
const TYPE: Record<TrackMode, TKey> = { simulator: 'rc.conn.sim', ble: 'rc.conn.ble', serial: 'rc.conn.serial' }
const field = 'min-h-11 min-w-0 rounded-md border border-line bg-panel-2 px-3 disabled:opacity-50'

/** The connection form: type, device, connect / cancel / disconnect and what went wrong. */
export function ConnectionBar() {
  const t = useT()
  const conn = useStore((s) => s.connection)
  const saved = useStore((s) => s.settings?.track)
  const [mode, setMode] = useState<TrackMode | null>(null)
  const [address, setAddress] = useState<string | null>(null)
  const [devices, setDevices] = useState<ScanDevice[]>([])
  const [scanning, setScanning] = useState(false)
  const [busy, setBusy] = useState(false)

  const connected = conn.status === 'connected'
  const connecting = conn.status === 'connecting'
  // While a link is up or being made, show that one; otherwise what would be connected.
  const effMode = connected || connecting ? conn.mode : (mode ?? saved?.mode ?? conn.mode)
  const effAddress = address ?? saved?.address ?? conn.address ?? ''
  const needsAddress = effMode !== 'simulator'
  const reason = connectionErrorMessage(conn, t)
  const message =
    conn.status === 'error' ? reason : isRetrying(conn) ? t('rc.conn.retry', { reason: reason ?? '' }) : null

  const scan = async () => {
    setScanning(true)
    const res = await guarded(() => api.scan())
    setScanning(false)
    if (res) {
      setDevices(res.devices)
      if (res.devices.length === 0) useStore.getState().pushToast(t('connection.no_devices'), 'info')
      else if (!effAddress) setAddress(res.devices[0].address)
    }
  }
  // The scan shortcut fills this form's device list (only when a scan is possible here).
  const canScan = needsAddress && !connected && !connecting && !scanning
  useEffect(() => {
    const on = (e: Event) => {
      const { detail } = e as CustomEvent<{ handled: boolean }>
      if (!canScan || detail.handled) return
      detail.handled = true
      void scan()
    }
    window.addEventListener(SCAN_EVENT, on)
    return () => window.removeEventListener(SCAN_EVENT, on)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `scan` is recreated every render
  }, [canScan, effMode, effAddress])
  const connect = async () => {
    setBusy(true)
    await connectTrack(effMode, needsAddress ? effAddress || null : null)
    setBusy(false)
  }
  const disconnect = async () => {
    setBusy(true)
    await cancelOrDisconnect()
    setBusy(false)
  }
  const autoConnect = (on: boolean) =>
    void guarded(() => saveSettings((s) => ({ ...s, track: { ...s.track, auto_connect: on } })))

  return (
    <section className="flex flex-col gap-3" aria-label={t('connection.title')}>
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`rounded-full px-4 py-1 text-sm font-bold ${PILL[conn.status]}`}
          data-testid="connection-pill"
          data-status={conn.status}
        >
          {t(`connection.status.${conn.status}`)}
        </span>
        <select
          className={field}
          aria-label={t('connection.mode')}
          value={effMode}
          disabled={connected || connecting}
          onChange={(e) => setMode(e.target.value as TrackMode)}
        >
          {MODES.map((m) => (
            <option key={m} value={m}>
              {t(`connection.mode.${m}`)}
            </option>
          ))}
        </select>
        {needsAddress && (
          <>
            <select
              className={`${field} flex-1 basis-52`}
              aria-label={t('connection.device')}
              value={effAddress}
              disabled={connected || connecting}
              onChange={(e) => setAddress(e.target.value)}
            >
              <option value="">{t('connection.pick_device')}</option>
              {effAddress && !devices.some((d) => d.address === effAddress) && (
                <option value={effAddress}>{effAddress}</option>
              )}
              {devices
                .filter((d) => (effMode === 'ble' ? d.kind === 'ble' : d.kind === 'serial'))
                .map((d) => (
                  <option key={d.address} value={d.address}>
                    {d.name ? `${d.name} (${d.address})` : d.address}
                  </option>
                ))}
            </select>
            <button
              type="button"
              className={`${field} px-4 font-bold hover:border-amber`}
              disabled={!canScan}
              onClick={() => void scan()}
            >
              {scanning ? t('connection.scanning') : t('connection.scan')}
            </button>
          </>
        )}
        {connected || connecting ? (
          // Cancel stays usable while our own connect request is still pending (`busy`).
          <button
            type="button"
            data-testid={connecting ? 'connect-cancel' : 'disconnect'}
            className={`${field} px-4 font-bold hover:border-signal`}
            disabled={busy && connected}
            onClick={() => void disconnect()}
          >
            {connecting ? t('rc.conn.cancel') : t('connection.disconnect')}
          </button>
        ) : (
          <button
            type="button"
            className="min-h-11 rounded-md bg-go px-6 font-black uppercase tracking-wide text-black disabled:opacity-40"
            disabled={busy || (needsAddress && !effAddress)}
            onClick={() => void connect()}
          >
            {t('connection.connect')}
          </button>
        )}
      </div>
      {message && (
        <p
          role="alert"
          className="rounded-md border border-signal bg-[#2a1210] px-3 py-2 text-[#ff8a80]"
          data-testid="connection-error"
        >
          {message}
        </p>
      )}
      {needsAddress && saved && (
        <label className="flex min-h-11 items-center gap-3 self-start">
          <input
            type="checkbox"
            className="h-5 w-5 accent-go"
            checked={saved.auto_connect ?? false}
            onChange={(e) => autoConnect(e.target.checked)}
          />
          {t('rc.conn.auto')}
        </label>
      )}
    </section>
  )
}

/** Compact status in the header; a tap opens the whole form. */
export function ConnectionChip() {
  const t = useT()
  const conn = useStore((s) => s.connection)
  const [open, setOpen] = useState(false)
  const text =
    conn.status === 'connected'
      ? t(TYPE[conn.mode])
      : t(conn.status === 'connecting' ? 'rc.conn.connecting' : 'rc.conn.off')
  const label = t('rc.conn.chip', { status: `${t(`connection.status.${conn.status}`)}, ${text}` })
  return (
    <>
      <button
        type="button"
        data-testid="connection-chip"
        data-status={conn.status}
        aria-label={label}
        title={label}
        className="flex min-h-9 min-w-11 justify-center items-center gap-2 rounded-md border border-line bg-panel-2 px-3 text-sm font-bold hover:border-amber"
        onClick={() => setOpen(true)}
      >
        <span aria-hidden className={`h-3 w-3 shrink-0 rounded-full ${DOT[conn.status]}`} />
        <span className="max-[479px]:sr-only">{text}</span>
      </button>
      {open && (
        <Modal label={t('connection.title')} onClose={() => setOpen(false)} width="max-w-2xl">
          <h2 className="mb-3 text-2xl font-black">{t('connection.title')}</h2>
          <ConnectionBar />
          <button
            type="button"
            className="mt-3 min-h-11 self-end rounded-md border border-line px-5 font-bold uppercase hover:border-amber"
            onClick={() => setOpen(false)}
          >
            {t('ev.close')}
          </button>
        </Modal>
      )}
    </>
  )
}

/** Takes the leaderboard's place while no track is connected: there is nothing to time yet. */
export function ConnectCard({ className = '' }: { className?: string }) {
  const t = useT()
  return (
    <div
      data-testid="connect-card"
      className={`flex flex-col justify-center gap-4 rounded-lg border-2 border-amber bg-panel p-5 ${className}`}
    >
      <h2 className="text-2xl font-black leading-tight min-[1200px]:text-3xl">{t('rc.conn.card_title')}</h2>
      <ol className="flex max-w-prose list-decimal flex-col gap-1 pl-6 text-lg leading-snug marker:font-black marker:text-amber">
        <li>{t('rc.conn.step1')}</li>
        <li>{t('rc.conn.step2')}</li>
        <li>{t('rc.conn.step3')}</li>
      </ol>
      <ConnectionBar />
      <p className="text-dim">{t('rc.conn.no_track')}</p>
    </div>
  )
}

/** During a race: laps are lost for as long as the link is down. */
export function LinkLostBanner() {
  const t = useT()
  const conn = useStore((s) => s.connection)
  const phase = useStore((s) => s.race.phase)
  const racing = phase === 'starting' || phase === 'running' || phase === 'paused'
  if (!racing || conn.status === 'connected') return null
  return (
    <div
      role="alert"
      data-testid="link-lost"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-signal px-4 py-2 text-white"
    >
      <span className="flex-1 basis-60">
        <span className="block text-xl font-black leading-tight">{t('rc.conn.lost_banner')}</span>
        <span>{connectionErrorMessage(conn, t)}</span>
      </span>
      <ConnectionChip />
    </div>
  )
}
