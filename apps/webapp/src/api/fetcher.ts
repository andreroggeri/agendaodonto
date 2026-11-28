// The fetch function every Orval-generated hook calls.
// tinyauth guards the API: when the login expires it answers with a redirect to its login page
// (or Django answers 401). Either way we reload the page so tinyauth shows its login.

const API_URL = import.meta.env.VITE_API_URL ?? ''

export class ApiError extends Error {
  readonly status: number
  readonly data: unknown

  constructor(status: number, data: unknown) {
    super(`API request failed with status ${status}`)
    this.name = 'ApiError'
    this.status = status
    this.data = data
  }
}

function isLoggedOut(response: Response) {
  return response.type === 'opaqueredirect' || response.status === 401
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
    window.location.reload()
    // Never settle: the page is going away, so no error should flash on screen.
    return new Promise<T>(() => {})
  }

  const data = await readBody(response)
  if (!response.ok) throw new ApiError(response.status, data)
  return { data, status: response.status, headers: response.headers } as T
}
