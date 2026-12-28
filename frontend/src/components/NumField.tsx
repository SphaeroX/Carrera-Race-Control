import { useState, type ReactNode } from 'react'

const input = 'w-full min-w-0 rounded-md border border-line bg-panel-2 px-3 py-2 text-base text-ink num'

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs uppercase tracking-widest text-dim">
      {label}
      {children}
      {hint && <span className="text-[0.8rem] normal-case tracking-normal text-dim">{hint}</span>}
    </label>
  )
}

/**
 * A number input that lets the user type freely (e.g. "1." on the way to "1.8"): valid values in
 * range are committed at once, the field snaps into range on blur.
 */
export function NumField({
  label,
  hint,
  value,
  min,
  max,
  step = 1,
  integer = true,
  testId,
  onChange,
}: {
  label: string
  hint?: string
  value: number
  min: number
  max: number
  step?: number
  integer?: boolean
  testId?: string
  onChange: (n: number) => void
}) {
  const [text, setText] = useState<string | null>(null)
  const parse = (v: string) => {
    const n = Number(v.replace(',', '.'))
    return v.trim() === '' || Number.isNaN(n) ? null : integer ? Math.floor(n) : n
  }
  return (
    <Field label={label} hint={hint}>
      <input
        className={input}
        type="number"
        data-testid={testId}
        min={min}
        max={max}
        step={step}
        value={text ?? String(value)}
        onChange={(e) => {
          setText(e.target.value)
          const n = parse(e.target.value)
          if (n !== null && n >= min && n <= max) onChange(n)
        }}
        onBlur={() => {
          if (text === null) return
          const n = parse(text)
          const clamped = Math.min(max, Math.max(min, n ?? value))
          setText(null)
          onChange(clamped)
        }}
      />
    </Field>
  )
}
