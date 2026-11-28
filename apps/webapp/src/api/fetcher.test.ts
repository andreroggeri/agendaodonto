import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiFetch, ApiError } from './fetcher'

const reload = vi.fn()

function respondWith(response: Response | Partial<Response>) {
  const fetchMock = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const loggedOut = {
  redirect: () => ({ type: 'opaqueredirect', status: 0, ok: false }) as Partial<Response>,
  '401': () => new Response('', { status: 401 }),
}

beforeEach(() => {
  sessionStorage.clear()
  vi.stubGlobal('location', { ...window.location, reload })
})

afterEach(() => {
  vi.useRealTimers()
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

  it('returns the parsed body', async () => {
    respondWith(new Response('{"email":"dentist@example.com"}', { status: 200 }))
    await expect(apiFetch('/api/me/')).resolves.toEqual({ email: 'dentist@example.com' })
  })

  it.each(Object.keys(loggedOut) as (keyof typeof loggedOut)[])(
    'reloads the page when logged out (%s)',
    async (kind) => {
      respondWith(loggedOut[kind]())
      void apiFetch('/api/me/')
      await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    },
  )

  it('throws instead of reloading again within 10 seconds', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    respondWith(loggedOut['401']())
    void apiFetch('/api/me/')
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())

    vi.advanceTimersByTime(5_000)
    respondWith(loggedOut.redirect())
    await expect(apiFetch('/api/me/')).rejects.toMatchObject({ status: 401 })
    expect(reload).toHaveBeenCalledOnce()

    vi.advanceTimersByTime(10_000)
    respondWith(loggedOut['401']())
    void apiFetch('/api/me/')
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2))
  })

  it.each([400, 403, 404, 500])('throws ApiError with the body on %i and does not reload', async (status) => {
    respondWith(new Response('{"name":["Obrigatório."]}', { status }))
    const error = await apiFetch('/api/me/').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status, data: { name: ['Obrigatório.'] } })
    expect(reload).not.toHaveBeenCalled()
  })
})
