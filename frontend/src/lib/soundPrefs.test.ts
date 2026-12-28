import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { audioPlayer } from './audio'
import { getSfxPrefs, setSfxEnabled, setSfxVolume } from './sfx'
import { PREFS_EVENT } from './shortcutActions'

/** Another window of the browser stored `value`: the browser tells this one with a storage event. */
function storedElsewhere(key: string, value: string) {
  localStorage.setItem(key, value)
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: value }))
}

describe('sound settings changed in another window', () => {
  const heard = vi.fn()
  beforeEach(() => {
    heard.mockReset()
    window.addEventListener(PREFS_EVENT, heard)
  })
  afterEach(() => {
    window.removeEventListener(PREFS_EVENT, heard)
    localStorage.clear()
    setSfxEnabled(true)
    setSfxVolume(0.5)
    audioPlayer.setVolume(0.8)
    vi.restoreAllMocks()
  })

  it('sets the voice volume here too and tells the sliders', () => {
    const set = vi.spyOn(audioPlayer, 'setVolume')
    storedElsewhere('carrera.volume', '0')
    expect(set).toHaveBeenCalledWith(0)
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('takes over the effects switch and volume', () => {
    storedElsewhere('carrera.sfx', JSON.stringify({ enabled: false, volume: 0.1 }))
    expect(getSfxPrefs()).toEqual({ enabled: false, volume: 0.1 })
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('ignores other keys', () => {
    const set = vi.spyOn(audioPlayer, 'setVolume')
    storedElsewhere('carrera.other', '1')
    expect(set).not.toHaveBeenCalled()
    expect(heard).not.toHaveBeenCalled()
  })
})
