import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => cleanup())

// jsdom has no scrolling; the router restores scroll on navigation.
window.scrollTo = () => {}

// jsdom lacks these; Mantine's Combobox (Select dropdowns) uses them.
window.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Element.prototype.scrollIntoView ??= () => {}
