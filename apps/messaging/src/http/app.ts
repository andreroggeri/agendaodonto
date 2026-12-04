import express, { NextFunction, Request, Response } from 'express';
import logger from '../logging';
import { Claim, FailReason, LedgerEntry, SendLedger, SendResult } from '../store/send-ledger';
import { WhatsApp } from '../whatsapp/types';
import { requireToken } from './auth';
import { normalizePhone } from './phone';

/** Upper bound for lookup + send, so callers know the worst case. */
export const DEFAULT_SEND_TIMEOUT_MS = 20_000;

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

const FAILED_STATUS: Record<FailReason, number> = { not_connected: 503, send_error: 502, timeout: 504 };

/** Same status code for the first answer and for every repeat of the same reference. */
function respond(res: Response, entry: LedgerEntry) {
  switch (entry.status) {
    case 'sent':
      return res.status(200).json({ status: 'sent', messageId: entry.messageId });
    case 'no_whatsapp':
      return res.status(422).json({ status: 'no_whatsapp' });
    case 'in_progress':
      return res.status(409).json({ status: 'in_progress' });
    case 'failed':
      return res.status(FAILED_STATUS[entry.reason]).json({ status: 'failed', reason: entry.reason });
  }
}

const MAX_REFERENCE_LENGTH = 100;

interface Options {
  whatsapp: WhatsApp;
  ledger: SendLedger;
  token: string;
  sendTimeoutMs?: number;
}

export function buildApp({ whatsapp, ledger, token, sendTimeoutMs = DEFAULT_SEND_TIMEOUT_MS }: Options) {
  const app = express();

  app.get('/health', (_req, res) => res.json({ ok: true }));

  // Token first, so unauthenticated callers never get their body parsed.
  app.use(requireToken(token));
  app.use(express.json());

  /** Looks up and sends; never throws. */
  async function attempt(phone: string, message: string): Promise<SendResult> {
    try {
      const jid = await whatsapp.lookup(phone);
      if (!jid) return { status: 'no_whatsapp' };
      return { status: 'sent', messageId: await whatsapp.sendText(jid, message) };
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

  app.post('/messages', async (req, res) => {
    const phone = normalizePhone(req.body?.phone);
    const message: unknown = req.body?.message;
    const reference: unknown = req.body?.reference;
    if (
      !phone ||
      typeof message !== 'string' ||
      !message.trim() ||
      typeof reference !== 'string' ||
      !reference.trim() ||
      reference.length > MAX_REFERENCE_LENGTH
    ) {
      return res.status(400).json({
        error: 'invalid_request',
        detail: `phone (E.164, starting with +), message (non-empty string) and reference (non-empty string, at most ${MAX_REFERENCE_LENGTH} characters) are required`,
      });
    }

    let claim: Claim;
    try {
      claim = await ledger.claim(reference, phone);
    } catch (err) {
      logger.error('Failed to claim reference', { reference, error: String(err) });
      return res.status(500).json({ error: 'store_unavailable' });
    }
    if (!claim.claimed) return respond(res, claim.existing);

    if (whatsapp.status().state !== 'connected') {
      const result: SendResult = { status: 'failed', reason: 'not_connected' };
      await finish(reference, result);
      return respond(res, result);
    }

    let timedOut = false;
    // Keeps running after a timeout, so the final result is still recorded.
    const recorded = attempt(phone, message).then(async (result) => {
      const final: SendResult = timedOut && result.status === 'failed' ? { status: 'failed', reason: 'timeout' } : result;
      await finish(reference, final);
      return final;
    });

    try {
      return respond(res, await withTimeout(recorded, sendTimeoutMs, () => (timedOut = true)));
    } catch (err) {
      logger.error('Sending timed out', { reference, timeoutMs: sendTimeoutMs });
      return respond(res, { status: 'failed', reason: 'timeout' });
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
