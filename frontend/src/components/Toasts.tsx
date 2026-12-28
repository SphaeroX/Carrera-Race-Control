import { useT } from '../i18n/useT'
import { useStore } from '../lib/store'

/** `errorsOnly`: the TV view shows its own banners, so notes stay off its caption. */
export function Toasts({ errorsOnly = false }: { errorsOnly?: boolean }) {
  const t = useT()
  const toasts = useStore((s) => s.toasts)
  const dismiss = useStore((s) => s.dismissToast)
  return (
    // phones: under the header, so the leaderboard and the marshal panel stay free
    <div
      className="fixed left-3 right-3 top-16 z-50 flex flex-col gap-2 min-[600px]:bottom-4 min-[600px]:left-auto min-[600px]:right-4 min-[600px]:top-auto min-[600px]:max-w-md"
      aria-live="polite"
    >
      {toasts
        .filter((x) => !errorsOnly || x.kind === 'error')
        .map((x) => (
          <div
            key={x.id}
            role={x.kind === 'error' ? 'alert' : 'status'}
            className={`flex items-center gap-2 rounded-md border pl-4 shadow-lg ${
              x.kind === 'error' ? 'border-signal bg-[#2a1210]' : 'border-line bg-panel-2'
            }`}
          >
            <span className="flex-1 py-3">{x.message}</span>
            <button
              type="button"
              className="min-h-11 min-w-11 text-xl text-dim hover:text-ink"
              aria-label={t('common.dismiss')}
              onClick={() => dismiss(x.id)}
            >
              ×
            </button>
          </div>
        ))}
    </div>
  )
}
