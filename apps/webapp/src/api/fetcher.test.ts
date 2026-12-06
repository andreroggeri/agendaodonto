import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '../test/server'

// Fresh module per test: the fetcher remembers that a reload is under way.
let apiFetch: typeof import('./fetcher').apiFetch
let ApiError: typeof import('./fetcher').ApiError

const reload = vi.fn()

function answerMe(response: () => Response) {
  server.use(http.get('/api/me/', response))
}

const unauthorized = () => new HttpResponse(null, { status: 401 })

// tinyauth answers an expired login with a redirect. A browser hands `redirect: 'manual'` fetches
// an `opaqueredirect` response, but Node's fetch (undici) never does: it returns the plain 302,
// and MSW rebuilds any response we hand it. So this one case stubs fetch itself.
function answerWithOpaqueRedirect() {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({ type: 'opaqueredirect', status: 0, ok: false } as Response)
}

async function freshFetcher() {
  vi.resetModules()
  ;({ apiFetch, ApiError } = await import('./fetcher'))
}

beforeEach(async () => {
  await freshFetcher()
  sessionStorage.clear()
  // jsdom cannot reload the page.
  vi.stubGlobal('location', { href: window.location.href, origin: window.location.origin, reload })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  reload.mockReset()
})

describe('apiFetch', () => {
  it('sends cookies and does not follow redirects', async () => {
    answerMe(() => HttpResponse.json({ email: 'dentist@example.com' }))
    // MSW 3 intercepts below fetch, so the request it sees has neither the credentials nor the
    // redirect mode. Check the RequestInit our fetcher builds; the spy calls through to MSW.
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    await apiFetch('/api/me/', { method: 'GET' })
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/me/',
      expect.objectContaining({ credentials: 'include', redirect: 'manual' }),
    )
  })

  it('returns the parsed body', async () => {
    answerMe(() => HttpResponse.json({ email: 'dentist@example.com' }))
    await expect(apiFetch('/api/me/')).resolves.toEqual({ email: 'dentist@example.com' })
  })

  it('reloads the page when logged out (401)', async () => {
    answerMe(unauthorized)
    void apiFetch('/api/me/')
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  })

  it('reloads the page when logged out (redirect to the login page)', async () => {
    answerWithOpaqueRedirect()
    void apiFetch('/api/me/')
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  })

  it('reloads once when several requests are logged out at the same time', async () => {
    answerMe(unauthorized)
    const settled = vi.fn()
    apiFetch('/api/me/').then(settled, settled)
    apiFetch('/api/me/').then(settled, settled)
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    await new Promise((r) => setTimeout(r, 20))
    expect(reload).toHaveBeenCalledOnce()
    expect(settled).not.toHaveBeenCalled()
  })

  it('throws instead of reloading again within 10 seconds of the last reload', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    answerMe(unauthorized)
    void apiFetch('/api/me/')
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())

    // The page reloaded: a fresh module, same sessionStorage.
    await freshFetcher()
    vi.advanceTimersByTime(5_000)
    await expect(apiFetch('/api/me/')).rejects.toMatchObject({ status: 401 })
    expect(reload).toHaveBeenCalledOnce()

    await freshFetcher()
    vi.advanceTimersByTime(10_000)
    void apiFetch('/api/me/')
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2))
  })

  it.each([400, 403, 404, 500])('throws ApiError with the body on %i and does not reload', async (status) => {
    answerMe(() => HttpResponse.json({ name: ['Obrigatório.'] }, { status }))
    const error = await apiFetch('/api/me/').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status, data: { name: ['Obrigatório.'] } })
    expect(reload).not.toHaveBeenCalled()
  })
})
