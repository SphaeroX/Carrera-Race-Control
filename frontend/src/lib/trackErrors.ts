import type { TFunction, TKey } from '../i18n'
import { apiErrorMessage } from './errors'
import { PhotoError } from './photo'

const PHOTO_CODES = ['photo_unrecognised', 'photo_timeout', 'photo_failed', 'image_too_large', 'invalid_image'] as const

/** Translated message for a failed photo import. */
export function photoErrorMessage(err: unknown, t: TFunction): string {
  const code = err instanceof PhotoError ? err.code : null
  if (code && (PHOTO_CODES as readonly string[]).includes(code)) return t(`editor.error_${code}` as TKey)
  return apiErrorMessage(err, t)
}
