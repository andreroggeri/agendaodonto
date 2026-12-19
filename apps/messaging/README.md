# Messaging

WhatsApp layer for Agenda Odonto, built on [Baileys](https://github.com/WhiskeySockets/Baileys).
It sends messages for Django, keeps the WhatsApp session, and stores messages
(live messages plus the small recent batch WhatsApp sends on pairing) in its own Postgres database.
Full history sync is off in Phase 1.

It is never exposed to the web. Only Django calls it, over the internal network.

## Run locally

```sh
docker compose up --build
# Pair: open the QR code from /session/qr in any QR renderer and scan it in WhatsApp > Linked devices
curl -H "Authorization: Bearer local-dev-token" localhost:3000/session/qr
```

Without Docker: `npm ci && npx prisma migrate deploy && npm run dev` (needs the env vars below).
`npm ci` also runs `prisma generate`, which writes the Prisma Client to `src/generated/` (git-ignored).

Checks: `npm run build`, `npm run lint`, `npm test`.
The database tests run only when `DATABASE_URL` points to a migrated database.

## Environment

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `MESSAGING_TOKEN` | yes | | Shared token Django sends as `Authorization: Bearer <token>` |
| `DATABASE_URL` | yes | | Postgres URL for the session and message store |
| `PORT` | no | `3000` | HTTP port |
| `LOG_LEVEL` | no | `info` | App log level |
| `BAILEYS_LOG_LEVEL` | no | `warn` | Baileys log level |
| `BACKEND_URL` | no | | Internal base URL for forwarding messages to Django |
| `SERVICE_TOKEN` | no | | Django's token for the internal ingest endpoint |

The container runs `prisma migrate deploy` before starting.

Forwarding requires both `BACKEND_URL` and `SERVICE_TOKEN`. Leave them unset in messaging
until Django serves `POST /internal/messages/ingest/` so messages reach the clinic inbox.

## HTTP contract

Every endpoint except `/health` needs `Authorization: Bearer <MESSAGING_TOKEN>`.
A missing or wrong token returns `401 {"error": "unauthorized"}`.

### `POST /messages`

Request: `{"phone": "+5511900000000", "message": "text", "reference": "reminder-123"}`.

- `phone`: E.164, must start with `+`. Spaces, dashes and parentheses are ignored.
- `reference`: the caller's id for this message (Django sends the Reminder id). Non-empty, at most 100 characters.
  **A reference is sent at most once.** Once a reference is sent, has no WhatsApp or timed out, later requests only
  read the result. A retry after `not_connected` or `send_error` uses the new request's phone and message.

| Result | Status | Body |
| --- | --- | --- |
| Sent | `200` | `{"status": "sent", "messageId": "<WhatsApp message id>"}` |
| Number has no WhatsApp | `422` | `{"status": "no_whatsapp"}` |
| Session not connected | `503` | `{"status": "failed", "reason": "not_connected"}` |
| WhatsApp error | `502` | `{"status": "failed", "reason": "send_error"}` |
| Lookup + send took over 20s | `504` | `{"status": "failed", "reason": "timeout"}` |
| Same reference still in progress | `409` | `{"status": "in_progress"}` |
| Bad body or malformed JSON | `400` | `{"error": "invalid_request", "detail": "..."}` |
| Messaging database down | `500` | `{"error": "store_unavailable"}` (nothing sent) |

How a reference works:

1. Messaging claims the reference in its database (`in_progress`) before talking to WhatsApp.
   The claim uses a unique key, so two requests at the same time cannot both send.
2. It looks up and sends, then stores the result on the reference.
3. A repeat with the same reference:
   - finished as `sent`, `no_whatsapp` or `failed/timeout`: returns the stored result with the same status code. Nothing is sent.
   - still `in_progress`: `409`. This includes a request that got `504`: its send may still finish.
     When it does, the result is stored (`sent`, `no_whatsapp`, or `failed/timeout` if it failed) and repeats return it.
   - finished as `failed/not_connected` or `failed/send_error`: tries again (nothing reached WhatsApp), and the new result replaces the old one.

So the caller can retry any request with the same reference, including after its own timeout or a dropped
connection, and the message is still sent at most once.

A reference stuck `in_progress` for over 10 minutes (messaging restarted mid-send, or the result could not be stored)
turns into `failed/timeout` (`504`) on the next repeat: final, maybe sent. If the original send still finishes, its
result replaces that.

### `GET /session/status`

`200 {"state": "connecting" | "qr" | "connected", "phone": "5511900000000" | null}`

- `connecting`: starting or reconnecting.
- `qr`: not paired; a QR code is waiting to be scanned.
- `connected`: paired and online. `phone` is the paired number.

### `GET /session/qr`

`200 {"qr": "<QR code payload>" | null}`. Render the string as a QR code. It changes every few seconds while
pairing, so poll it. `null` when connected or not ready yet.

### `POST /session/logout`

`200 {"status": "logged_out"}`. Unpairs the device, clears the session and starts a new pairing
(state goes to `qr`). `500 {"error": "logout_failed"}` if that fails.

### `GET /health`

`200 {"ok": true}`. No token. For container health checks.

### `GET /openapi.json`

OpenAPI 3.1 spec of the endpoints above, built from the request and response schemas in
`src/http/app.ts` (Hono + zod). No token. Use it to generate clients.

## Storage

- Session: table `WhatsAppAuth`, the Baileys creds and Signal keys (one row per key). Logout deletes all rows.
  Run one instance only: two sockets on the same session kick each other off.
- Outgoing: table `OutgoingMessage`, one row per `reference`, with its status and result.
- Messages: table `Message`, keyed by chat, WhatsApp message id and direction. Live messages, our own sent ones,
  and the small batch WhatsApp sends on pairing (`messaging-history.set`). History and live events can
  repeat a message; repeats are skipped, except that a copy with content fills in one stored without (failed decryption). `raw` keeps the full Baileys message as JSON for later use.
  Status broadcasts are not stored.
- Full history sync is off in Phase 1 (`syncFullHistory: false`). A one-time full history pull is a separate,
  later feature (for the "talk like me" learning); it will reuse the same `messaging-history.set` storing code.
