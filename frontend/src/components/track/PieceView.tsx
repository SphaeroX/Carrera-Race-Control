import { useMemo } from 'react'
import { useT } from '../../i18n/useT'
import { buildTrack, TRACK_WIDTH, type EditorPiece } from '../../lib/trackPieces'

interface Props {
  pieces: EditorPiece[]
  heading: number
  selected: number | null
  onSelect: (i: number | null) => void
}

const MARGIN = 220

/** The numbered sections from above, true to scale. An open lap shows where the gap is. */
export function PieceView({ pieces, heading, selected, onSelect }: Props) {
  const t = useT()
  const track = useMemo(() => buildTrack(pieces, heading), [pieces, heading])
  const xs = track.path.map((p) => p[0])
  const ys = track.path.map((p) => p[1])
  const x0 = Math.min(0, ...xs) - MARGIN
  const y0 = Math.min(0, ...ys) - MARGIN
  const w = Math.max(0, ...xs) + MARGIN - x0
  const h = Math.max(0, ...ys) + MARGIN - y0
  const font = Math.max(90, Math.min(150, w / 32))
  const end = track.path[track.path.length - 1]

  const line = (i: number) => {
    const to = i + 1 < pieces.length ? track.joints[i + 1].from : track.path.length - (track.closed ? 0 : 1)
    const pts = track.path.slice(track.joints[i].from, to + 1)
    if (track.closed && i === pieces.length - 1) pts.push(track.path[0])
    return pts.map((q) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(' ')
  }
  const color = (p: EditorPiece, i: number) =>
    i === selected ? '#ff3b30' : p.adjusted ? '#8a6100' : p.turn ? '#3a434d' : '#2b323a'

  return (
    <svg
      data-testid="piece-view"
      role="group"
      aria-label={t('pieces.view')}
      viewBox={`${x0} ${y0} ${w} ${h}`}
      className="block max-h-[70vh] w-full select-none rounded-lg border border-line bg-panel"
      onClick={() => onSelect(null)}
    >
      {pieces.map((p, i) => (
        <polyline
          key={i}
          data-testid={`piece-${i}`}
          points={line(i)}
          fill="none"
          stroke={color(p, i)}
          strokeWidth={TRACK_WIDTH}
          strokeLinejoin="round"
          className="cursor-pointer"
          onClick={(e) => {
            e.stopPropagation()
            onSelect(i)
          }}
        />
      ))}
      <g pointerEvents="none">
        {track.joints.map(({ at, heading: deg }, i) => (
          <line
            key={i}
            x1={at[0]}
            y1={at[1] - TRACK_WIDTH / 2}
            x2={at[0]}
            y2={at[1] + TRACK_WIDTH / 2}
            transform={`rotate(${deg} ${at[0]} ${at[1]})`}
            stroke={i === 0 ? '#fff' : '#8a96a3'}
            strokeWidth={i === 0 ? 24 : 8}
          />
        ))}
        {!track.closed && pieces.length > 0 && (
          <line data-testid="piece-gap" x1={end[0]} y1={end[1]} x2={0} y2={0} stroke="#ff3b30" strokeWidth={20} strokeDasharray="50 35" />
        )}
        {track.mids.map((m, i) => (
          <text key={i} x={m[0]} y={m[1] + font * 0.35} textAnchor="middle" fill="#e8ecef" fontSize={font} fontWeight={800}>
            {i + 1}
          </text>
        ))}
      </g>
    </svg>
  )
}

/** The photo with the same numbers where the sections were recognised. */
export function PiecePhoto({ url, aspect, pieces, selected, onSelect }: Omit<Props, 'heading'> & { url: string; aspect: number }) {
  const t = useT()
  return (
    <svg
      data-testid="piece-photo"
      role="group"
      aria-label={t('pieces.photo')}
      viewBox={`0 0 ${aspect * 1000} 1000`}
      className="block w-full select-none rounded-lg border border-line"
    >
      <image href={url} width={aspect * 1000} height={1000} preserveAspectRatio="none" />
      {pieces.map(
        (p, i) =>
          p.at && (
            <g key={i} className="cursor-pointer" onClick={() => onSelect(i)}>
              <circle
                cx={p.at[0] * 1000}
                cy={p.at[1] * 1000}
                r={24}
                fill={i === selected ? '#ff3b30' : p.adjusted ? '#ffb000' : '#0b0d10'}
                stroke={p.unsure ? '#ffb000' : '#fff'}
                strokeWidth={4}
              />
              <text
                x={p.at[0] * 1000}
                y={p.at[1] * 1000 + 9}
                textAnchor="middle"
                fontSize={26}
                fontWeight={800}
                fill={p.adjusted && i !== selected ? '#0b0d10' : '#fff'}
              >
                {i + 1}
              </text>
            </g>
          ),
      )}
    </svg>
  )
}
