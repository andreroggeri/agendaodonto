// Turns a failed API call into form errors.
// DRF answers a 400 with `{ field: ["message", ...] }`, plus `non_field_errors` or `detail`
// for errors that belong to no field. Field errors go under the matching input; everything
// else becomes one form-level message.
import { ApiError } from './fetcher'

export const GENERIC_ERROR = 'Algo deu errado. Verifique a conexão e tente de novo.'

export type ApiFormErrors = {
  fieldErrors: Record<string, string>
  formError: string | null
}

function messageOf(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.filter((v) => typeof v === 'string').join(' ') || null
  return null
}

// `fields` are the form's own field names; errors for any other key go to the form-level message.
export function parseApiErrors(error: unknown, fields: readonly string[]): ApiFormErrors {
  const data = error instanceof ApiError ? error.data : undefined
  if (!(error instanceof ApiError) || error.status !== 400 || typeof data !== 'object' || data === null) {
    return { fieldErrors: {}, formError: messageOf((data as { detail?: unknown } | undefined)?.detail) ?? GENERIC_ERROR }
  }

  const fieldErrors: Record<string, string> = {}
  const other: string[] = []
  for (const [key, value] of Object.entries(data)) {
    const message = messageOf(value)
    if (!message) continue
    if (fields.includes(key)) fieldErrors[key] = message
    else other.push(message)
  }
  const formError = other.length ? other.join(' ') : Object.keys(fieldErrors).length ? null : GENERIC_ERROR
  return { fieldErrors, formError }
}

type FormLike = {
  getValues: () => object
  setErrors: (errors: Record<string, string>) => void
}

// Sets the field errors on a @mantine/form form and returns the form-level message (or null).
export function applyApiErrors(form: FormLike, error: unknown): string | null {
  const { fieldErrors, formError } = parseApiErrors(error, Object.keys(form.getValues()))
  form.setErrors(fieldErrors)
  return formError
}
