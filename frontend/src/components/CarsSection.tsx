import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useT } from '../i18n/useT'
import { useLogos } from '../lib/logos'
import { CarLogo } from './CarLogo'
import { ControllerFields, ControllerSummary } from './ControllerFields'
import { sameController } from '../lib/controller'
import { apiErrorMessage, notifyError } from '../lib/errors'
import {
  applyCarPatches,
  saveSettings,
  saveSettingsKeepalive,
  validateCarPatch,
} from '../lib/settingsSave'
import type { CarConfig } from '../lib/types'

const input = 'w-full min-w-0 rounded-md border border-line bg-panel-2 px-3 py-2 text-base normal-case tracking-normal text-ink'
const AUTOSAVE_MS = 600

type Status = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'error'; message: string }
type CarEdits = Record<number, Partial<CarConfig>>

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs uppercase tracking-widest text-dim">
      {label}
      {children}
    </label>
  )
}

/** Only the fields that pass client-side validation; invalid ones are never sent. */
export function sendableEdits(edits: CarEdits): CarEdits {
  const out: CarEdits = {}
  for (const [addr, patch] of Object.entries(edits)) {
    const bad = validateCarPatch(patch)
    const ok: Partial<CarConfig> = {}
    if (patch.name !== undefined && !bad.name) ok.name = patch.name.trim()
    if (patch.color !== undefined && !bad.color) ok.color = patch.color
    if (patch.nickname !== undefined) ok.nickname = patch.nickname
    if (patch.logo_id !== undefined) ok.logo_id = patch.logo_id
    if (patch.controller !== undefined) ok.controller = patch.controller
    if (Object.keys(ok).length > 0) out[Number(addr)] = ok
  }
  return out
}

/** Edits minus the fields whose current value equals what was just saved. */
function dropSaved(edits: CarEdits, sent: CarEdits): CarEdits {
  const next: CarEdits = {}
  for (const [addr, patch] of Object.entries(edits)) {
    const was = sent[Number(addr)] ?? {}
    const rest: Partial<CarConfig> = { ...patch }
    // Compare RAW values: an edit with a trailing space stays in the overlay so the input keeps it.
    if (was.name !== undefined && patch.name === was.name) delete rest.name
    if (was.color !== undefined && patch.color === was.color) delete rest.color
    if (was.nickname !== undefined && patch.nickname === was.nickname) delete rest.nickname
    if (was.logo_id !== undefined && patch.logo_id === was.logo_id) delete rest.logo_id
    if (was.controller !== undefined && patch.controller && sameController(patch.controller, was.controller)) delete rest.controller
    if (Object.keys(rest).length > 0) next[Number(addr)] = rest
  }
  return next
}

/**
 * Car name / nickname / colour / logo / controller editor with debounced autosave, for the
 * given cars (the Garage opens it for one). Edits live in a local
 * overlay on top of the store's cars; a save PUTs the freshest store settings merged with
 * only these edits, so other settings (e.g. the UI language) are never clobbered.
 */
export function CarsSection({ cars }: { cars: CarConfig[] }) {
  const t = useT()
  // The library is loaded by LogosSection (Garage) and by CarLogo for unknown ids.
  const logos = useLogos((s) => s.logos)
  const [edits, setEdits] = useState<CarEdits>({})
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [openCtl, setOpenCtl] = useState<number | null>(cars.length === 1 ? cars[0].address : null)
  const editsRef = useRef<CarEdits>({})
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const mounted = useRef(true)

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const sent = sendableEdits(editsRef.current)
    if (Object.keys(sent).length === 0) return
    setStatus({ kind: 'saving' })
    try {
      await saveSettings((cur) => applyCarPatches(cur, sent))
      // Newer keystrokes made while the PUT was in flight stay pending.
      editsRef.current = dropSaved(editsRef.current, sent)
      setEdits(editsRef.current)
      setStatus({ kind: 'saved' })
    } catch (e) {
      if (mounted.current) setStatus({ kind: 'error', message: apiErrorMessage(e, t) })
      else notifyError(e) // closed meanwhile: there is no status line any more
    }
  }, [t])

  const flushRef = useRef(flush)
  useEffect(() => {
    flushRef.current = flush
  }, [flush])

  useEffect(() => {
    mounted.current = true
    const onUnload = () => {
      const sent = sendableEdits(editsRef.current)
      if (Object.keys(sent).length > 0) saveSettingsKeepalive((s) => applyCarPatches(s, sent))
    }
    window.addEventListener('beforeunload', onUnload)
    return () => {
      mounted.current = false
      window.removeEventListener('beforeunload', onUnload)
      void flushRef.current() // flush pending edits when leaving the page
    }
  }, [])

  const edit = (address: number, patch: Partial<CarConfig>) => {
    editsRef.current = { ...editsRef.current, [address]: { ...editsRef.current[address], ...patch } }
    setEdits(editsRef.current)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void flush(), AUTOSAVE_MS)
  }

  const anyInvalid = Object.values(edits).some((p) => Object.keys(validateCarPatch(p)).length > 0)
  let statusText = ''
  if (anyInvalid) statusText = t('settings.autosave_invalid')
  else if (status.kind === 'saving') statusText = t('settings.autosave_saving')
  else if (status.kind === 'saved') statusText = t('settings.autosave_saved')
  else if (status.kind === 'error') statusText = t('settings.autosave_error', { error: status.message })

  return (
    <section aria-label={t('settings.cars')}>
      <div className="flex flex-col gap-4">
        {cars.map((c) => {
          const e = edits[c.address] ?? {}
          const name = e.name ?? c.name
          const color = e.color ?? c.color
          const nickname = e.nickname !== undefined ? e.nickname : c.nickname
          const logoId = e.logo_id !== undefined ? e.logo_id : c.logo_id
          const controller = e.controller ?? c.controller
          const bad = validateCarPatch({ name, color })
          return (
            <div key={c.address} className="flex flex-col gap-3">
            <div className="grid items-start gap-3 sm:grid-cols-2" data-testid="car-row">
              <Field label={t('settings.car_name')}>
                <input
                  className={`${input} ${bad.name ? 'border-signal' : ''}`}
                  value={name}
                  aria-invalid={bad.name === true}
                  data-testid="car-name"
                  onChange={(ev) => edit(c.address, { name: ev.target.value })}
                />
                {bad.name && (
                  <span className="text-xs normal-case tracking-normal text-signal">{t('settings.invalid_name')}</span>
                )}
              </Field>
              <Field label={t('settings.car_nickname')}>
                <input
                  className={input}
                  value={nickname ?? ''}
                  data-testid="car-nickname"
                  onChange={(ev) => edit(c.address, { nickname: ev.target.value || null })}
                />
              </Field>
              <Field label={t('logos.car_logo')}>
                <span className="flex items-center gap-2">
                  <select
                    className={`${input} flex-1`}
                    value={logoId ?? ''}
                    data-testid="car-logo-select"
                    onChange={(ev) => edit(c.address, { logo_id: ev.target.value || null })}
                  >
                    <option value="">{t('logos.none')}</option>
                    {logoId && !logos.some((l) => l.id === logoId) && <option value={logoId}>{logoId}</option>}
                    {logos.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                  <CarLogo logoId={logoId} size={32} />
                </span>
              </Field>
              <Field label={t('settings.car_color')}>
                <input
                  type="color"
                  className="h-10 w-full rounded-md border border-line bg-panel-2"
                  value={color}
                  aria-invalid={bad.color === true}
                  data-testid="car-color"
                  onChange={(ev) => edit(c.address, { color: ev.target.value })}
                />
              </Field>
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <button
                  type="button"
                  aria-expanded={openCtl === c.address}
                  data-testid="car-ctl-toggle"
                  className="min-h-11 rounded-md border border-line bg-panel-2 px-3 font-bold hover:border-go"
                  onClick={() => setOpenCtl(openCtl === c.address ? null : c.address)}
                >
                  {t('ctl.title')}
                </button>
                <ControllerSummary value={controller} />
              </div>
              {openCtl === c.address && (
                <div className="rounded-md border border-line bg-panel-2/40 p-3">
                  <ControllerFields
                    value={controller}
                    onChange={(next) => edit(c.address, { controller: next })}
                    mode="car"
                    testId={`car-ctl-${c.address}`}
                    presets
                  />
                </div>
              )}
            </div>
            </div>
          )
        })}
      </div>
      <p className="mt-3 text-sm text-dim">
        {t('settings.autosave_hint')}{' '}
        <span
          role="status"
          data-testid="cars-status"
          className={status.kind === 'error' || anyInvalid ? 'text-signal' : ''}
        >
          {statusText}
        </span>
      </p>
    </section>
  )
}
