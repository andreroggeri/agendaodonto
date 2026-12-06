// Turns a failed API call into form errors.
// DRF answers a 400 with `{ field: ["message", ...] }`, plus `non_field_errors` or `detail`
// for errors that belong to no field. Flat field errors go under the matching input; everything
// else (other keys, nested errors, other statuses, network failures) becomes one form-level message.
import { ApiError } from './fetcher'

export const NETWORK_ERROR = 'Não foi possível conectar. Verifique a conexão e tente de novo.'
export const SERVER_ERROR = 'Algo deu errado no servidor. Tente de novo em instantes.'
export const INVALID_ERROR = 'Não foi possível salvar. Revise os dados e tente de novo.'

export type ApiFormErrors = {
  fieldErrors: Record<string, string>
  formError: string | null
}

// A flat DRF field error: a string or a list of strings.
function flatMessage(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (Array.isArray(value) && value.length && value.every((v) => typeof v === 'string')) return value.join(' ')
  return null
}

// Every string inside nested arrays and objects, e.g. `{ items: [{}, { name: ["..."] }] }`.
function allMessages(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(allMessages)
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(allMessages)
  return []
}

// `fields` are the form's own field names.
export function parseApiErrors(error: unknown, fields: readonly string[]): ApiFormErrors {
  if (!(error instanceof ApiError)) return { fieldErrors: {}, formError: NETWORK_ERROR }

  const data = error.data
  if (error.status !== 400) {
    const detail = typeof data === 'object' && data !== null ? flatMessage((data as { detail?: unknown }).detail) : null
    return { fieldErrors: {}, formError: detail ?? SERVER_ERROR }
  }

  const fieldErrors: Record<string, string> = {}
  const other: string[] = []
  for (const [key, value] of Object.entries(typeof data === 'object' && data !== null ? data : {})) {
    const message = flatMessage(value)
    if (message && fields.includes(key)) fieldErrors[key] = message
    else other.push(...allMessages(value))
  }
  const formError = other.length ? other.join(' ') : Object.keys(fieldErrors).length ? null : INVALID_ERROR
  return { fieldErrors, formError }
}

type FormLike = {
  getValues: () => object
  setErrors: (errors: Record<string, string>) => void
}

// API field name -> form field name, for forms that split or rename an API field
// (e.g. the API's `start` is a date and a time input on the Appointment form: `{ start: 'date' }`).
export type FieldMap = Record<string, string>

// Sets the field errors on a @mantine/form form and returns the form-level message (or null).
export function applyApiErrors(form: FormLike, error: unknown, fieldMap: FieldMap = {}): string | null {
  const { fieldErrors, formError } = parseApiErrors(error, [...Object.keys(form.getValues()), ...Object.keys(fieldMap)])
  form.setErrors(
    Object.fromEntries(Object.entries(fieldErrors).map(([key, message]) => [fieldMap[key] ?? key, message])),
  )
  return formError
}
