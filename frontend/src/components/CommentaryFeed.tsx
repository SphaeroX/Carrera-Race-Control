import { useEffect, useState } from 'react'
import { useT } from '../i18n/useT'
import { api } from '../lib/api'
import { audioPlayer, saveVolume, loadVolume } from '../lib/audio'
import { guarded } from '../lib/errors'
import { PREFS_EVENT } from '../lib/shortcutActions'
import { getSfxPrefs, setSfxEnabled, setSfxVolume } from '../lib/sfx'
import { useStore } from '../lib/store'
import type { CommentaryLine } from '../lib/types'
import { Popover } from './Popover'
import { SpeakerIcon } from './SpeakerIcon'

const PRIORITY_BAR: Record<CommentaryLine['priority'], string> = {
  high: 'border-l-signal',
  normal: 'border-l-amber',
  low: 'border-l-line',
}

/** `fill`: stretch to the parent's height and scroll the list inside (16:9 control panel). */
export function CommentaryFeed({ fill = false }: { fill?: boolean }) {
  const t = useT()
  const lines = useStore((s) => s.commentary)
  const muted = useStore((s) => s.muted)
  const [volume, setVolume] = useState(loadVolume)
  const [sfx, setSfx] = useState(getSfxPrefs)

  // Keyboard shortcuts change volume and effects behind this panel's back.
  useEffect(() => {
    const on = () => {
      setVolume(loadVolume())
      setSfx(getSfxPrefs())
    }
    window.addEventListener(PREFS_EVENT, on)
    return () => window.removeEventListener(PREFS_EVENT, on)
  }, [])

  const toggleMute = async () => {
    void audioPlayer.unlock()
    const res = await guarded(() => api.mute(!muted))
    if (res) {
      useStore.getState().setMuted(res.muted)
      audioPlayer.setMuted(res.muted)
    }
  }
  const onVolume = (v: number) => {
    setVolume(v)
    audioPlayer.setVolume(v)
    saveVolume(v)
  }

  const toggleSfx = () => {
    void audioPlayer.unlock()
    setSfxEnabled(!sfx.enabled)
    setSfx(getSfxPrefs())
  }
  const onSfxVolume = (v: number) => {
    setSfxVolume(v)
    setSfx(getSfxPrefs())
  }

  return (
    <section
      className={`rounded-lg border border-line bg-panel ${fill ? 'flex h-full min-h-0 flex-col p-3' : 'p-4'}`}
      aria-label={t('commentary.title')}
    >
      <div className={`flex items-center gap-2 ${fill ? 'mb-2' : 'mb-3'}`}>
        <h2 className="mr-auto font-bold text-dim">{t('commentary.title')}</h2>
        <button
          type="button"
          className={`flex min-h-9 min-w-9 items-center justify-center rounded-md border ${muted ? 'border-signal bg-signal text-white' : 'border-line bg-panel-2 hover:border-amber'}`}
          onClick={() => void toggleMute()}
          aria-pressed={muted}
          aria-label={t(muted ? 'rc.sound.off' : 'rc.sound.on')}
          title={t(muted ? 'rc.sound.off' : 'rc.sound.on')}
          data-testid="mute"
        >
          <SpeakerIcon off={muted} />
        </button>
        <Popover
          label={t('rc.sound.menu')}
          button={t('rc.sound.menu')}
          testId="sound-menu"
          buttonClass="min-h-9 rounded-md border border-line bg-panel-2 px-3 text-sm font-bold hover:border-amber"
        >
          <label className="flex items-center justify-between gap-3">
            {t('rc.sound.voice')}
            <input
              type="range"
              aria-label={t('commentary.volume')}
              min={0}
              max={1}
              step={0.05}
              value={volume}
              onChange={(e) => onVolume(Number(e.target.value))}
            />
          </label>
          <label className="flex items-center justify-between gap-3">
            {t('rc.sound.effects')}
            <input
              type="range"
              aria-label={t('sfx.volume')}
              min={0}
              max={1}
              step={0.05}
              value={sfx.volume}
              disabled={!sfx.enabled}
              onChange={(e) => onSfxVolume(Number(e.target.value))}
            />
          </label>
          <button
            type="button"
            className={`min-h-9 rounded-md px-3 text-sm font-bold ${sfx.enabled ? 'bg-go text-black' : 'border border-line bg-panel'}`}
            onClick={toggleSfx}
            aria-pressed={sfx.enabled}
            data-testid="sfx-toggle"
          >
            {t('sfx.toggle')}
          </button>
        </Popover>
      </div>
      {lines.length === 0 ? (
        <p className="text-dim">{t('commentary.empty')}</p>
      ) : (
        <ul className={`flex flex-col gap-2 overflow-y-auto ${fill ? 'min-h-0 flex-1' : 'max-h-80'}`}>
          {[...lines].reverse().map((l) => (
            <li
              key={l.id}
              data-testid="commentary-line"
              className={`rounded border-l-4 bg-panel-2 px-3 py-2 text-lg ${PRIORITY_BAR[l.priority]}`}
            >
              {l.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
