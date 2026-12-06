import { describe, expect, it, vi } from 'vitest'
import { applyApiErrors, INVALID_ERROR, NETWORK_ERROR, parseApiErrors, SERVER_ERROR } from './form-errors'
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
    const error = new ApiError(400, {
      non_field_errors: ['Conflito de horário.'],
      other: ['Errado.'],
      name: ['Já existe.'],
    })
    expect(parseApiErrors(error, FIELDS)).toEqual({
      fieldErrors: { name: 'Já existe.' },
      formError: 'Conflito de horário. Errado.',
    })
  })

  it('shows nested errors as the form-level message, next to flat field errors', () => {
    const error = new ApiError(400, { name: ['Já existe.'], phone: { 0: ['Número inválido.'] } })
    expect(parseApiErrors(error, FIELDS)).toEqual({
      fieldErrors: { name: 'Já existe.' },
      formError: 'Número inválido.',
    })
  })

  it('reads nested errors when they are the only ones', () => {
    const error = new ApiError(400, { reminders: [{}, { lead_time: ['Obrigatório.'] }] })
    expect(parseApiErrors(error, FIELDS)).toEqual({ fieldErrors: {}, formError: 'Obrigatório.' })
  })

  it('asks to review the data for a 400 without readable messages', () => {
    expect(parseApiErrors(new ApiError(400, undefined), FIELDS)).toEqual({ fieldErrors: {}, formError: INVALID_ERROR })
  })

  it('uses `detail` from other error statuses', () => {
    const error = new ApiError(403, { detail: 'Sem permissão.' })
    expect(parseApiErrors(error, FIELDS)).toEqual({ fieldErrors: {}, formError: 'Sem permissão.' })
  })

  it('blames the server, not the connection, for a 500', () => {
    const error = new ApiError(500, '<h1>Server Error</h1>')
    expect(parseApiErrors(error, FIELDS)).toEqual({ fieldErrors: {}, formError: SERVER_ERROR })
  })

  it('blames the connection when no response arrived', () => {
    expect(parseApiErrors(new TypeError('Failed to fetch'), FIELDS)).toEqual({
      fieldErrors: {},
      formError: NETWORK_ERROR,
    })
  })
})

describe('applyApiErrors', () => {
  it('sets field errors on the form and returns the form-level message', () => {
    const form = { getValues: () => ({ name: '' }), setErrors: vi.fn() }
    const message = applyApiErrors(form, new ApiError(400, { name: ['Obrigatório.'], detail: 'Revise.' }))
    expect(form.setErrors).toHaveBeenCalledWith({ name: 'Obrigatório.' })
    expect(message).toBe('Revise.')
  })

  it('puts a renamed API field on its form field', () => {
    const form = { getValues: () => ({ date: '', time: '' }), setErrors: vi.fn() }
    const message = applyApiErrors(form, new ApiError(400, { start: ['Data inválida.'] }), { start: 'date' })
    expect(form.setErrors).toHaveBeenCalledWith({ date: 'Data inválida.' })
    expect(message).toBeNull()
  })
})
