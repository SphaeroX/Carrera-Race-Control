import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useStore } from '../../lib/store'
import { CU_WAIT_MS } from '../../lib/useCuWait'
import { raceState } from '../../test/fixtures'
import { TvStartLights } from './TvOverlays'

beforeEach(() => {
  vi.useFakeTimers()
  useStore.setState({ language: 'de', race: raceState() })
})
afterEach(() => vi.useRealTimers())

it('asks for START on the Control Unit when it stays at light 1', () => {
  const { rerender } = render(<TvStartLights race={raceState({ phase: 'starting', start_light: 1 })} />)
  expect(screen.queryByTestId('tv-lights-press')).toBeNull()
  act(() => vi.advanceTimersByTime(CU_WAIT_MS + 100))
  expect(screen.getByTestId('tv-lights-press')).toHaveTextContent('Drück START an der Control Unit')
  rerender(<TvStartLights race={raceState({ phase: 'starting', start_light: 2 })} />)
  expect(screen.queryByTestId('tv-lights-press')).toBeNull()
})
