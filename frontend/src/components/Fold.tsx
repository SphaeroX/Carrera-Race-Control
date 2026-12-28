import type { ReactNode } from 'react'

/** A folded block for the things most people never need ("More options"). */
export function Fold({
  title,
  note,
  testId,
  children,
}: {
  title: string
  /** Short summary of what is set inside, shown next to the title. */
  note?: string
  testId?: string
  children: ReactNode
}) {
  return (
    <details className="group rounded-md border border-line" data-testid={testId}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-bold uppercase tracking-wide text-dim hover:text-ink [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="transition-transform group-open:rotate-90">
          ▸
        </span>
        {title}
        {note && <span className="min-w-0 truncate font-normal normal-case tracking-normal">{note}</span>}
      </summary>
      <div className="px-3 pb-3 pt-1">{children}</div>
    </details>
  )
}
