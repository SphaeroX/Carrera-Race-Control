import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useFormat, useT } from '../i18n/useT'
import { deriveDriverCodes } from '../lib/driverCodes'
import { formatDelta } from '../lib/format'
import { axisDigits, traceRows, type Reference, type Trace } from '../lib/raceTrace'
import { ChartEndLabel } from './ChartEndLabel'

/** Race plot lines (see lib/raceTrace). Lazy-loaded through RacePlot (recharts chunk). */
export default function RacePlotChart({
  traces,
  reference,
  lapMs,
  endLabels = false,
}: {
  traces: Trace[]
  reference: Reference
  lapMs: number
  endLabels?: boolean
}) {
  const t = useT()
  const { lang } = useFormat()
  const codes = deriveDriverCodes(traces.map((s) => ({ address: s.address, name: s.name, nickname: null })))
  const rows = traceRows(traces, reference, lapMs)
  const digits = axisDigits(rows)
  return (
    <div className="h-full w-full" data-testid="race-plot-chart">
      <ResponsiveContainer>
        <LineChart data={rows} margin={{ top: 8, right: endLabels ? 44 : 16, bottom: 4, left: 8 }}>
          <CartesianGrid stroke="#2a323b" strokeDasharray="3 3" />
          <XAxis dataKey="lap" stroke="#8a96a3" label={{ value: t('chart.lap'), position: 'insideBottomRight', offset: -2, fill: '#8a96a3' }} />
          <YAxis stroke="#8a96a3" domain={['auto', 'auto']} tickCount={5} tickFormatter={(v: number) => formatDelta(v, lang, digits)} width={64} />
          <ReferenceLine y={0} stroke="#8a96a3" />
          <Tooltip
            contentStyle={{ background: '#14181d', border: '1px solid #2a323b' }}
            formatter={(v) => `${formatDelta(Number(v), lang)} s`}
            labelFormatter={(l) => `${t('chart.lap')} ${l}`}
            itemSorter={(item) => -Number(item.value)}
          />
          {!endLabels && <Legend />}
          {traces.map((s) => (
            <Line
              key={s.address}
              type="linear"
              dataKey={`c${s.address}`}
              name={s.name}
              stroke={s.color}
              strokeWidth={2.5}
              dot={{ r: 2.5 }}
              isAnimationActive={false}
              label={
                endLabels
                  ? (p: { x?: number | string; y?: number | string; index?: number }) => (
                      <ChartEndLabel key={p.index} x={p.x} y={p.y} index={p.index} last={s.times.length - 1} code={codes.get(s.address) ?? ''} color={s.color} />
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
