/** Short code at the last point of a line, instead of a legend. */
export function ChartEndLabel({ x, y, index, last, code, color }: { x?: number | string; y?: number | string; index?: number; last: number; code: string; color: string }) {
  if (index !== last || x === undefined || y === undefined) return null
  return (
    <text x={Number(x) + 8} y={Number(y)} dy={4} fill={color} fontSize={12} fontWeight={800} stroke="#14181d" strokeWidth={3} paintOrder="stroke">
      {code}
    </text>
  )
}
