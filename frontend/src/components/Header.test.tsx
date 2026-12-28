import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { useStore } from '../lib/store'
import { raceState, settingsResponse } from '../test/fixtures'
import { ConnectCard, ConnectionBar } from './ConnectionBar'
import { Header } from './Header'
import { Modal } from './Modal'

const connection = (over = {}) => ({ ...useStore.getState().connection, status: 'disconnected' as const, error: null, error_code: null, ...over })

beforeEach(() => {
  vi.restoreAllMocks()
  useStore.setState({ language: 'en', settings: settingsResponse(), race: raceState(), connection: connection() })
})

describe('Header', () => {
  it('keeps the setup pages behind More and closes it with Esc', () => {
    render(<Header route={{ name: 'dashboard' }} />)
    const more = screen.getByTestId('nav-more')
    expect(more).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '#/settings')
    fireEvent.keyDown(more, { key: 'Escape' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(more).toHaveFocus()
  })

  it('opens the connection form from the chip', () => {
    render(<Header route={{ name: 'dashboard' }} />)
    expect(screen.queryByTestId('connection-pill')).toBeNull()
    fireEvent.click(screen.getByTestId('connection-chip'))
    expect(screen.getByTestId('connection-pill')).toHaveAttribute('data-status', 'disconnected')
  })
})

describe('Connection', () => {
  it('can cancel a connection attempt', async () => {
    useStore.setState({ connection: connection({ status: 'connecting' }) })
    const off = vi.spyOn(api, 'disconnect').mockResolvedValue(connection())
    render(<ConnectionBar />)
    fireEvent.click(screen.getByTestId('connect-cancel'))
    await waitFor(() => expect(off).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByTestId('connect-cancel')).toBeNull())
  })

  it('explains the steps and the reason of a failure', () => {
    useStore.setState({ connection: connection({ status: 'error', error: 'x', error_code: 'connect_failed' }) })
    render(<ConnectCard />)
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(screen.getByTestId('connection-error')).not.toBeEmptyDOMElement()
  })
})

describe('Modal', () => {
  it('keeps the focus inside, closes with Esc and gives the focus back', () => {
    const close = vi.fn()
    render(<button>opener</button>)
    const opener = screen.getByText('opener')
    opener.focus()
    const { unmount } = render(
      <Modal label="Box" onClose={close}>
        <button>first</button>
        <button>last</button>
      </Modal>,
    )
    const last = screen.getByText('last')
    last.focus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement)
    expect(last).not.toHaveFocus()
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(close).toHaveBeenCalledTimes(1)
    unmount()
    expect(opener).toHaveFocus()
  })
})
