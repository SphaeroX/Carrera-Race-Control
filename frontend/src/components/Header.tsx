import { useEffect, useRef, useState } from 'react'
import type { TKey } from '../i18n'
import { useT } from '../i18n/useT'
import { saveSettings } from '../lib/settingsSave'
import { guarded } from '../lib/errors'
import { openTvWindow } from '../lib/desktop'
import { useStore } from '../lib/store'
import type { Route } from '../lib/route'
import type { Language } from '../lib/types'
import { AudioHint } from './AudioHint'
import { ConnectionChip } from './ConnectionBar'

type NavItem = { href: string; key: TKey; name: Route['name'][] }

// What a race evening needs; the rest is set up once and lives under "More".
const NAV: NavItem[] = [
  { href: '#/', key: 'rc.nav.race', name: ['dashboard'] },
  { href: '#/drivers', key: 'nav.drivers', name: ['drivers'] },
  { href: '#/history', key: 'rc.nav.results', name: ['history', 'history-detail'] },
  { href: '#/event', key: 'ev.nav', name: ['event'] },
]
const MORE: NavItem[] = [
  { href: '#/garage', key: 'nav.garage', name: ['garage'] },
  { href: '#/track', key: 'track.nav', name: ['track'] },
  { href: '#/camera', key: 'camera.nav', name: ['camera'] },
  { href: '#/settings', key: 'nav.settings', name: ['settings'] },
]

export function LanguageSwitcher() {
  const t = useT()
  const language = useStore((s) => s.language)
  const settings = useStore((s) => s.settings)
  const change = async (lang: Language) => {
    if (!settings) {
      useStore.setState({ language: lang })
      return
    }
    // The header switch is "the app's language": the commentary follows it (its defaults
    // differ, English UI and Italian commentary). Settings can still pick them separately.
    await guarded(() =>
      saveSettings((s) => ({ ...s, ui_language: lang, commentary: { ...s.commentary, language: lang } })),
    )
  }
  return (
    <select
      aria-label={t('settings.ui_language')}
      className="min-h-9 rounded-md border border-line bg-panel-2 px-2 text-sm font-bold"
      value={language}
      onChange={(e) => void change(e.target.value as Language)}
    >
      <option value="en">EN</option>
      <option value="it">IT</option>
      <option value="de">DE</option>
    </select>
  )
}

export function Header({ route }: { route: Route }) {
  const t = useT()
  const ws = useStore((s) => s.ws)
  // The menus belong to the page they were opened on: navigating closes them.
  const [menuRoute, setMenuRoute] = useState<string | null>(null)
  const [moreRoute, setMoreRoute] = useState<string | null>(null)
  const menu = menuRoute === route.name
  const more = moreRoute === route.name
  const toggleRef = useRef<HTMLButtonElement>(null)
  const moreRef = useRef<HTMLDivElement>(null)
  const moreButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!more) return
    const outside = (e: PointerEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) setMoreRoute(null)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [more])

  const link = (n: NavItem) => (
    <a
      key={n.href}
      href={n.href}
      aria-current={n.name.includes(route.name) ? 'page' : undefined}
      className={`flex items-center whitespace-nowrap rounded-md px-3 py-1.5 font-bold touch:min-h-11 ${
        n.name.includes(route.name) ? 'bg-signal/15 text-ink shadow-[inset_0_-3px_0_#ff3b30]' : 'text-dim hover:text-ink'
      }`}
    >
      {t(n.key)}
    </a>
  )
  const inMore = MORE.some((n) => n.name.includes(route.name))
  return (
    <header
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        if (more) {
          setMoreRoute(null)
          moreButton.current?.focus()
        } else if (menu) {
          setMenuRoute(null)
          toggleRef.current?.focus()
        }
      }}
      className="relative z-30 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-panel px-3 py-2 min-[1200px]:gap-x-5 min-[1200px]:px-4"
    >
      <h1 aria-label={t('app.title')} className="whitespace-nowrap text-lg font-black tracking-wide min-[1200px]:text-xl">
        <span className="text-signal">▮</span>
        <span className="max-[1199px]:hidden"> Carrera</span> <span className="max-[359px]:hidden">{t('rc.brand')}</span>
      </h1>
      {/* from 900 px wide the nav is a row; below it collapses behind the menu button */}
      <nav
        id="main-nav"
        data-testid="main-nav"
        data-open={menu}
        className={`${menu ? 'order-last flex w-full flex-col' : 'hidden'} gap-1 min-[900px]:order-none min-[900px]:flex min-[900px]:w-auto min-[900px]:flex-row`}
      >
        {NAV.map(link)}
        <div ref={moreRef} className="relative flex flex-col gap-1">
          <button
            ref={moreButton}
            type="button"
            data-testid="nav-more"
            aria-expanded={more}
            aria-controls="more-nav"
            className={`rounded-md px-3 py-1.5 font-bold max-[899px]:hidden touch:min-h-11 ${inMore ? 'bg-signal/15 text-ink shadow-[inset_0_-3px_0_#ff3b30]' : 'text-dim hover:text-ink'}`}
            onClick={() => setMoreRoute(more ? null : route.name)}
          >
            {t('rc.nav.more')} <span aria-hidden>▾</span>
          </button>
          <div
            id="more-nav"
            data-open={more}
            className={`flex flex-col gap-1 min-[900px]:absolute min-[900px]:left-0 min-[900px]:top-full min-[900px]:mt-1 min-[900px]:min-w-44 min-[900px]:rounded-lg min-[900px]:border min-[900px]:border-line min-[900px]:bg-panel-2 min-[900px]:p-2 min-[900px]:shadow-2xl min-[900px]:shadow-black/60 ${more ? '' : 'min-[900px]:hidden'}`}
          >
            {MORE.map(link)}
          </div>
        </div>
      </nav>
      <div className="ml-auto flex items-center gap-2">
        {ws !== 'open' && (
          <span
            data-testid="backend-offline"
            className="rounded-full bg-signal px-3 py-1 text-xs font-bold text-white"
          >
            {ws === 'connecting' ? t('app.connecting') : t('app.offline')}
          </span>
        )}
        <AudioHint />
        <ConnectionChip />
        <button
          type="button"
          data-testid="open-tv"
          title={t('dashboard.open_tv_title')}
          aria-label={t('dashboard.open_tv')}
          className="min-h-9 rounded-md border border-line bg-panel-2 px-3 text-sm font-bold hover:border-amber max-[599px]:hidden"
          onClick={openTvWindow}
        >
          {t('rc.nav.tv_window')}
        </button>
        <LanguageSwitcher />
        <button
          type="button"
          ref={toggleRef}
          data-testid="nav-toggle"
          aria-expanded={menu}
          aria-controls="main-nav"
          aria-label={menu ? t('layout.menu_close') : t('layout.menu')}
          className="min-h-11 min-w-11 rounded-md border border-line bg-panel-2 text-lg font-bold min-[900px]:hidden"
          onClick={() => setMenuRoute(menu ? null : route.name)}
        >
          <span aria-hidden>{menu ? '✕' : '☰'}</span>
        </button>
      </div>
    </header>
  )
}
