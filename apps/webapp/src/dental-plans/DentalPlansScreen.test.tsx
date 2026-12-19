import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse, type PathParams } from 'msw'
import { describe, expect, it } from 'vitest'
import type { DentalPlan, DentalPlanRequest } from '../api/generated/model'
import { mockScreen, renderApp } from '../test/render'
import { server } from '../test/server'

type FieldErrors = Record<string, string[]>
type ErrorDetail = { detail: string }

const DUPLICATE = { name: ['Já existe um convênio com este nome.'] }

// Answers /api/dental-plans/ like the Django API, keeping the plans in memory for this test.
// Returns the bodies the app sent, so tests can check what reached the server.
function serveDentalPlans(initial: string[]) {
  let nextId = 1
  let plans: DentalPlan[] = initial.map((name) => ({ id: nextId++, name }))
  const taken = (name: string, exceptId?: number) =>
    plans.some((p) => p.id !== exceptId && p.name.toLowerCase() === name.toLowerCase())
  const sorted = () => [...plans].sort((a, b) => a.name.localeCompare(b.name))
  const received = { created: [] as DentalPlanRequest[], deleted: [] as number[] }

  server.use(
    http.get<PathParams, never, DentalPlan[]>('/api/dental-plans/', () => HttpResponse.json(sorted())),
    http.post<PathParams, DentalPlanRequest, DentalPlan | FieldErrors>('/api/dental-plans/', async ({ request }) => {
      const body = await request.json()
      received.created.push(body)
      if (taken(body.name)) return HttpResponse.json(DUPLICATE, { status: 400 })
      const plan = { id: nextId++, name: body.name }
      plans.push(plan)
      return HttpResponse.json(plan, { status: 201 })
    }),
    http.patch<{ id: string }, DentalPlanRequest, DentalPlan | FieldErrors>(
      '/api/dental-plans/:id/',
      async ({ request, params }) => {
        const { name } = await request.json()
        const id = Number(params.id)
        if (taken(name, id)) return HttpResponse.json(DUPLICATE, { status: 400 })
        const plan = { id, name }
        plans = plans.map((p) => (p.id === id ? plan : p))
        return HttpResponse.json(plan)
      },
    ),
    http.delete<{ id: string }>('/api/dental-plans/:id/', ({ params }) => {
      received.deleted.push(Number(params.id))
      plans = plans.filter((p) => p.id !== Number(params.id))
      return new HttpResponse(null, { status: 204 })
    }),
  )
  return received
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
    serveDentalPlans(['Plano Teste', 'Plano Alfa'])
    open()
    expect(await shownPlans()).toEqual(['Plano Alfa', 'Plano Teste'])
  })

  it('adds a plan', async () => {
    const received = serveDentalPlans(['Plano Teste'])
    open()
    await shownPlans()

    await userEvent.type(screen.getByLabelText('Novo convênio'), '  Plano Novo  ')
    await userEvent.click(screen.getByRole('button', { name: 'Adicionar' }))

    await waitFor(async () => expect(await shownPlans()).toEqual(['Plano Novo', 'Plano Teste']))
    expect(received.created).toEqual([{ name: 'Plano Novo' }])
    expect(screen.getByLabelText('Novo convênio')).toHaveValue('')
  })

  it('renames a plan', async () => {
    serveDentalPlans(['Plano Teste'])
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Renomear Plano Teste' }))
    const input = screen.getByLabelText('Novo nome para Plano Teste')
    await userEvent.clear(input)
    await userEvent.type(input, 'Plano Renomeado')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))

    await waitFor(async () => expect(await shownPlans()).toEqual(['Plano Renomeado']))
  })

  it('deletes a plan after confirming', async () => {
    const received = serveDentalPlans(['Plano Teste', 'Plano Outro'])
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Excluir Plano Teste' }))
    const dialog = await screen.findByRole('dialog', { name: 'Excluir convênio' })
    expect(received.deleted).toEqual([])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Excluir' }))

    await waitFor(async () => expect(await shownPlans()).toEqual(['Plano Outro']))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('keeps the plan when the delete is cancelled', async () => {
    const received = serveDentalPlans(['Plano Teste'])
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Excluir Plano Teste' }))
    const dialog = await screen.findByRole('dialog', { name: 'Excluir convênio' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(received.deleted).toEqual([])
    expect(await shownPlans()).toEqual(['Plano Teste'])
  })

  it('shows a server field error under the add field', async () => {
    serveDentalPlans(['Plano Teste'])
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
    serveDentalPlans(['Plano Teste', 'Plano Outro'])
    open()

    await userEvent.click(await screen.findByRole('button', { name: 'Renomear Plano Outro' }))
    const input = screen.getByLabelText('Novo nome para Plano Outro')
    await userEvent.clear(input)
    await userEvent.type(input, 'PLANO TESTE')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))

    await waitFor(() => expect(input).toHaveAccessibleDescription(DUPLICATE.name[0]))
  })

  it('checks for a blank name before calling the API', async () => {
    const received = serveDentalPlans([])
    open()
    await screen.findByText('Nenhum convênio cadastrado.')

    await userEvent.type(screen.getByLabelText('Novo convênio'), '   ')
    await userEvent.click(screen.getByRole('button', { name: 'Adicionar' }))

    expect(screen.getByLabelText('Novo convênio')).toHaveAccessibleDescription('Informe o nome do convênio.')
    expect(received.created).toEqual([])
  })
})

describe('Convênios screen states', () => {
  it('shows the empty state', async () => {
    mockScreen('laptop')
    serveDentalPlans([])
    renderApp('/convenios')
    expect(await screen.findByText('Nenhum convênio cadastrado.')).toBeInTheDocument()
  })

  it('shows a loading state', async () => {
    mockScreen('laptop')
    server.use(http.get<PathParams, never, DentalPlan[]>('/api/dental-plans/', () => delay('infinite')))
    renderApp('/convenios')
    expect(await screen.findByLabelText('Carregando convênios')).toBeInTheDocument()
  })

  it('shows an error with a retry when the list fails', async () => {
    mockScreen('laptop')
    let fail = true
    server.use(
      http.get<PathParams, never, DentalPlan[] | ErrorDetail>('/api/dental-plans/', () =>
        fail ? HttpResponse.json({ detail: 'Proibido.' }, { status: 403 }) : HttpResponse.json([]),
      ),
    )
    renderApp('/convenios')

    expect(await screen.findByText('Não foi possível carregar os convênios.')).toBeInTheDocument()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText('Nenhum convênio cadastrado.')).toBeInTheDocument()
  })

  it('keeps a plan that still has Patients and says why', async () => {
    mockScreen('laptop')
    const detail = 'Este convênio tem 2 pacientes. Troque o convênio desses pacientes antes de excluir.'
    server.use(
      http.get<PathParams, never, DentalPlan[]>('/api/dental-plans/', () =>
        HttpResponse.json([{ id: 1, name: 'Plano Teste' }]),
      ),
      http.delete<{ id: string }, never, ErrorDetail>('/api/dental-plans/:id/', () =>
        HttpResponse.json({ detail }, { status: 409 }),
      ),
    )
    renderApp('/convenios')

    await userEvent.click(await screen.findByRole('button', { name: 'Excluir Plano Teste' }))
    const dialog = await screen.findByRole('dialog', { name: 'Excluir convênio' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Excluir' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(detail)
    expect(await shownPlans()).toEqual(['Plano Teste'])
  })

  it('keeps Excluir disabled until the list has refreshed after a delete', async () => {
    mockScreen('laptop')
    const received = serveDentalPlans(['Plano Teste', 'Plano Outro'])
    let releaseList = () => {}
    const listHeld = new Promise<void>((resolve) => (releaseList = resolve))
    server.use(
      http.get<PathParams, never, DentalPlan[]>('/api/dental-plans/', async () => {
        // Hold the refresh after the delete; returning nothing falls through to serveDentalPlans.
        if (received.deleted.length > 0) await listHeld
      }),
    )
    renderApp('/convenios')

    await userEvent.click(await screen.findByRole('button', { name: 'Excluir Plano Teste' }))
    const dialog = await screen.findByRole('dialog', { name: 'Excluir convênio' })
    const excluir = within(dialog).getByRole('button', { name: 'Excluir' })
    await userEvent.click(excluir)

    await waitFor(() => expect(received.deleted).toEqual([1]))
    expect(excluir).toBeDisabled()
    releaseList()
    await waitFor(async () => expect(await shownPlans()).toEqual(['Plano Outro']))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(received.deleted).toEqual([1])
  })

  it('leaves the next dialog open when a cancelled delete finishes', async () => {
    mockScreen('laptop')
    const received = serveDentalPlans(['Plano Teste', 'Plano Outro'])
    let releaseDelete = () => {}
    const deleteHeld = new Promise<void>((resolve) => (releaseDelete = resolve))
    server.use(
      http.delete<{ id: string }>('/api/dental-plans/:id/', async () => {
        await deleteHeld
      }),
    )
    renderApp('/convenios')

    await userEvent.click(await screen.findByRole('button', { name: 'Excluir Plano Teste' }))
    let dialog = await screen.findByRole('dialog', { name: 'Excluir convênio' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Excluir' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await userEvent.click(screen.getByRole('button', { name: 'Excluir Plano Outro' }))
    dialog = await screen.findByRole('dialog', { name: 'Excluir convênio' })
    releaseDelete()

    await waitFor(async () => expect(await shownPlans()).toEqual(['Plano Outro']))
    expect(received.deleted).toEqual([1])
    expect(screen.getByRole('dialog', { name: 'Excluir convênio' })).toHaveTextContent('Excluir Plano Outro?')
  })

  it('shows a form-level message for errors that belong to no field', async () => {
    mockScreen('laptop')
    server.use(
      http.get<PathParams, never, DentalPlan[]>('/api/dental-plans/', () => HttpResponse.json([])),
      http.post<PathParams, DentalPlanRequest, DentalPlan | FieldErrors>('/api/dental-plans/', () =>
        HttpResponse.json({ non_field_errors: ['Limite de convênios atingido.'] }, { status: 400 }),
      ),
    )
    renderApp('/convenios')
    await screen.findByText('Nenhum convênio cadastrado.')

    await userEvent.type(screen.getByLabelText('Novo convênio'), 'Plano Teste')
    await userEvent.click(screen.getByRole('button', { name: 'Adicionar' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Limite de convênios atingido.')
  })
})
