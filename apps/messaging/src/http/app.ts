import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import logger from '../logging';
import { MessageKey, MessageStore, StoredMessageRecord } from '../store/message-store';
import { Claim, LedgerEntry, SendLedger, SendResult, isReminderReference } from '../store/send-ledger';
import { MediaType, WhatsApp } from '../whatsapp/types';
import { requireToken } from './auth';
import { normalizePhone } from './phone';

/** Upper bound for lookup + send and media downloads, so callers know the worst case. */
const DEFAULT_TIMEOUT_MS = 20_000;

class TimeoutError extends Error {}

async function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout?: () => void): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      onTimeout?.();
      reject(new TimeoutError(`timed out after ${ms}ms`));
    }, ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const MAX_REFERENCE_LENGTH = 100;
/** Same as express.json()'s default limit. */
const MAX_BODY_BYTES = 100 * 1024;

const INVALID_REQUEST = {
  error: 'invalid_request',
  detail: `phone (E.164, starting with +), message (non-empty string) and reference (non-empty string, at most ${MAX_REFERENCE_LENGTH} characters) are required`,
};

const INVALID_MEDIA_REQUEST = {
  error: 'invalid_request',
  detail: 'remoteJid (non-empty string), id (non-empty string) and optional fromMe (boolean) are required',
};

const nonBlank = (s: string) => s.trim().length > 0;

const SendRequest = z
  .object({
    phone: z.string().refine((p) => normalizePhone(p) !== null, 'E.164, starting with +'),
    message: z.string().refine(nonBlank, 'must not be blank'),
    reference: z.string().max(MAX_REFERENCE_LENGTH).refine(nonBlank, 'must not be blank'),
  })
  .openapi('SendRequest', {
    example: { phone: '+55 11 90000-0000', message: 'Olá', reference: 'appointment-1-reminder' },
  });

const MediaRequest = z
  .object({
    remoteJid: z.string().refine(nonBlank, 'must not be blank'),
    id: z.string().refine(nonBlank, 'must not be blank'),
    fromMe: z.boolean().default(false),
  })
  .openapi('MediaRequest', {
    example: { remoteJid: '5511900000000@s.whatsapp.net', id: 'MSG123', fromMe: false },
  });

const ErrorBody = z.object({ error: z.string(), detail: z.string().optional() }).openapi('Error');
const FailedBody = z.object({
  status: z.literal('failed'),
  reason: z.enum(['not_connected', 'send_error', 'timeout']),
});
const json = <T extends z.ZodTypeAny>(schema: T, description: string) => ({
  description,
  content: { 'application/json': { schema } },
});
const unauthorized = json(ErrorBody, 'Missing or wrong token');
const security = [{ bearer: [] }];

const sendRoute = createRoute({
  method: 'post',
  path: '/messages',
  security,
  request: { body: { required: true, content: { 'application/json': { schema: SendRequest } } } },
  responses: {
    200: json(z.object({ status: z.literal('sent'), messageId: z.string() }), 'Sent'),
    400: json(ErrorBody, 'Invalid request'),
    401: unauthorized,
    409: json(z.object({ status: z.literal('in_progress') }), 'The same reference is still being sent'),
    422: json(z.object({ status: z.literal('no_whatsapp') }), 'The number is not on WhatsApp'),
    500: json(ErrorBody, 'The send ledger is unavailable'),
    502: json(FailedBody, 'WhatsApp failed to send (reason send_error)'),
    503: json(FailedBody, 'The WhatsApp session is not connected (reason not_connected)'),
    504: json(FailedBody, 'WhatsApp did not answer in time (reason timeout)'),
  },
});

const mediaRoute = (path: string, kind: string, type: MediaType) =>
  createRoute({
    method: 'post',
    path,
    security,
    request: { body: { required: true, content: { 'application/json': { schema: MediaRequest } } } },
    responses: {
      200: {
        description: `Raw ${kind} bytes, with the WhatsApp mimetype as Content-Type`,
        content: { 'application/octet-stream': { schema: z.string().openapi({ format: 'binary' }) } },
      },
      400: json(ErrorBody, 'Invalid request'),
      401: unauthorized,
      404: json(ErrorBody, 'Message not found'),
      422: json(ErrorBody, `Message is not a live ${type}`),
      500: json(ErrorBody, 'The message store is unavailable'),
      502: json(ErrorBody, `WhatsApp failed to download the ${kind}`),
      503: json(ErrorBody, 'The WhatsApp session is not connected'),
      504: json(ErrorBody, `${kind} download timed out`),
    },
  });

const audioRoute = mediaRoute('/messages/audio', 'voice-note audio', 'audioMessage');
const imageRoute = mediaRoute('/messages/image', 'image', 'imageMessage');

const statusRoute = createRoute({
  method: 'get',
  path: '/session/status',
  security,
  responses: {
    200: json(
      z.object({ state: z.enum(['connecting', 'qr', 'connected']), phone: z.string().nullable() }),
      'Session status',
    ),
    401: unauthorized,
  },
});

const qrRoute = createRoute({
  method: 'get',
  path: '/session/qr',
  security,
  responses: { 200: json(z.object({ qr: z.string().nullable() }), 'Current QR code, if any'), 401: unauthorized },
});

const logoutRoute = createRoute({
  method: 'post',
  path: '/session/logout',
  security,
  responses: {
    200: json(z.object({ status: z.literal('logged_out') }), 'Logged out'),
    401: unauthorized,
    500: json(ErrorBody, 'Logout failed'),
  },
});

const healthRoute = createRoute({
  method: 'get',
  path: '/health',
  responses: { 200: json(z.object({ ok: z.literal(true) }), 'Alive') },
});

type MediaResult =
  | { ok: true; buffer: Buffer; mimetype: string }
  | { ok: false; status: 404 | 422 | 500 | 502 | 503 | 504; error: string; detail?: string };

const VIEW_ONCE_WRAPPERS = ['viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension'];
/** Wrappers Baileys' `normalizeMessageContent` unwraps, in its order, at most 5 levels deep. */
const CONTENT_WRAPPERS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'documentWithCaptionMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'editedMessage',
  'associatedChildMessage',
  'pollCreationOptionImageMessage',
  'groupStatusMessage',
  'groupStatusMessageV2',
];
const MAX_UNWRAPS = 5;

/** True when a stored message is view-once: in a view-once envelope, or flagged on the image itself. */
function isViewOnce(raw: unknown): boolean {
  let content = (raw as { message?: unknown } | null)?.message;
  // One check per unwrap, plus one for the content after the last unwrap.
  for (let depth = 0; depth <= MAX_UNWRAPS && content && typeof content === 'object'; depth++) {
    const record = content as Record<string, { message?: unknown; viewOnce?: unknown } | undefined>;
    if (VIEW_ONCE_WRAPPERS.some((w) => record[w]) || record.imageMessage?.viewOnce === true) return true;
    content = CONTENT_WRAPPERS.map((w) => record[w]).find(Boolean)?.message;
  }
  return false;
}

/** Downloads a stored live media message. Logs metadata only, never the bytes. */
async function fetchLiveMedia(
  store: MessageStore,
  whatsapp: WhatsApp,
  key: MessageKey,
  type: MediaType,
  timeoutMs: number,
): Promise<MediaResult> {
  const kind = type === 'audioMessage' ? 'audio' : 'image';
  let stored: StoredMessageRecord | null;
  try {
    stored = await store.findByKey(key);
  } catch (err) {
    logger.error('Failed to look up message for media download', { ...key, type, error: String(err) });
    return { ok: false, status: 500, error: 'store_unavailable' };
  }
  if (!stored) return { ok: false, status: 404, error: 'not_found' };
  if (stored.source !== 'live') {
    return {
      ok: false,
      status: 422,
      error: `not_live_${kind}`,
      detail: `Only live ${kind} messages can be downloaded`,
    };
  }
  if (stored.type !== type) {
    return { ok: false, status: 422, error: `not_${kind}`, detail: `Message is not an ${type}` };
  }
  // View-once voice notes stay downloadable so Django can still transcribe them.
  if (type === 'imageMessage' && isViewOnce(stored.raw)) {
    return { ok: false, status: 422, error: 'view_once', detail: 'View-once messages cannot be downloaded' };
  }
  if (whatsapp.status().state !== 'connected') return { ok: false, status: 503, error: 'not_connected' };
  try {
    const abort = new AbortController();
    const download = whatsapp.downloadMedia(stored.raw, type, abort.signal);
    void download.catch(() => undefined);
    return { ok: true, ...(await withTimeout(download, timeoutMs, () => abort.abort())) };
  } catch (err) {
    if (err instanceof TimeoutError) {
      logger.error('Media download timed out', { ...key, type, timeoutMs });
      return { ok: false, status: 504, error: 'timeout' };
    }
    logger.error('Failed to download media', { ...key, type, error: String(err) });
    return { ok: false, status: 502, error: 'download_failed' };
  }
}

interface Options {
  whatsapp: WhatsApp;
  ledger: SendLedger;
  store: MessageStore;
  token: string;
  sendTimeoutMs?: number;
  mediaTimeoutMs?: number;
}

export function buildApp({
  whatsapp,
  ledger,
  store,
  token,
  sendTimeoutMs = DEFAULT_TIMEOUT_MS,
  mediaTimeoutMs = DEFAULT_TIMEOUT_MS,
}: Options) {
  const app = new OpenAPIHono({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json(INVALID_REQUEST, 400);
      }
    },
  });

  app.openAPIRegistry.registerComponent('securitySchemes', 'bearer', { type: 'http', scheme: 'bearer' });

  // Public routes, registered before the token check.
  app.openapi(healthRoute, (c) => c.json({ ok: true as const }, 200));
  app.doc31('/openapi.json', { openapi: '3.1.0', info: { title: 'Agenda Odonto messaging', version: '1.0.0' } });

  // Token first, so unauthenticated callers never get their body parsed.
  app.use('*', requireToken(token));
  const limitBody = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: 'invalid_request', detail: 'body is too large' }, 413),
  });
  app.use('/messages', limitBody);
  app.use('/messages/audio', limitBody);
  app.use('/messages/image', limitBody);

  /** Looks up and sends; never throws. */
  async function attempt(phone: string, message: string, reference: string): Promise<SendResult> {
    try {
      const jid = await whatsapp.lookup(phone);
      if (!jid) return { status: 'no_whatsapp' };
      const messageId = await whatsapp.sendText(jid, message, { isReminder: isReminderReference(reference) });
      return { status: 'sent', messageId };
    } catch (err) {
      logger.error('Failed to send message', { error: String(err) });
      return { status: 'failed', reason: 'send_error' };
    }
  }

  async function finish(reference: string, result: SendResult): Promise<void> {
    try {
      await ledger.finish(reference, result);
    } catch (err) {
      // The reference stays in_progress, so repeats get 409 instead of a second send.
      logger.error('Failed to record send result', { reference, status: result.status, error: String(err) });
    }
  }

  /** Runs the send flow and returns the ledger entry to answer with. */
  async function send(phone: string, message: string, reference: string): Promise<LedgerEntry | null> {
    let claim: Claim;
    try {
      claim = await ledger.claim(reference, phone);
    } catch (err) {
      logger.error('Failed to claim reference', { reference, error: String(err) });
      return null;
    }
    if (!claim.claimed) return claim.existing;

    if (whatsapp.status().state !== 'connected') {
      const result: SendResult = { status: 'failed', reason: 'not_connected' };
      await finish(reference, result);
      return result;
    }

    let timedOut = false;
    // Keeps running after a timeout, so the final result is still recorded.
    const recorded = attempt(phone, message, reference).then(async (result) => {
      const final: SendResult =
        timedOut && result.status === 'failed' ? { status: 'failed', reason: 'timeout' } : result;
      await finish(reference, final);
      return final;
    });

    try {
      return await withTimeout(recorded, sendTimeoutMs, () => (timedOut = true));
    } catch (err) {
      logger.error('Sending timed out', { reference, timeoutMs: sendTimeoutMs });
      return { status: 'failed', reason: 'timeout' };
    }
  }

  app.openapi(sendRoute, async (c) => {
    const { phone, message, reference } = c.req.valid('json');
    const entry = await send(normalizePhone(phone) as string, message, reference);
    if (!entry) return c.json({ error: 'store_unavailable' }, 500);
    // Same status code for the first answer and for every repeat of the same reference.
    switch (entry.status) {
      case 'sent':
        return c.json({ status: 'sent' as const, messageId: entry.messageId }, 200);
      case 'no_whatsapp':
        return c.json({ status: 'no_whatsapp' as const }, 422);
      case 'in_progress':
        return c.json({ status: 'in_progress' as const }, 409);
    }
    const failed = { status: 'failed' as const, reason: entry.reason };
    switch (entry.reason) {
      case 'not_connected':
        return c.json(failed, 503);
      case 'send_error':
        return c.json(failed, 502);
      case 'timeout':
        return c.json(failed, 504);
    }
  });

  const registerMedia = (route: typeof audioRoute, type: MediaType) =>
    app.openapi(
      route,
      async (c) => {
        const result = await fetchLiveMedia(store, whatsapp, c.req.valid('json'), type, mediaTimeoutMs);
        if (result.ok) return c.body(new Uint8Array(result.buffer), 200, { 'content-type': result.mimetype });
        const body = result.detail ? { error: result.error, detail: result.detail } : { error: result.error };
        return c.json(body, result.status);
      },
      (result, c) => {
        if (!result.success) return c.json(INVALID_MEDIA_REQUEST, 400);
      },
    );
  registerMedia(audioRoute, 'audioMessage');
  registerMedia(imageRoute, 'imageMessage');

  app.openapi(statusRoute, (c) => c.json(whatsapp.status(), 200));

  app.openapi(qrRoute, (c) => c.json({ qr: whatsapp.qr() }, 200));

  app.openapi(logoutRoute, async (c) => {
    try {
      await whatsapp.logout();
      return c.json({ status: 'logged_out' as const }, 200);
    } catch (err) {
      logger.error('Logout failed', { error: String(err) });
      return c.json({ error: 'logout_failed' }, 500);
    }
  });

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      // Thrown by the body validator. Express answered both with 400.
      if (err.status === 400) return c.json({ error: 'invalid_request', detail: 'body is not valid JSON' }, 400);
      if (err.status === 415) return c.json(INVALID_REQUEST, 400);
      return err.getResponse();
    }
    logger.error('Unhandled error', { error: String(err) });
    return c.json({ error: 'internal_error' }, 500);
  });

  return app;
}
