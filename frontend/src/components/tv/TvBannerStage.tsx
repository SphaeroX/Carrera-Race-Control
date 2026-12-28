import { useEffect, useRef } from 'react'
import { useT } from '../../i18n/useT'
import type { Banner, BannerKind } from '../../lib/bannerQueue'
import type { BannerView } from './useBanners'

const GLYPH: Partial<Record<BannerKind, string>> = {
  fastest_lap: '★',
  track_record: '★',
  overtake: '▲',
  pit_in: 'P',
  pit_out: 'P',
  low_fuel: '!',
  pit_missed: 'P',
  control: '▶',
  false_start: '!',
  incident_cleared: '✓',
}

function LowerThird({ banner, exiting }: BannerView) {
  return (
    <div
      className="tv-banner"
      data-testid="tv-banner"
      data-kind={banner.kind}
      data-exiting={exiting}
      role="status"
      style={banner.color ? { ['--car' as string]: banner.color } : undefined}
    >
      {banner.photo && <img className="tv-banner-photo" data-testid="tv-banner-photo" src={banner.photo} alt="" />}
      <span className="tv-banner-tag" aria-hidden>{GLYPH[banner.kind]}</span>
      <span className="tv-banner-body">
        <span className="tv-banner-title">{banner.title}</span>
        {banner.subtitle && <span className="tv-banner-sub">{banner.subtitle}</span>}
      </span>
    </div>
  )
}

/** Every car that took part: name, laps, best lap, gap and penalty; the winner in a larger row. */
function Results({ banner }: { banner: Banner }) {
  const t = useT()
  const rows = banner.rows ?? []
  if (rows.length === 0) return null
  return (
    <div className="tv-podium" data-testid="tv-results" data-winner={banner.winner === true}>
      <div className="tv-podium-row tv-podium-head">
        <span />
        <span />
        <span />
        <span>{t('leaderboard.laps')}</span>
        <span>{t('tv.results.best')}</span>
        <span>{t('leaderboard.gap')}</span>
      </div>
      {rows.map((r, i) => (
        <div key={r.pos} className="tv-podium-row" data-testid="tv-result-row" style={{ ['--car' as string]: r.color, ['--i' as string]: i }}>
          <span className="tv-pos">{r.pos}</span>
          <span className="tv-bar" aria-hidden />
          <span className="tv-podium-name">
            {r.photo && <img className="tv-podium-photo" src={r.photo} alt="" />}
            <span className="tv-podium-text">{r.name}</span>
            {r.note && <em className="tv-tag" data-tag="penalty">{r.note}</em>}
            {r.record && <em className="tv-tag" data-tag="record">{t('tv.tower.record')}</em>}
          </span>
          <span className="tv-podium-num">{r.laps}</span>
          <span className="tv-podium-num">{r.best}</span>
          <span className="tv-podium-num" data-testid="tv-result-gap">{r.gap}</span>
        </div>
      ))}
    </div>
  )
}

function Card({ banner, exiting }: BannerView) {
  return (
    <div className="tv-card" data-testid="tv-card" data-kind={banner.kind} data-exiting={exiting} role="status">
      <div className="tv-card-title">{banner.title}</div>
      {banner.subtitle && <div className="tv-card-sub">{banner.subtitle}</div>}
      <Results banner={banner} />
    </div>
  )
}

/** The confetti stops falling after this time: the results stay up and must be readable. */
const CONFETTI_MS = 9000

const PALETTE = ['#ffffff', '#ff3b30', '#ffd54a', '#c77dff', '#30d158']

/** Lightweight canvas confetti for the chequered flag. Cancelled on unmount. */
export function Confetti() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const w = (canvas.width = Math.floor(canvas.clientWidth * dpr) || 1)
    const h = (canvas.height = Math.floor(canvas.clientHeight * dpr) || 1)
    const parts = Array.from({ length: 140 }, (_, i) => ({
      x: Math.random() * w,
      y: -Math.random() * h * 0.6,
      vx: (Math.random() - 0.5) * 2 * dpr,
      vy: (2 + Math.random() * 4) * dpr,
      size: (6 + Math.random() * 8) * dpr,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.25,
      color: PALETTE[i % PALETTE.length],
    }))
    const start = performance.now()
    let raf = 0
    const frame = () => {
      ctx.clearRect(0, 0, w, h)
      let falling = false
      for (const p of parts) {
        p.x += p.vx
        p.y += p.vy
        p.rot += p.vr
        if (p.y > h + p.size) {
          if (performance.now() - start > CONFETTI_MS) continue
          p.y = -p.size
          p.x = Math.random() * w
        }
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = p.color
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2)
        ctx.restore()
        falling = true
      }
      if (falling) raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [])
  return <canvas ref={ref} className="tv-confetti" data-testid="tv-confetti" aria-hidden />
}

/** Renders the banner currently on air: lower-third strips and centred cards. Never more than one. */
export function TvBannerStage({ view, reduced }: { view: BannerView | null; reduced: boolean }) {
  if (!view) return null
  const { banner } = view
  return (
    <>
      {banner.layout === 'lower' ? (
        <div className="tv-lower">
          <LowerThird key={banner.id} {...view} />
        </div>
      ) : (
        <div className="tv-center">
          <Card key={banner.id} {...view} />
        </div>
      )}
      {banner.winner && !reduced && !view.exiting && (
        <>
          <div className="tv-wipe" data-testid="tv-wipe" key={`wipe-${banner.id}`} />
          <Confetti />
        </>
      )}
    </>
  )
}
