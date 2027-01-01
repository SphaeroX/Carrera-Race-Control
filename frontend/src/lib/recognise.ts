import type { Pt } from './geometry'
import { PhotoError, photoPixels, type PreparedPhoto } from './photo'
import type { PhotoTrack } from './photoTrack'

const SIDE = 1000 // enough to see both edges of the track, and quick
const LIMIT_MS = 120_000

/**
 * Find the track in a photo, on this device: `tap` is the start section, in fractions of the
 * image. Runs beside the page, which stays usable. Null when there is no closed track.
 * `signal` stops it.
 */
export async function recognise(photo: PreparedPhoto, tap: Pt, signal: AbortSignal): Promise<PhotoTrack | null> {
  const { data, width, height } = await photoPixels(photo, SIDE)
  signal.throwIfAborted()
  const worker = new Worker(new URL('./photoTrack.worker.ts', import.meta.url), { type: 'module' })
  let timer = 0
  try {
    return await new Promise<PhotoTrack | null>((resolve, reject) => {
      timer = window.setTimeout(() => reject(new PhotoError('photo_timeout')), LIMIT_MS)
      signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true })
      worker.onmessage = (e: MessageEvent<PhotoTrack | null>) => resolve(e.data)
      worker.onerror = (e) => {
        console.error('photo worker failed', e.message)
        reject(new PhotoError('photo_failed'))
      }
      worker.postMessage({ pixels: { data, width, height }, tap }, [data.buffer])
    })
  } finally {
    window.clearTimeout(timer)
    worker.terminate()
  }
}
