import { de as deBase } from './de'
import { en as enBase } from './en'
import { it as itBase } from './it'
import { pagesTexts } from './parts/pages'
import { raceTexts } from './parts/race'
import { tvTexts } from './parts/tv'
import type { Language } from '../lib/types'

// The base dictionaries plus one file per area (parts/), each holding all its languages.
export const en = { ...enBase, ...raceTexts.en, ...tvTexts.en, ...pagesTexts.en }
const it: Messages = { ...itBase, ...raceTexts.it, ...tvTexts.it, ...pagesTexts.it }
const de: Messages = { ...deBase, ...raceTexts.de, ...tvTexts.de, ...pagesTexts.de }

/** Message dictionary shape: every key of `en` maps to a string. `it` and `de` must match it. */
export type Messages = { [K in keyof typeof en]: string }

type PluralBase<K> = K extends `${infer B}_other` ? B : never
/** Plain keys plus plural bases ("laps" for "laps_one"/"laps_other"). */
export type TKey = Exclude<keyof Messages, `${string}_one` | `${string}_other`> | PluralBase<keyof Messages>

export type Params = Record<string, string | number>

export const dictionaries: Record<Language, Messages> = { en, it, de }

export function detectLanguage(nav: string | undefined = globalThis.navigator?.language): Language {
  const prefix = nav?.slice(0, 2).toLowerCase()
  return prefix === 'it' || prefix === 'de' ? prefix : 'en'
}

/**
 * Translate `key` with `{param}` interpolation. When `params.count` is given and
 * `${key}_one` / `${key}_other` exist, the plural form is picked (en/it/de share
 * the one/other rule: exactly 1 is singular).
 */
export function translate(lang: Language, key: TKey, params?: Params): string {
  const dict = dictionaries[lang] as Record<string, string>
  let template: string | undefined
  if (params && typeof params.count === 'number') {
    template = dict[`${key}_${params.count === 1 ? 'one' : 'other'}`]
  }
  template ??= dict[key] ?? (dictionaries.en as Record<string, string>)[key] ?? key
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (m, name: string) =>
    name in params ? String(params[name]) : m,
  )
}

export type TFunction = (key: TKey, params?: Params) => string
