import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import logger from '../logging';
import { Claim, LedgerEntry, SendLedger, SendResult, isReminderReference } from '../store/send-ledger';
import { WhatsApp } from '../whatsapp/types';
import { requireToken } from './auth';
import { normalizePhone } from './phone';

/** Upper bound for lookup + send, so callers know the worst case. */
const DEFAULT_SEND_TIMEOUT_MS = 20_000;

class TimeoutError extends Error {}

async function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      onTimeout();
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

interface Options {
  whatsapp: WhatsApp;
  ledger: SendLedger;
  token: string;
  sendTimeoutMs?: number;
}

export function buildApp({ whatsapp, ledger, token, sendTimeoutMs = DEFAULT_SEND_TIMEOUT_MS }: Options) {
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
  app.use(
    '/messages',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: 'invalid_request', detail: 'body is too large' }, 413),
    }),
  );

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
