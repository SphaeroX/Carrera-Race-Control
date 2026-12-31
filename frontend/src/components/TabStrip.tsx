/** Small tabs over one panel (`<id>panel`); the tabs themselves are `<id>-<tab>`. */
export function TabStrip<T extends string>({
  id,
  label,
  tabs,
  active,
  onSelect,
}: {
  id: string
  label: string
  tabs: { key: T; title: string }[]
  active: T
  onSelect: (key: T) => void
}) {
  return (
    <div role="tablist" aria-label={label} className="mb-1 flex shrink-0 flex-wrap gap-1">
      {tabs.map(({ key, title }) => (
        <button
          key={key}
          type="button"
          role="tab"
          id={`${id}-${key}`}
          aria-selected={active === key}
          aria-controls={`${id}panel`}
          data-testid={`${id}-${key}`}
          className={`rounded-md border px-2 py-0.5 font-bold ${
            active === key ? 'border-amber text-ink' : 'border-transparent text-dim hover:border-line'
          }`}
          onClick={() => onSelect(key)}
        >
          {title}
        </button>
      ))}
    </div>
  )
}
