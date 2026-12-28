import { useEffect, useState } from 'react'
import { CONFIRM_MS } from '../lib/raceActions'

/** Needs a second tap in place; falls back to its first label after a moment. */
export function ConfirmButton({
  label,
  confirmLabel,
  className,
  armedClass,
  disabled = false,
  testId,
  onConfirm,
}: {
  label: string
  confirmLabel: string
  className: string
  armedClass: string
  disabled?: boolean
  testId?: string
  onConfirm: () => void
}) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const id = setTimeout(() => setArmed(false), CONFIRM_MS)
    return () => clearTimeout(id)
  }, [armed])
  return (
    <button
      type="button"
      disabled={disabled}
      data-testid={testId}
      data-armed={armed}
      className={`${className} ${armed ? armedClass : ''}`}
      onClick={() => {
        setArmed(!armed)
        if (armed) onConfirm()
      }}
      onBlur={() => setArmed(false)}
    >
      <span aria-live="polite">{armed ? confirmLabel : label}</span>
    </button>
  )
}
