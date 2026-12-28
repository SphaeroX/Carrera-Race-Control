import { useEffect, useRef, useState, type ReactNode } from 'react'

interface Props {
  label: string
  onClose: () => void
  children: ReactNode
  /** Tailwind max-width class of the panel. */
  width?: string
  testId?: string
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]'

/** Open dialogs, the topmost last: only that one reacts to keys that land outside of it. */
const open: HTMLElement[] = []

/** Accessible dialog: Esc and a click on the backdrop close it; focus stays inside and returns on close. */
export function Modal({ label, onClose, children, width = 'max-w-3xl', testId }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  // Read while rendering: an autoFocus field inside has already taken the focus in the effect.
  const [before] = useState(() => document.activeElement as HTMLElement | null)
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    open.push(el)
    if (!el.contains(document.activeElement)) el.focus()
    // Keys inside the dialog reach this listener too, unless a dialog above it took them.
    const on = (e: KeyboardEvent) => {
      if (open.at(-1) !== el || e.defaultPrevented) return
      if (e.key === 'Escape') {
        e.preventDefault()
        close.current()
        return
      }
      if (e.key !== 'Tab') return
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)]
      const at = document.activeElement
      const first = items[0]
      const last = items.at(-1)
      if (!first || !last) {
        e.preventDefault()
        el.focus()
      } else if (!el.contains(at) || (e.shiftKey ? at === first || at === el : at === last)) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      }
    }
    document.addEventListener('keydown', on)
    return () => {
      document.removeEventListener('keydown', on)
      open.splice(open.indexOf(el), 1)
      if (before?.isConnected) before.focus()
    }
  }, [before])
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4 max-[599px]:p-2"
      data-testid={testId}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={`flex max-h-full w-full ${width} flex-col overflow-y-auto rounded-xl border border-line bg-panel p-4 shadow-2xl outline-none`}
      >
        {children}
      </div>
    </div>
  )
}
