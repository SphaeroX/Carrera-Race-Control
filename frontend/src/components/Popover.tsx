import { useEffect, useRef, useState, type ReactNode } from 'react'

/** A button with a small panel under it. Esc, a click outside or picking a link close it. */
export function Popover({
  label,
  button,
  buttonClass,
  testId,
  children,
}: {
  label: string
  button: ReactNode
  buttonClass: string
  testId?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  return (
    <div
      ref={root}
      className="relative"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.stopPropagation()
        setOpen(false)
        toggle.current?.focus()
      }}
    >
      <button
        ref={toggle}
        type="button"
        aria-expanded={open}
        aria-label={label}
        title={label}
        data-testid={testId}
        className={buttonClass}
        onClick={() => setOpen(!open)}
      >
        {button}
      </button>
      {open && (
        <div
          role="group"
          aria-label={label}
          className="absolute right-0 top-full z-30 mt-1 flex min-w-56 flex-col gap-3 rounded-lg border border-line bg-panel-2 p-3 shadow-2xl shadow-black/60"
          onClick={(e) => {
            if ((e.target as Element).closest('a')) setOpen(false)
          }}
        >
          {children}
        </div>
      )}
    </div>
  )
}
