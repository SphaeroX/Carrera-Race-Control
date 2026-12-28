import { useSyncExternalStore } from 'react'
import { useT } from '../i18n/useT'
import { audioPlayer } from '../lib/audio'
import { SpeakerIcon } from './SpeakerIcon'

/** Speaker button shown while the browser has the AudioContext suspended (autoplay policy). */
export function AudioHint() {
  const t = useT()
  const suspended = useSyncExternalStore(
    (cb) => audioPlayer.subscribe(cb),
    () => audioPlayer.suspended,
  )
  if (!suspended) return null
  return (
    <button
      type="button"
      data-testid="audio-hint"
      aria-label={t('audio.enable')}
      title={t('audio.enable')}
      className="flex min-h-9 min-w-9 items-center justify-center rounded-md border border-amber text-amber"
      onClick={() => void audioPlayer.unlock()}
    >
      <SpeakerIcon off />
    </button>
  )
}
