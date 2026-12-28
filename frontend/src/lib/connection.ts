import { api, ApiError } from './api'
import { audioPlayer } from './audio'
import { guarded, notifyError } from './errors'
import { useStore } from './store'
import type { ConnectionInfo, TrackMode } from './types'

// Connect / cancel / disconnect, shared by the connection form and the keyboard shortcuts.

/** The link dropped by itself and the backend keeps trying: not a first connect. */
export function isRetrying(c: ConnectionInfo): boolean {
  return c.status === 'connecting' && c.error_code !== null
}

export async function connectTrack(mode: TrackMode, address: string | null): Promise<void> {
  void audioPlayer.unlock()
  try {
    useStore.getState().setConnection(await api.connect(mode, address))
  } catch (e) {
    // Our own Cancel answers the pending request with an error: nothing to report.
    if (!(e instanceof ApiError && e.code === 'connect_cancelled')) notifyError(e)
  }
}

/** Also ends a connection attempt that is still running. */
export async function cancelOrDisconnect(): Promise<void> {
  const res = await guarded(() => api.disconnect())
  if (res) useStore.getState().setConnection(res)
}
