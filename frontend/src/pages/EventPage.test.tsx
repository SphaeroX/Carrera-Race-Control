import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { useEventUi } from '../lib/eventStore'
import { emptyRace, useStore } from '../lib/store'
import type { EventProgram, EventState } from '../lib/types'
import { EventPage } from './EventPage'

const idle: EventState = {
  program_id: null,
  current_index: 0,
  assignments: {},
  results: [],
  armed_driver_id: null,
  armed_until: null,
}
let programs: EventProgram[]

beforeEach(() => {
  programs = []
  window.location.hash = '#/event'
  useStore.setState({ language: 'en', race: emptyRace })
  useEventUi.setState({ programs: [], event: null })
  vi.spyOn(api, 'programs').mockImplementation(async () => ({ programs }))
  vi.spyOn(api, 'event').mockResolvedValue(idle)
  vi.spyOn(api, 'saveProgram').mockImplementation(async (p) => {
    programs = [...programs, p]
    return p
  })
})
afterEach(() => vi.restoreAllMocks())

it('creates a program with one tap and starts it from the list', async () => {
  const start = vi.spyOn(api, 'startEvent').mockImplementation(async (id) => ({ ...idle, program_id: id }))
  render(<EventPage />)
  fireEvent.click(screen.getByTestId('template-quali_race'))
  const row = await screen.findByTestId('program-row')
  expect(row).toHaveTextContent('Qualifying 3 min → Race 10 laps')
  await waitFor(() => expect(within(row).getByTestId('start-event')).toBeEnabled())
  fireEvent.click(within(row).getByTestId('start-event'))
  await waitFor(() => expect(start).toHaveBeenCalledWith(programs[0].id))
  await waitFor(() => expect(window.location.hash).toBe('#/'))
  expect(within(screen.getByTestId('program-row')).getByTestId('go-to-race')).toBeInTheDocument()
})

it('does not start an event during a race', async () => {
  useStore.setState({ race: { ...emptyRace, phase: 'running' } })
  render(<EventPage />)
  fireEvent.click(screen.getByTestId('template-quick'))
  expect(within(await screen.findByTestId('program-row')).getByTestId('start-event')).toBeDisabled()
})
