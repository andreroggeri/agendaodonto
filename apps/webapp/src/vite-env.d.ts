/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** API origin, e.g. https://api.agendaodonto.com. Empty means same origin (dev proxy). */
  readonly VITE_API_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
