import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { DentalPlan } from '../api/generated/model'
import { fakeApi } from '../test/fake-api'
import { mockScreen, renderApp } from '../test/render'

const DUPLICATE = { name: ['Já existe um convênio com este nome.'] }

// An in-memory /api/dental-plans/ that behaves like the Django one.
function fakeDentalPlans(initial: string[]) {
  let nextId = 1
  let plans: DentalPlan[] = initial.map((name) => ({ id: nextId++, name }))
  const taken = (name: string, exceptId?: number) =>
    plans.some((p) => p.id !== exceptId && p.name.toLowerCase() === name.toLowerCase())
  const sorted = () => [...plans].sort((a, b) => a.name.localeCompare(b.name))

  const calls = fakeApi({
    'GET /api/dental-plans/': () => [200, sorted()],
    'POST /api/dental-plans/': ({ body }) => {
      const { name } = body as { name: string }
      if (taken(name)) return [400, DUPLICATE]
      const plan = { id: nextId++, name }
      plans.push(plan)
      return [201, plan]
    },
    'PATCH /api/dental-plans/:id/': ({ body, params }) => {
      const { name } = body as { name: string }
      const id = Number(params[0])
      if (taken(name, id)) return [400, DUPLICATE]
      plans = plans.map((p) => (p.id === id ? { ...p, name } : p))
      return [200, plans.find((p) => p.id === id)]
    },
    'DELETE /api/dental-plans/:id/': ({ params }) => {
      plans = plans.filter((p) => p.id !== Number(params[0]))
      return [204]
    },
  })
  return { calls }
}

async function shownPlans() {
  const list = await screen.findByRole('list', { name: 'Convênios cadastrados' })
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent)
}

describe.each(['laptop', 'phone'] as const)('Convênios screen (%s)', (kind) => {
  function open() {
    mockScreen(kind)
    renderApp('/convenios')
  }

  it('lists the plans', async () => {
    fakeDentalPlans(['Plano Teste', 'Plano Alfa'])
    open()
    expect(await shownPlans()).toEqual(['Plano Alfa', 'Plano Teste'])
  })

  it('adds a plan', async () => {
    const { calls } = fakeDentalPlans(['Plano Teste'])
    open()
    await shownPlans()

    await userEvent.type(screen.getByLabelText('Novo convênio'), '  Plano Novo  ')
    await userEvent.click(screen.getByRole('button', { name: 'Adicionar' }))

    await waitFor(async () => expect(await shownPlans()).toEqual(['Plano Novo', 'Plano Teste']))
    expect(calls).toContainEqual({ method: 'POST', path: '/api/dental-plans/', body: { name: 'Plano Novo' } })
    expect(screen.getByLabelText('Novo convênio')).toHaveValue('')
  })

  it('renames a plan', async () => {
    fakeDentalPlans(['Plano Teste'])
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Renomear Plano Teste' }))
    const input = screen.getByLabelText('Novo nome para Plano Teste')
    await userEvent.clear(input)
    await userEvent.type(input, 'Plano Renomeado')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))

    await waitFor(async () => expect(await shownPlans()).toEqual(['Plano Renomeado']))
  })

  it('deletes a plan after confirming', async () => {
    const { calls } = fakeDentalPlans(['Plano Teste', 'Plano Outro'])
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Excluir Plano Teste' }))
    const dialog = await screen.findByRole('dialog', { name: 'Excluir convênio' })
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Excluir' }))

    await waitFor(async () => expect(await shownPlans()).toEqual(['Plano Outro']))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('keeps the plan when the delete is cancelled', async () => {
    const { calls } = fakeDentalPlans(['Plano Teste'])
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Excluir Plano Teste' }))
    const dialog = await screen.findByRole('dialog', { name: 'Excluir convênio' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    expect(await shownPlans()).toEqual(['Plano Teste'])
  })

  it('shows a server field error under the add field', async () => {
    fakeDentalPlans(['Plano Teste'])
    open()
    await shownPlans()

    const input = screen.getByLabelText('Novo convênio')
    await userEvent.type(input, 'plano teste')
    await userEvent.click(screen.getByRole('button', { name: 'Adicionar' }))

    await waitFor(() => expect(input).toHaveAccessibleDescription(DUPLICATE.name[0]))
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(await shownPlans()).toEqual(['Plano Teste'])
  })

  it('shows a server field error under the rename field', async () => {
    fakeDentalPlans(['Plano Teste', 'Plano Outro'])
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Renomear Plano Outro' }))
    const input = screen.getByLabelText('Novo nome para Plano Outro')
    await userEvent.clear(input)
    await userEvent.type(input, 'PLANO TESTE')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))

    await waitFor(() => expect(input).toHaveAccessibleDescription(DUPLICATE.name[0]))
  })

  it('checks for a blank name before calling the API', async () => {
    const { calls } = fakeDentalPlans([])
    open()
    await screen.findByText('Nenhum convênio cadastrado.')

    await userEvent.type(screen.getByLabelText('Novo convênio'), '   ')
    await userEvent.click(screen.getByRole('button', { name: 'Adicionar' }))

    expect(screen.getByLabelText('Novo convênio')).toHaveAccessibleDescription('Informe o nome do convênio.')
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })
})

describe('Convênios screen states', () => {
  it('shows the empty state', async () => {
    mockScreen('laptop')
    fakeDentalPlans([])
    renderApp('/convenios')
    expect(await screen.findByText('Nenhum convênio cadastrado.')).toBeInTheDocument()
  })

  it('shows a loading state', async () => {
    mockScreen('laptop')
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    renderApp('/convenios')
    expect(await screen.findByLabelText('Carregando convênios')).toBeInTheDocument()
  })

  it('shows an error with a retry when the list fails', async () => {
    mockScreen('laptop')
    let fail = true
    fakeApi({ 'GET /api/dental-plans/': () => (fail ? [403, { detail: 'Proibido.' }] : [200, []]) })
    renderApp('/convenios')

    expect(await screen.findByText('Não foi possível carregar os convênios.')).toBeInTheDocument()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText('Nenhum convênio cadastrado.')).toBeInTheDocument()
  })

  it('keeps a plan that still has Patients and says why', async () => {
    mockScreen('laptop')
    const detail = 'Este convênio tem 2 pacientes. Troque o convênio desses pacientes antes de excluir.'
    fakeApi({
      'GET /api/dental-plans/': () => [200, [{ id: 1, name: 'Plano Teste' }]],
      'DELETE /api/dental-plans/:id/': () => [409, { detail }],
    })
    renderApp('/convenios')

    await userEvent.click(await screen.findByRole('button', { name: 'Excluir Plano Teste' }))
    const dialog = await screen.findByRole('dialog', { name: 'Excluir convênio' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Excluir' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(detail)
    expect(await shownPlans()).toEqual(['Plano Teste'])
  })

  it('shows a form-level message for errors that belong to no field', async () => {
    mockScreen('laptop')
    fakeApi({
      'GET /api/dental-plans/': () => [200, []],
      'POST /api/dental-plans/': () => [400, { non_field_errors: ['Limite de convênios atingido.'] }],
    })
    renderApp('/convenios')
    await screen.findByText('Nenhum convênio cadastrado.')

    await userEvent.type(screen.getByLabelText('Novo convênio'), 'Plano Teste')
    await userEvent.click(screen.getByRole('button', { name: 'Adicionar' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Limite de convênios atingido.')
  })
})
