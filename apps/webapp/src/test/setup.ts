import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterAll, afterEach, beforeAll } from 'vitest'
import { server } from './server'

// MSW answers a request with no handler with a network error, which React Query just shows as an
// error state, so the test would still pass. Collect them and fail the test instead.
const unhandled: string[] = []
server.events.on('request:unhandled', ({ request }) => {
  unhandled.push(`${request.method} ${new URL(request.url).pathname}`)
})

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  cleanup()
  server.resetHandlers()
  const missed = unhandled.splice(0)
  if (missed.length) throw new Error(`No MSW handler for: ${missed.join(', ')}`)
})
afterAll(() => server.close())

// jsdom has no scrolling; the router restores scroll on navigation.
window.scrollTo = () => {}

// jsdom lacks these; Mantine's Combobox (Select dropdowns) uses them.
window.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {}

// jsdom lacks document.fonts; Mantine's Textarea autosize listens for font loading.
if (!('fonts' in document)) {
  Object.defineProperty(document, 'fonts', { value: { addEventListener() {}, removeEventListener() {} } })
}
