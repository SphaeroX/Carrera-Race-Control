import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Drivers } from './Drivers'
import { useStore } from '../lib/store'
import { settingsResponse } from '../test/fixtures'
import type { Driver } from '../lib/types'

const driver = (over: Partial<Driver> = {}): Driver => ({
  id: 'd1',
  name: 'Anna Rossi',
  nickname: null,
  bio: '',
  has_photo: false,
  controller: null,
  created_at: '',
  ...over,
})

describe('Drivers handicap profile', () => {
  let puts: Driver[]
  let posts: string[]
  beforeEach(() => {
    puts = []
    posts = []
    useStore.setState({ settings: settingsResponse(), language: 'en', drivers: [driver()] })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'PUT' && url === '/api/drivers/d1') {
          const body = JSON.parse(String(init.body)) as Driver
          puts.push(body)
          return new Response(JSON.stringify(body))
        }
        if (init?.method === 'POST' && url === '/api/drivers') {
          const { name } = JSON.parse(String(init.body)) as Driver
          posts.push(name)
          return new Response(JSON.stringify(driver({ id: name === 'Anna Rossi' ? 'd1' : name, name })))
        }
        if (url === '/api/drivers') return new Response(JSON.stringify({ drivers: [driver()] }))
        if (url === '/api/event') return new Response('{}', { status: 500 })
        return new Response('{}', { status: 500 })
      }),
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

  it('overrides single fields and the rest inherits (null) in the PUT', async () => {
    render(<Drivers />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit Anna Rossi' }))
    expect(screen.getByTestId('driver-ctl-speed-value')).toHaveTextContent("Inherit (car's value)")
    fireEvent.click(screen.getByTestId('driver-ctl-speed-toggle'))
    fireEvent.change(screen.getByTestId('driver-ctl-speed-slider'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await flush()
    expect(puts).toHaveLength(1)
    expect(puts[0].controller).toEqual({ speed: 5, brake: null, fuel: null })
  })

  it('no override at all is saved as null', async () => {
    useStore.setState({ drivers: [driver({ controller: { speed: 3, brake: null, fuel: null } })] })
    render(<Drivers />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit Anna Rossi' }))
    fireEvent.click(screen.getByTestId('driver-ctl-clear'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await flush()
    expect(puts[0].controller).toBeNull()
  })

  it('a new driver gets the handicap profile right after being created', async () => {
    useStore.setState({ drivers: [] })
    render(<Drivers />)
    fireEvent.click(screen.getByTestId('add-driver'))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Anna Rossi' } })
    fireEvent.click(screen.getByTestId('driver-ctl-preset-kid'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await flush()
    expect(puts).toHaveLength(1)
    expect(puts[0].controller).toEqual({ speed: 6, brake: 12, fuel: 15 })
  })

  it('adds several players by name and Enter, and refuses a double', async () => {
    useStore.setState({ drivers: [driver()] })
    render(<Drivers />)
    const field = within(screen.getByTestId('quick-add')).getByRole('textbox')
    await userEvent.type(field, 'Tom{Enter}Mia{Enter}')
    await flush()
    expect(posts).toEqual(['Tom', 'Mia'])
    expect(useStore.getState().drivers.map((d) => d.name)).toEqual(['Anna Rossi', 'Tom', 'Mia'])
    expect(field).toHaveFocus()
    await userEvent.type(field, 'anna rossi{Enter}')
    expect(screen.getByText('anna rossi is already in the list.')).toBeInTheDocument()
    expect(posts).toHaveLength(2)
  })
})
