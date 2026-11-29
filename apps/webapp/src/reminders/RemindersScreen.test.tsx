import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, type PathParams } from 'msw'
import { describe, expect, it } from 'vitest'
import type { PatchedReminderRuleRequest, ReminderRule, ReminderRuleRequest } from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'

type FieldErrors = Record<string, string[]>

const UNKNOWN_PLACEHOLDER = { message: ['Use apenas {nome}, {data} e {hora}. Não reconhecido: {paciente}.'] }

// Answers /api/reminder-rules/ like the Django API, keeping the rules in memory for this test.
// Returns the bodies the app sent, so tests can check what reached the server.
function serveRules(initial: Omit<ReminderRule, 'id'>[]) {
  let nextId = 1
  let rules: ReminderRule[] = initial.map((rule) => ({ id: nextId++, ...rule }))
  const received = {
    created: [] as ReminderRuleRequest[],
    updated: [] as { id: number; body: PatchedReminderRuleRequest }[],
  }
  const invalid = (body: PatchedReminderRuleRequest) => body.message?.includes('{paciente}')

  server.use(
    http.get<PathParams, never, ReminderRule[]>('/api/reminder-rules/', () =>
      HttpResponse.json([...rules].sort((a, b) => b.lead_minutes - a.lead_minutes)),
    ),
    http.post<PathParams, ReminderRuleRequest, ReminderRule | FieldErrors>('/api/reminder-rules/', async ({ request }) => {
      const body = await request.json()
      received.created.push(body)
      if (invalid(body)) return HttpResponse.json(UNKNOWN_PLACEHOLDER, { status: 400 })
      const rule = { id: nextId++, ...body }
      rules.push(rule)
      return HttpResponse.json(rule, { status: 201 })
    }),
    http.patch<{ id: string }, PatchedReminderRuleRequest, ReminderRule | FieldErrors>(
      '/api/reminder-rules/:id/',
      async ({ request, params }) => {
        const id = Number(params.id)
        const body = await request.json()
        received.updated.push({ id, body })
        if (invalid(body)) return HttpResponse.json(UNKNOWN_PLACEHOLDER, { status: 400 })
        rules = rules.map((r) => (r.id === id ? { ...r, ...body } : r))
        return HttpResponse.json(rules.find((r) => r.id === id)!)
      },
    ),
  )
  return received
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
    serveRules([
      { lead_minutes: 60, message: 'Até já, {nome}.' },
      { lead_minutes: 1440, message: 'Amanhã às {hora}.' },
    ])
    open()
    expect(await shownRules()).toEqual(['1 dia antesAmanhã às {hora}.', '1 hora antesAté já, {nome}.'])
  })

  it('says when there are no rules', async () => {
    serveRules([])
    open()
    expect(await screen.findByText('Nenhuma regra cadastrada.')).toBeInTheDocument()
  })

  it('adds a rule with an example of the message', async () => {
    const received = serveRules([])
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
    expect(received.created).toEqual([{ lead_minutes: 120, message: 'Oi {nome}, até {hora}!' }])
  })

  it('edits a rule', async () => {
    const received = serveRules([{ lead_minutes: 1440, message: 'Amanhã às {hora}.' }])
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Editar regra de 1 dia antes' }))

    expect(screen.getByLabelText('Antecedência')).toHaveValue('1')
    const amount = screen.getByLabelText('Antecedência')
    await userEvent.clear(amount)
    await userEvent.type(amount, '3')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))

    await waitFor(async () => expect(await shownRules()).toEqual(['3 dias antesAmanhã às {hora}.']))
    expect(received.updated).toEqual([{ id: 1, body: { lead_minutes: 4320, message: 'Amanhã às {hora}.' } }])
  })

  it('shows the server error under the message', async () => {
    serveRules([])
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Nova regra' }))
    const message = screen.getByLabelText('Mensagem')
    await userEvent.clear(message)
    await userEvent.type(message, 'Oi {{paciente}')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))

    expect(await screen.findByText(UNKNOWN_PLACEHOLDER.message[0])).toBeInTheDocument()
  })

  it('rejects a lead time over 30 days before saving', async () => {
    const received = serveRules([])
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Nova regra' }))
    const amount = screen.getByLabelText('Antecedência')
    await userEvent.clear(amount)
    await userEvent.type(amount, '31')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))

    expect(await screen.findByText('A antecedência vai de 1 minuto a 30 dias.')).toBeInTheDocument()
    expect(received.created).toEqual([])
  })
})
