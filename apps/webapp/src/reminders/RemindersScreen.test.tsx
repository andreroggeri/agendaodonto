import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { ReminderRule } from '../api/generated/model'
import { fakeApi } from '../test/fake-api'
import { mockScreen, renderApp } from '../test/render'

const UNKNOWN_PLACEHOLDER = { message: ['Use apenas {nome}, {data} e {hora}. Não reconhecido: {paciente}.'] }

// An in-memory /api/reminder-rules/ that behaves like the Django one.
function fakeRules(initial: Omit<ReminderRule, 'id'>[]) {
  let nextId = 1
  let rules: ReminderRule[] = initial.map((rule) => ({ id: nextId++, ...rule }))
  const check = (body: Partial<ReminderRule>) => (body.message?.includes('{paciente}') ? UNKNOWN_PLACEHOLDER : null)
  const calls = fakeApi({
    'GET /api/reminder-rules/': () => [200, [...rules].sort((a, b) => b.lead_minutes - a.lead_minutes)],
    'POST /api/reminder-rules/': ({ body }) => {
      const error = check(body as ReminderRule)
      if (error) return [400, error]
      const rule = { id: nextId++, ...(body as Omit<ReminderRule, 'id'>) }
      rules.push(rule)
      return [201, rule]
    },
    'PATCH /api/reminder-rules/:id/': ({ body, params }) => {
      const error = check(body as ReminderRule)
      if (error) return [400, error]
      rules = rules.map((r) => (r.id === Number(params[0]) ? { ...r, ...(body as Partial<ReminderRule>) } : r))
      return [200, rules.find((r) => r.id === Number(params[0]))]
    },
  })
  return { calls }
}

async function shownRules() {
  const list = await screen.findByRole('list', { name: 'Regras de lembrete' })
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent)
}

describe.each(['laptop', 'phone'] as const)('Lembretes screen (%s)', (kind) => {
  function open() {
    mockScreen(kind)
    renderApp('/lembretes')
  }

  it('lists the rules with their lead time in words', async () => {
    fakeRules([
      { lead_minutes: 60, message: 'Até já, {nome}.' },
      { lead_minutes: 1440, message: 'Amanhã às {hora}.' },
    ])
    open()
    expect(await shownRules()).toEqual(['1 dia antesAmanhã às {hora}.', '1 hora antesAté já, {nome}.'])
  })

  it('says when there are no rules', async () => {
    fakeRules([])
    open()
    expect(await screen.findByText('Nenhuma regra cadastrada.')).toBeInTheDocument()
  })

  it('adds a rule with an example of the message', async () => {
    const { calls } = fakeRules([])
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Nova regra' }))

    const amount = screen.getByLabelText('Antecedência')
    await userEvent.clear(amount)
    await userEvent.type(amount, '2')
    await userEvent.click(screen.getByRole('combobox', { name: 'Unidade' }))
    await userEvent.click(await screen.findByRole('option', { name: 'horas' }))
    const message = screen.getByLabelText('Mensagem')
    await userEvent.clear(message)
    await userEvent.type(message, 'Oi {{nome}, até {{hora}!')
    expect(screen.getByText('Oi Maria Silva, até 14:30!')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))

    await waitFor(async () => expect(await shownRules()).toEqual(['2 horas antesOi {nome}, até {hora}!']))
    expect(calls).toContainEqual({
      method: 'POST',
      path: '/api/reminder-rules/',
      body: { lead_minutes: 120, message: 'Oi {nome}, até {hora}!' },
    })
  })

  it('edits a rule', async () => {
    const { calls } = fakeRules([{ lead_minutes: 1440, message: 'Amanhã às {hora}.' }])
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Editar regra de 1 dia antes' }))

    expect(screen.getByLabelText('Antecedência')).toHaveValue('1')
    const amount = screen.getByLabelText('Antecedência')
    await userEvent.clear(amount)
    await userEvent.type(amount, '3')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))

    await waitFor(async () => expect(await shownRules()).toEqual(['3 dias antesAmanhã às {hora}.']))
    expect(calls).toContainEqual({
      method: 'PATCH',
      path: '/api/reminder-rules/1/',
      body: { lead_minutes: 4320, message: 'Amanhã às {hora}.' },
    })
  })

  it('shows the server error under the message', async () => {
    fakeRules([])
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Nova regra' }))
    const message = screen.getByLabelText('Mensagem')
    await userEvent.clear(message)
    await userEvent.type(message, 'Oi {{paciente}')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))

    expect(await screen.findByText(UNKNOWN_PLACEHOLDER.message[0])).toBeInTheDocument()
  })

  it('rejects a lead time over 30 days before saving', async () => {
    const { calls } = fakeRules([])
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Nova regra' }))
    const amount = screen.getByLabelText('Antecedência')
    await userEvent.clear(amount)
    await userEvent.type(amount, '31')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))

    expect(await screen.findByText('A antecedência vai de 1 minuto a 30 dias.')).toBeInTheDocument()
    expect(calls.filter((c) => c.method === 'POST')).toEqual([])
  })
})
