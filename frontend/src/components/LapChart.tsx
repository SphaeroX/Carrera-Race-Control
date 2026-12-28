import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useFormat, useT } from '../i18n/useT'
import { deriveDriverCodes } from '../lib/driverCodes'
import type { Series } from '../lib/series'

/** Short code at the last point of a line, instead of a legend. */
function EndLabel({ x, y, index, last, code, color }: { x?: number | string; y?: number | string; index?: number; last: number; code: string; color: string }) {
  if (index !== last || x === undefined || y === undefined) return null
  return (
    <text x={Number(x) + 8} y={Number(y)} dy={4} fill={color} fontSize={12} fontWeight={800} stroke="#14181d" strokeWidth={3} paintOrder="stroke">
      {code}
    </text>
  )
}

/** Recharts line chart. Lazy-loaded through LazyLapChart so recharts stays out of the main chunk. */
export default function LapChart({
  series,
  height = 280,
  endLabels = false,
}: {
  series: Series[]
  height?: number | string
  /** Name the lines at their end (short panels have no room for a legend). */
  endLabels?: boolean
}) {
  const t = useT()
  const f = useFormat()
  const maxLap = Math.max(0, ...series.flatMap((s) => s.points.map((p) => p.lap)))
  const codes = deriveDriverCodes(series.map((s) => ({ address: s.address, name: s.name, nickname: null })))
  const rows = Array.from({ length: maxLap }, (_, i) => {
    const row: Record<string, number> = { lap: i + 1 }
    for (const s of series) {
      const p = s.points.find((q) => q.lap === i + 1)
      if (p) row[`c${s.address}`] = p.ms
    }
    return row
  })
  if (maxLap === 0) {
    return <p className="p-6 text-dim">{t('chart.empty')}</p>
  }
  return (
    <div style={{ width: '100%', height }} data-testid="lap-chart">
      <ResponsiveContainer>
        <LineChart data={rows} margin={{ top: 8, right: endLabels ? 44 : 16, bottom: 4, left: 8 }}>
          <CartesianGrid stroke="#2a323b" strokeDasharray="3 3" />
          <XAxis dataKey="lap" stroke="#8a96a3" label={{ value: t('chart.lap'), position: 'insideBottomRight', offset: -2, fill: '#8a96a3' }} />
          <YAxis
            stroke="#8a96a3"
            domain={['auto', 'auto']}
            tickCount={4}
            tickFormatter={(v: number) => f.lap(v)}
            width={64}
          />
          <Tooltip
            contentStyle={{ background: '#14181d', border: '1px solid #2a323b' }}
            formatter={(v) => f.lap(Number(v))}
            labelFormatter={(l) => `${t('chart.lap')} ${l}`}
          />
          {!endLabels && <Legend />}
          {series.map((s) => (
            <Line
              key={s.address}
              type="monotone"
              dataKey={`c${s.address}`}
              name={s.name}
              stroke={s.color}
              strokeWidth={2.5}
              dot={{ r: 3 }}
              connectNulls
              isAnimationActive={false}
              label={
                endLabels
                  ? (p: { x?: number | string; y?: number | string; index?: number }) => (
                      <EndLabel key={p.index} x={p.x} y={p.y} index={p.index} last={(s.points.at(-1)?.lap ?? 0) - 1} code={codes.get(s.address) ?? ''} color={s.color} />
                    )
                  : undefined
              }
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
