// The fetch function every Orval-generated hook calls.
// tinyauth guards the API: when the login expires it answers with a redirect to its login page
// (or Django answers 401). Either way we reload the page so tinyauth shows its login.

const API_URL = import.meta.env.VITE_API_URL ?? ''
const LAST_RELOAD_KEY = 'ao:last-login-reload'
const RELOAD_GUARD_MS = 10_000

// Set once a reload is under way, so parallel requests that also find the login gone wait for it.
let reloading = false
// Never settles: the page is going away, so no error should flash on screen.
const pageGoingAway = new Promise<never>(() => {})

// `data` is the parsed response body. For a DRF 400 it holds the field errors.
export class ApiError<T = unknown> extends Error {
  readonly status: number
  readonly data: T

  constructor(status: number, data: T) {
    super(`API request failed with status ${status}`)
    this.name = 'ApiError'
    this.status = status
    this.data = data
  }
}

// Orval reads these to type hook errors and request bodies.
export type ErrorType<E> = ApiError<E>
export type BodyType<B> = B

function isLoggedOut(response: Response) {
  return response.type === 'opaqueredirect' || response.status === 401
}

// Reloads for a lost login, unless we already did so moments ago. A second reload would
// loop forever (e.g. the proxy is not forwarding the login header), so we show an error instead.
function reloadForLogin(): boolean {
  try {
    const now = Date.now()
    if (now - Number(sessionStorage.getItem(LAST_RELOAD_KEY)) < RELOAD_GUARD_MS) return false
    sessionStorage.setItem(LAST_RELOAD_KEY, String(now))
  } catch {
    // No sessionStorage: reload without the guard.
  }
  reloading = true
  window.location.reload()
  return true
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

export async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_URL}${url}`, { ...init, credentials: 'include', redirect: 'manual' })

  if (isLoggedOut(response)) {
    if (!reloading && !reloadForLogin()) throw new ApiError(response.status || 401, undefined)
    return pageGoingAway
  }

  const data = await readBody(response)
  if (!response.ok) throw new ApiError(response.status, data)
  return data as T
}
