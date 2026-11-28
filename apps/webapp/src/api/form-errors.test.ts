import { describe, expect, it, vi } from 'vitest'
import { applyApiErrors, GENERIC_ERROR, parseApiErrors } from './form-errors'
import { ApiError } from './fetcher'

const FIELDS = ['name', 'phone']

describe('parseApiErrors', () => {
  it('puts DRF field errors on their fields', () => {
    const error = new ApiError(400, { name: ['Já existe.'], phone: ['Inválido.', 'Curto demais.'] })
    expect(parseApiErrors(error, FIELDS)).toEqual({
      fieldErrors: { name: 'Já existe.', phone: 'Inválido. Curto demais.' },
      formError: null,
    })
  })

  it('turns non_field_errors and unknown keys into the form-level message', () => {
    const error = new ApiError(400, { non_field_errors: ['Conflito de horário.'], other: ['Errado.'], name: ['Já existe.'] })
    expect(parseApiErrors(error, FIELDS)).toEqual({
      fieldErrors: { name: 'Já existe.' },
      formError: 'Conflito de horário. Errado.',
    })
  })

  it('uses `detail` from other error statuses', () => {
    const error = new ApiError(403, { detail: 'Sem permissão.' })
    expect(parseApiErrors(error, FIELDS)).toEqual({ fieldErrors: {}, formError: 'Sem permissão.' })
  })

  it.each([
    ['a 500 with an HTML body', new ApiError(500, '<h1>Server Error</h1>')],
    ['a 400 without a body', new ApiError(400, undefined)],
    ['a 400 with nothing usable', new ApiError(400, { name: { nested: 'x' } })],
    ['a network failure', new TypeError('Failed to fetch')],
  ])('falls back to a generic message for %s', (_, error) => {
    expect(parseApiErrors(error, FIELDS)).toEqual({ fieldErrors: {}, formError: GENERIC_ERROR })
  })
})

describe('applyApiErrors', () => {
  it('sets field errors on the form and returns the form-level message', () => {
    const form = { getValues: () => ({ name: '' }), setErrors: vi.fn() }
    const message = applyApiErrors(form, new ApiError(400, { name: ['Obrigatório.'], detail: 'Revise.' }))
    expect(form.setErrors).toHaveBeenCalledWith({ name: 'Obrigatório.' })
    expect(message).toBe('Revise.')
  })
})
