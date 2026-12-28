import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useStore } from '../lib/store'
import { fakeSettingsServer, settingsResponse } from '../test/fixtures'
import { SettingsPage } from './SettingsPage'

describe('SettingsPage AI provider', () => {
  beforeEach(() => {
    useStore.setState({
      settings: settingsResponse({ keys: { elevenlabs: false, anthropic: true, openai: false } }),
      language: 'en',
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('shows both key statuses, never a key value', () => {
    render(<SettingsPage />)
    expect(screen.getByTestId('key-Anthropic')).toHaveTextContent('configured')
    expect(screen.getByTestId('key-OpenAI')).toHaveTextContent('missing')
  })

  it('renders the provider select and saves the choice', async () => {
    const srv = fakeSettingsServer(useStore.getState().settings!)
    vi.stubGlobal('fetch', srv.fetchMock)
    render(<SettingsPage />)
    const select = screen.getByTestId('llm-provider') as HTMLSelectElement
    expect(select.value).toBe('anthropic')
    expect([...select.options].map((o) => o.value)).toEqual(['anthropic', 'openai'])
    fireEvent.change(select, { target: { value: 'openai' } })
    await waitFor(() => expect(screen.getByTestId('settings-status')).toHaveTextContent('Saved'), { timeout: 3000 })
    expect(srv.puts).toHaveLength(1)
    expect(srv.puts[0].commentary.llm_provider).toBe('openai')
  })

  it('saves fast successive edits together and keeps what another device changed', async () => {
    const srv = fakeSettingsServer(useStore.getState().settings!)
    vi.stubGlobal('fetch', srv.fetchMock)
    render(<SettingsPage />)
    srv.edit({ free_timing: true })
    fireEvent.change(screen.getByTestId('commentary-language'), { target: { value: 'de' } })
    fireEvent.click(screen.getByTestId('auto-connect'))
    await waitFor(() => expect(srv.puts).toHaveLength(1), { timeout: 3000 })
    expect(srv.puts[0]).toMatchObject({ free_timing: true, commentary: { language: 'de' }, track: { auto_connect: true } })
  })

  it('shows what another device saved since the app was opened', async () => {
    const srv = fakeSettingsServer(useStore.getState().settings!)
    vi.stubGlobal('fetch', srv.fetchMock)
    srv.edit({ ui_language: 'it' })
    render(<SettingsPage />)
    await waitFor(() => expect((screen.getByTestId('ui-language') as HTMLSelectElement).value).toBe('it'))
    expect(srv.puts).toHaveLength(0)
  })

  it('saves what is pending when the page is left', async () => {
    const srv = fakeSettingsServer(useStore.getState().settings!)
    vi.stubGlobal('fetch', srv.fetchMock)
    const view = render(<SettingsPage />)
    fireEvent.change(screen.getByTestId('ui-language'), { target: { value: 'it' } })
    view.unmount()
    await waitFor(() => expect(srv.puts).toHaveLength(1))
    expect(srv.puts[0].ui_language).toBe('it')
  })

  it('shows a failed save and tries again', async () => {
    const srv = fakeSettingsServer(useStore.getState().settings!)
    let fail = true
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (fail && init?.method === 'PUT') return new Response('{}', { status: 500 })
      return srv.fetchMock(url, init)
    }))
    render(<SettingsPage />)
    fireEvent.change(screen.getByTestId('ui-language'), { target: { value: 'de' } })
    await waitFor(() => expect(screen.getByTestId('settings-status')).toHaveTextContent('Not saved'), { timeout: 3000 })
    expect((screen.getByTestId('ui-language') as HTMLSelectElement).value).toBe('de')
    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(srv.current().ui_language).toBe('de'))
  })
})
