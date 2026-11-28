import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiFetch, ApiError } from './fetcher'

const reload = vi.fn()

function respondWith(response: Response | Partial<Response>) {
  const fetchMock = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeEach(() => {
  vi.stubGlobal('location', { ...window.location, reload })
})

afterEach(() => {
  vi.unstubAllGlobals()
  reload.mockReset()
})

describe('apiFetch', () => {
  it('sends cookies and does not follow redirects', async () => {
    const fetchMock = respondWith(new Response('{"email":"dentist@example.com"}', { status: 200 }))
    await apiFetch('/api/me/', { method: 'GET' })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/me/',
      expect.objectContaining({ credentials: 'include', redirect: 'manual' }),
    )
  })

  it('returns data, status and headers', async () => {
    respondWith(new Response('{"email":"dentist@example.com"}', { status: 200 }))
    await expect(apiFetch('/api/me/')).resolves.toMatchObject({
      status: 200,
      data: { email: 'dentist@example.com' },
    })
  })

  it('reloads the page when the login gate redirects', async () => {
    respondWith({ type: 'opaqueredirect', status: 0, ok: false })
    void apiFetch('/api/me/')
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  })

  it('reloads the page on 401', async () => {
    respondWith(new Response('', { status: 401 }))
    void apiFetch('/api/me/')
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  })

  it('throws ApiError with the body on other errors', async () => {
    respondWith(new Response('{"name":["Obrigatório."]}', { status: 400 }))
    const error = await apiFetch('/api/me/').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 400, data: { name: ['Obrigatório.'] } })
    expect(reload).not.toHaveBeenCalled()
  })
})
