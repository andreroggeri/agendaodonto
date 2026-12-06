# Webapp

React SPA for Agenda Odonto (Vite, TypeScript, TanStack Router, Mantine). UI text is Portuguese.

## Commands

Node 24 (see `.nvmrc`).

- `npm run dev`: dev server. `/api` is proxied to Django at `http://localhost:8000` with fake `Remote-Email` and `Remote-Name` headers standing in for tinyauth.
- `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`.
- `npm run api:generate`: writes `openapi.yml` from `apps/backend` (needs `uv`) and regenerates the client in `src/api/generated`. Commit both.

## Environment

| Variable | Used by | Default |
|---|---|---|
| `VITE_API_URL` | build | empty (same origin). Set to `https://api.agendaodonto.com` for production. |
| `API_PROXY_TARGET` | `npm run dev` | `http://localhost:8000` |
| `DEV_REMOTE_EMAIL` | `npm run dev` | `dentist@example.com`. Any email works; the backend creates the user on first request. |
| `DEV_REMOTE_NAME` | `npm run dev` | `Dentista`. Shown in the header. ASCII only, like tinyauth. |

## Design tokens

`src/tokens.ts` is the only place colors, sizes, spacing, radius, shadow and breakpoints are defined. `src/theme.ts` builds the Mantine theme and the `--ao-*` and `--fc-*` CSS variables from it. `src/tokens.test.ts` fails on hex or px values anywhere else.
