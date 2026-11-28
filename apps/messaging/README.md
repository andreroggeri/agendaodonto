# Messaging

WhatsApp layer for Agenda Odonto, built on [Baileys](https://github.com/WhiskeySockets/Baileys).
It sends messages for Django, keeps the WhatsApp session, and stores every message
(the pairing history sync plus live messages) in its own Postgres database.

It is never exposed to the web. Only Django calls it, over the internal network.

## Run locally

```sh
docker compose up --build
# Pair: open the QR code from /session/qr in any QR renderer and scan it in WhatsApp > Linked devices
curl -H "Authorization: Bearer local-dev-token" localhost:3000/session/qr
```

Without Docker: `npm ci && npx prisma migrate deploy && npm run dev` (needs the env vars below).

Checks: `npm run build`, `npm run lint`, `npm test`.
The message store test runs only when `DATABASE_URL` points to a migrated database.

## Environment

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `MESSAGING_TOKEN` | yes | | Shared token Django sends as `Authorization: Bearer <token>` |
| `DATABASE_URL` | yes | | Postgres URL for the message store |
| `WHATSAPP_AUTH_DIR` | no | `./whatsapp-session` | Where the WhatsApp session is kept. Put it on a persistent volume |
| `PORT` | no | `3000` | HTTP port |
| `LOG_LEVEL` | no | `info` | App log level |
| `BAILEYS_LOG_LEVEL` | no | `warn` | Baileys log level |

The container runs `prisma migrate deploy` before starting.

## HTTP contract

Every endpoint except `/health` needs `Authorization: Bearer <MESSAGING_TOKEN>`.
A missing or wrong token returns `401 {"error": "unauthorized"}`.

### `POST /messages`

Request: `{"phone": "+5511900000000", "message": "text"}`.
`phone` is E.164 and must start with `+`; spaces, dashes and parentheses are ignored.

| Result | Status | Body |
| --- | --- | --- |
| Sent | `200` | `{"status": "sent", "messageId": "<WhatsApp message id>"}` |
| Number has no WhatsApp | `422` | `{"status": "no_whatsapp"}` |
| Session not connected | `503` | `{"status": "failed", "reason": "not_connected"}` |
| WhatsApp error | `502` | `{"status": "failed", "reason": "send_error"}` |
| Lookup + send took over 20s | `504` | `{"status": "failed", "reason": "timeout"}` |
| Bad body or malformed JSON | `400` | `{"error": "invalid_request", "detail": "..."}` |

Retrying:

- `400` and `422 no_whatsapp` are final.
- `502` and `503` are safe to retry: nothing was sent.
- `504 timeout`, a client-side timeout or a dropped connection mean **maybe sent**. Do not retry blindly,
  or the Patient may get the message twice. Set the caller's timeout above 20s so messaging answers first.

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

## Storage

- Session: Baileys multi-file auth state in `WHATSAPP_AUTH_DIR`. Survives restarts as long as the folder is on a volume.
- Messages: table `Message`, keyed by chat, WhatsApp message id and direction. History and live events can
  repeat a message; repeats are skipped. `raw` keeps the full Baileys message as JSON for later use.
  Status broadcasts are not stored.
