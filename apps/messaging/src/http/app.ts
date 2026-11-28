import express, { NextFunction, Request, Response } from 'express';
import logger from '../logging';
import { WhatsApp } from '../whatsapp/types';
import { requireToken } from './auth';
import { normalizePhone } from './phone';

/** Upper bound for lookup + send, so callers know the worst case. */
export const DEFAULT_SEND_TIMEOUT_MS = 20_000;

class TimeoutError extends Error {}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(`timed out after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

interface Options {
  whatsapp: WhatsApp;
  token: string;
  sendTimeoutMs?: number;
}

export function buildApp({ whatsapp, token, sendTimeoutMs = DEFAULT_SEND_TIMEOUT_MS }: Options) {
  const app = express();

  app.get('/health', (_req, res) => res.json({ ok: true }));

  // Token first, so unauthenticated callers never get their body parsed.
  app.use(requireToken(token));
  app.use(express.json());

  app.post('/messages', async (req, res) => {
    const phone = normalizePhone(req.body?.phone);
    const message: unknown = req.body?.message;
    if (!phone || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({
        error: 'invalid_request',
        detail: 'phone (E.164, starting with +) and message (non-empty string) are required',
      });
    }

    if (whatsapp.status().state !== 'connected') {
      return res.status(503).json({ status: 'failed', reason: 'not_connected' });
    }

    try {
      const result = await withTimeout(
        (async () => {
          const jid = await whatsapp.lookup(phone);
          return jid ? { jid, messageId: await whatsapp.sendText(jid, message) } : null;
        })(),
        sendTimeoutMs,
      );
      if (!result) {
        return res.status(422).json({ status: 'no_whatsapp' });
      }
      return res.json({ status: 'sent', messageId: result.messageId });
    } catch (err) {
      if (err instanceof TimeoutError) {
        logger.error('Sending timed out', { timeoutMs: sendTimeoutMs });
        return res.status(504).json({ status: 'failed', reason: 'timeout' });
      }
      logger.error('Failed to send message', { error: String(err) });
      return res.status(502).json({ status: 'failed', reason: 'send_error' });
    }
  });

  app.get('/session/status', (_req, res) => res.json(whatsapp.status()));

  app.get('/session/qr', (_req, res) => res.json({ qr: whatsapp.qr() }));

  app.post('/session/logout', async (_req, res) => {
    try {
      await whatsapp.logout();
      res.json({ status: 'logged_out' });
    } catch (err) {
      logger.error('Logout failed', { error: String(err) });
      res.status(500).json({ error: 'logout_failed' });
    }
  });

  // Malformed JSON bodies.
  app.use((err: { type?: string }, _req: Request, res: Response, next: NextFunction) => {
    if (err.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'invalid_request', detail: 'body is not valid JSON' });
      return;
    }
    next(err);
  });

  return app;
}
