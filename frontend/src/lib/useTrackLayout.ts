import { useEffect, useState } from 'react'
import { api } from './api'
import type { TrackLayout } from './types'

export type LayoutState = { kind: 'loading' } | { kind: 'ready'; layout: TrackLayout } | { kind: 'missing' } | { kind: 'error' }

/** The saved drawing of the track in use, if there is one. */
export function useTrackLayout(name: string): LayoutState {
  const [result, setResult] = useState<{ name: string; state: LayoutState } | null>(null)
  useEffect(() => {
    let live = true
    const done = (state: LayoutState) => live && setResult({ name, state })
    api
      .findLayout(name)
      .then((layout) => done(layout ? { kind: 'ready', layout } : { kind: 'missing' }))
      .catch(() => done({ kind: 'error' }))
    return () => {
      live = false
    }
  }, [name])
  // A result for another layout name counts as still loading.
  return result && result.name === name ? result.state : { kind: 'loading' }
}
